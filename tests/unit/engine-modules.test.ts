import { describe, expect, it } from 'vitest';
import { calculateRecord, getAst, resolveInputs } from '../../src/engine/calc';
import { canonicalStringify } from '../../src/engine/canonical';
import { inRange, isIsoDate, parseIsoDate } from '../../src/engine/dates';
import { ExpressionError, evaluate, evaluateWithGradient, expressionVariables, parseExpression } from '../../src/engine/expression';
import { evaluateGate } from '../../src/engine/gate';
import { equationVariables, methodLabel, validateMethodDefinition, variableUncertaintyErrors } from '../../src/engine/methods';
import { PRIORITY_TIERS, assignPriorities } from '../../src/engine/prioritise';
import { RETEST_RULES, selectRetests } from '../../src/engine/retest';
import { characteriseRisk } from '../../src/engine/risk';
import { applyRounding, describeRounding } from '../../src/engine/rounding';
import { runEngine } from '../../src/engine/run';
import { CLASSIFICATION_LABELS, classifyInterval, conforms, describeInterval, signedMargin, specText } from '../../src/engine/spec';
import { traceExposure } from '../../src/engine/trace';
import type { AssessmentParams, CdsRecord, EngineInput, GateResult, LimsRecord, MethodVersion, RecordResult } from '../../src/engine/types';
import { convertUnit, isConvertible, normalizeUnit, sameUnit } from '../../src/engine/units';
import { capDetails, cmp, fmt, nearlyEqual, norm } from '../../src/engine/util';

// ---------------------------------------------------------------- fixtures (test-only)

const params = (over: Partial<AssessmentParams> = {}): AssessmentParams => ({
  id: 'A',
  issueType: 'potency_reassignment',
  standard: { name: 'RS', lotId: 'LOT-1', originalPotency: 100, potencyUnit: '%', validFrom: '2025-01-01', validTo: '2025-12-31' },
  correction: {
    correctedPotency: 97.5,
    approvalStatus: 'approved',
    approvalReference: 'REF',
    approvedBy: 'QA',
    approvalDate: '2026-01-01',
    expandedUncertainty: 0.3,
    coverageFactor: 2,
    uncertaintySource: 'CoA',
  },
  affectedFrom: '',
  affectedTo: '',
  ...over,
});

const method = (over: Partial<MethodVersion> = {}): MethodVersion => ({
  docId: 'M@v1',
  methodId: 'M',
  methodName: 'Method',
  version: 1,
  status: 'approved',
  equation: 'R * P / P0 * F',
  resultUnit: '%',
  variables: [
    { name: 'R', kind: 'input', unit: '%', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0.1 },
    { name: 'P', kind: 'potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
    { name: 'P0', kind: 'original_potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
    { name: 'F', kind: 'constant', unit: '1', description: '', value: 1, uncertaintyType: 'relative', uncertaintyValue: 0.05 },
  ],
  coverageFactor: 2,
  rounding: { mode: 'decimals', digits: 1, tie: 'half_up' },
  effectiveFrom: '2024-01-01',
  effectiveTo: '',
  sourceDocument: 'SOP',
  ...over,
});

const cds = (id: string, date: string, reported: number, over: Partial<CdsRecord> = {}): CdsRecord => ({
  id,
  testId: id,
  sampleId: `S-${id}`,
  testDate: date,
  testTimestamp: date,
  methodId: 'M',
  standardLot: 'LOT-1',
  reportedResult: reported,
  resultUnit: '%',
  variables: { R: { value: reported, unit: '%' } },
  ...over,
});

const lims = (sampleId: string, over: Partial<LimsRecord> = {}): LimsRecord => ({
  id: `L-${sampleId}`,
  sampleId,
  batchId: `B-${sampleId}`,
  product: 'P',
  specVersion: 'V1',
  specLow: 98,
  specHigh: 102,
  specUnit: '%',
  batchStatus: 'Released',
  variables: {},
  ...over,
});

const input = (records: CdsRecord[], over: Partial<EngineInput> = {}): EngineInput => ({
  assessment: params(),
  cds: records,
  lims: records.map((r) => lims(r.sampleId)),
  quarantinedLimsSampleIds: [],
  methods: [method()],
  ...over,
});

// ---------------------------------------------------------------- util, canonical, units, dates

describe('engine utilities', () => {
  it('normalises, compares and formats deterministically', () => {
    expect(norm('  AbC ')).toBe('abc');
    expect(norm(null)).toBe('');
    expect([cmp('a', 'b'), cmp('b', 'a'), cmp('a', 'a')]).toEqual([-1, 1, 0]);
    expect(nearlyEqual(1, 1 + 1e-12)).toBe(true);
    expect(nearlyEqual(1, 1.001)).toBe(false);
    expect([fmt(null), fmt(undefined), fmt(NaN), fmt(0), fmt(1 / 3), fmt(123456.789, 3)]).toEqual(['n/a', 'n/a', 'n/a', '0', '0.333333', '123000']);
  });

  it('caps long detail lists with a summary entry', () => {
    const items = Array.from({ length: 205 }, (_, i) => ({ message: `m${i}` }));
    const capped = capDetails(items, (message) => ({ message }));
    expect(capped).toHaveLength(201);
    expect(capped[200].message).toBe('...and 5 more');
    expect(capDetails(items.slice(0, 3), (message) => ({ message }))).toHaveLength(3);
  });

  it('serialises canonically: sorted keys, no undefined, finite numbers only', () => {
    expect(canonicalStringify({ b: 1, a: [3, undefined, { d: -0, c: NaN }], z: undefined, s: 'x', t: true, n: null })).toBe(
      '{"a":[3,null,{"c":null,"d":0}],"b":1,"n":null,"s":"x","t":true}',
    );
    expect(canonicalStringify(undefined)).toBe('null');
    expect(canonicalStringify(Infinity)).toBe('null');
    expect(canonicalStringify(() => 1)).toBe('null');
  });

  it('converts only within defined unit families', () => {
    expect(normalizeUnit(' μg ')).toBe('µg');
    expect(convertUnit(2, 'kg', 'g')).toMatchObject({ ok: true, value: 2000 });
    expect(convertUnit(1500, 'µL', 'mL')).toMatchObject({ ok: true, value: 1.5 });
    expect(convertUnit(1, 'g/L', 'mg/mL')).toMatchObject({ ok: true, factor: 1 });
    expect(convertUnit(3, '1', 'dimensionless')).toMatchObject({ ok: true, value: 3 });
    expect(sameUnit('mg', 'MG')).toBe(true);
    expect(sameUnit('g', 'mg')).toBe(false);
    expect(isConvertible('g', 'mg')).toBe(true);
    expect(isConvertible('mg', '%')).toBe(false);
    const bad = convertUnit(1, '', 'mg');
    expect(bad.ok === false && bad.message).toMatch(/'\(none\)' cannot be converted to 'mg'/);
  });

  it('validates ISO dates and times and checks ranges', () => {
    expect(parseIsoDate('2024-02-29')?.date).toBe('2024-02-29');
    expect(parseIsoDate('2023-02-29')).toBeNull();
    expect(parseIsoDate('2025-13-01')).toBeNull();
    expect(parseIsoDate('2025-01-01T24:00')).toBeNull();
    expect(parseIsoDate('2025-01-01T10:00:61')).toBeNull();
    expect(parseIsoDate('2025-01-01T10:00:00.123+01:00')?.date).toBe('2025-01-01');
    expect(isIsoDate('2025-01-01T10:00')).toBe(false);
    expect(isIsoDate('')).toBe(false);
    expect(inRange('2025-06-01', '2025-01-01', '2025-12-31')).toBe(true);
    expect(inRange('2026-01-01', '2025-01-01', '2025-12-31')).toBe(false);
    expect(inRange('2026-01-01', '', '')).toBe(true);
  });
});

// ---------------------------------------------------------------- expression and rounding

describe('expression evaluator', () => {
  it('lists variables and differentiates functions exactly', () => {
    const ast = parseExpression('sqrt(a) + ln(b) + log10(c) + exp(d) + abs(e) + f ^ g');
    expect(expressionVariables(ast)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    const { gradient } = evaluateWithGradient(ast, { a: 4, b: 2, c: 10, d: 0, e: -3, f: 2, g: 3 }, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(gradient.a).toBeCloseTo(0.25, 12);
    expect(gradient.b).toBeCloseTo(0.5, 12);
    expect(gradient.c).toBeCloseTo(1 / (10 * Math.LN10), 12);
    expect(gradient.d).toBeCloseTo(1, 12);
    expect(gradient.e).toBe(-1);
    expect(gradient.f).toBeCloseTo(12, 12);
    expect(gradient.g).toBeCloseTo(8 * Math.log(2), 12);
  });

  it('supports unary plus, scientific notation and nested parentheses', () => {
    expect(evaluate(parseExpression('+2 * (1.5e1 - (3 + 2))'), {})).toBe(20);
    expect(evaluate(parseExpression('x ^ 0'), { x: 0 })).toBe(1);
  });

  it.each([
    ['sqrt(x)', { x: -1 }, /Square root of a negative/],
    ['sqrt(x)', { x: 0 }, /not differentiable/],
    ['ln(x)', { x: 0 }, /Natural logarithm/],
    ['log10(x)', { x: -2 }, /Logarithm of a non-positive/],
    ['x ^ y', { x: -2, y: 0.5 }, /positive base|non-finite/],
    ['exp(x)', { x: 1000 }, /non-finite/],
  ])('rejects %s with invalid values', (expr, values, message) => {
    expect(() => evaluateWithGradient(parseExpression(expr), values, Object.keys(values))).toThrow(message);
  });

  it.each(['', '()', 'sqrt', 'foo(1)', '1..2', 'a $ b', '(a + b', 'a b'])('reports a clear error for "%s"', (expr) => {
    expect(() => parseExpression(expr)).toThrow(ExpressionError);
  });

  it('returns parse errors through equationVariables', () => {
    expect(equationVariables('a +')).toEqual({ ok: false, error: 'Unexpected end of equation' });
    expect(equationVariables('b * a')).toEqual({ ok: true, names: ['a', 'b'] });
  });
});

describe('rounding rules', () => {
  const dec = (digits: number, tie: 'half_up' | 'half_even' = 'half_up') => ({ mode: 'decimals' as const, digits, tie });
  const sig = (digits: number) => ({ mode: 'significant' as const, digits, tie: 'half_up' as const });
  it('handles negatives, zero, tiny and large values', () => {
    expect(applyRounding(-2.345, dec(2)).text).toBe('-2.35');
    expect(applyRounding(-2.5, dec(0, 'half_even')).text).toBe('-2');
    expect(applyRounding(0, dec(2)).text).toBe('0.00');
    expect(applyRounding(0, sig(3)).text).toBe('0.00');
    expect(applyRounding(1.23e-7, sig(2)).text).toBe('0.00000012');
    expect(applyRounding(1.5e21, sig(2)).value).toBe(1.5e21);
    expect(applyRounding(99.96, sig(3)).text).toBe('100');
    expect(applyRounding(0.125, dec(2, 'half_even')).text).toBe('0.12');
    expect(applyRounding(0.135, dec(2, 'half_even')).text).toBe('0.14');
    expect(applyRounding(98.25001, dec(1, 'half_even')).text).toBe('98.3');
  });

  it('supports rounding to tens and beyond with negative decimal places', () => {
    expect(applyRounding(1234.5, dec(-1)).text).toBe('1230');
    expect(applyRounding(1250, dec(-2)).text).toBe('1300');
    expect(applyRounding(0.5, dec(-2)).text).toBe('0');
  });

  it('refuses non-finite values and describes rules', () => {
    expect(() => applyRounding(NaN, dec(1))).toThrow(/non-finite/);
    expect(describeRounding(dec(1))).toBe('1 decimal place, round half up');
    expect(describeRounding({ mode: 'significant', digits: 3, tie: 'half_even' })).toBe('3 significant figures, round half to even');
  });
});

// ---------------------------------------------------------------- methods

describe('method definition rules', () => {
  const { docId: _d, status: _s, version: _v, ...draft } = method();
  it('accepts a complete definition', () => {
    expect(validateMethodDefinition(draft)).toEqual([]);
    expect(methodLabel({ methodId: 'X', version: 3 })).toBe('X v3');
  });

  it('reports every missing or invalid element', () => {
    const errors = validateMethodDefinition({
      ...draft,
      methodId: 'bad id!',
      methodName: ' ',
      sourceDocument: '',
      effectiveFrom: '2025-02-30',
      effectiveTo: 'soon',
      resultUnit: '',
      coverageFactor: 0,
      rounding: { mode: 'decimals', digits: 11, tie: 'half_up' },
      variables: [
        { name: '9x', kind: 'input', unit: '', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
        { name: 'sqrt', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: -1 },
        { name: 'C', kind: 'constant', unit: '', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0 },
        { name: 'C', kind: 'original_potency', unit: 'mg', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
      ],
      equation: 'C * Q',
    }).join(' | ');
    for (const expected of [
      /Method ID is required/,
      /Method name is required/,
      /Source document/,
      /Effective-from date is required/,
      /Effective-to date must be a valid date/,
      /Result unit is required/,
      /Coverage factor k/,
      /Rounding digits/,
      /'9x': name must start/,
      /'sqrt' clashes with a function/,
      /'sqrt': standard uncertainty is required/,
      /Constant 'C': approved value is required/,
      /Variable 'C' is defined more than once/,
      /Equation uses 'Q'/,
      /Exactly one variable must be the reference-standard potency/,
    ]) {
      expect(errors).toMatch(expected);
    }
  });

  it('checks the effective period order, significant-figure digits and original-potency unit', () => {
    const errors = validateMethodDefinition({
      ...draft,
      effectiveFrom: '2025-06-01',
      effectiveTo: '2025-01-01',
      rounding: { mode: 'significant', digits: 0, tie: 'half_up' },
      variables: draft.variables.map((v) => (v.kind === 'original_potency' ? { ...v, unit: 'mg/mg' } : v)),
    }).join(' | ');
    expect(errors).toMatch(/Effective-to date is before/);
    expect(errors).toMatch(/at least 1 digit/);
    expect(errors).toMatch(/same unit as the applied potency/);
  });

  it('describes uncertainty gaps for inputs and constants only', () => {
    expect(variableUncertaintyErrors({ name: 'P', kind: 'potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null })).toEqual([]);
    expect(
      variableUncertaintyErrors({ name: 'X', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: null, uncertaintyValue: null }),
    ).toHaveLength(2);
  });
});

// ---------------------------------------------------------------- tracing

describe('dependency tracing', () => {
  it('applies the affected period and orders by test date', () => {
    const trace = traceExposure(
      input([cds('T2', '2025-08-01', 99), cds('T1', '2025-03-01', 99)], { assessment: params({ affectedFrom: '2025-06-01', affectedTo: '' }) }),
    );
    expect(trace.map((t) => [t.testId, t.status, t.reasons[0].code])).toEqual([
      ['T1', 'excluded', 'OUTSIDE_AFFECTED_PERIOD'],
      ['T2', 'included', 'EXPOSED'],
    ]);
    expect(trace[1].reasons[0].message).toMatch(/and the affected period/);
  });

  it('matches lots and samples case-insensitively', () => {
    const t = traceExposure(input([cds('T1', '2025-03-01', 99, { standardLot: ' lot-1 ', sampleId: 's-t1' })], { lims: [lims('S-T1')] }));
    expect(t[0].status).toBe('included');
    expect(t[0].batchId).toBe('B-S-T1');
  });

  it('flags an ambiguous (quarantined) sample relationship and a missing method', () => {
    const t = traceExposure(
      input([cds('T1', '2025-03-01', 99, { methodId: 'UNKNOWN' })], { lims: [], quarantinedLimsSampleIds: ['S-T1'] }),
    );
    expect(t[0].status).toBe('flagged');
    expect(t[0].reasons.map((r) => r.code)).toEqual(['EXPOSED', 'AMBIGUOUS_SAMPLE_RELATIONSHIP', 'NO_METHOD']);
  });
});

// ---------------------------------------------------------------- gate

describe('Data Sufficiency Gate', () => {
  const failing = (gate: GateResult) => gate.checks.filter((c) => c.status === 'fail').map((c) => c.id);

  it('passes every check with complete evidence', () => {
    const inp = input([cds('T1', '2025-03-01', 99)]);
    const gate = evaluateGate(inp, traceExposure(inp));
    expect(gate.mode).toBe('quantitative');
    expect(gate.reasons).toEqual(['All evidence required for quantitative reconstruction is available.']);
  });

  it('fails when no record is exposed', () => {
    const inp = input([cds('T1', '2024-03-01', 99)]);
    const gate = evaluateGate(inp, traceExposure(inp));
    expect(failing(gate)).toEqual(['exposed_population', 'method_version', 'calculation_inputs', 'units', 'specification']);
  });

  it('fails the correction check for missing potency, unit, approval reference and non-positive values', () => {
    const inp = input([cds('T1', '2025-03-01', 99)], {
      assessment: params({
        standard: { ...params().standard, originalPotency: null, potencyUnit: ' ' },
        correction: { ...params().correction, correctedPotency: -1, approvalReference: '', approvalStatus: 'not_available' },
      }),
    });
    const check = evaluateGate(inp, traceExposure(inp)).checks.find((c) => c.id === 'correction_value')!;
    expect(check.details.map((d) => d.message)).toEqual([
      'The originally assigned potency is not recorded.',
      'The potency unit is not recorded.',
      'The corrected potency must be greater than zero.',
      'The correction value is not available; an approved value is required.',
      'No approval reference is recorded for the correction value.',
    ]);
  });

  it('fails the input check for conflicting CDS and LIMS values and the unit check for result and spec units', () => {
    const rec = cds('T1', '2025-03-01', 99, { resultUnit: 'mg' });
    const inp = input([rec], { lims: [lims(rec.sampleId, { specUnit: 'g', variables: { R: { value: 98, unit: '%' } } })] });
    const gate = evaluateGate(inp, traceExposure(inp));
    expect(gate.checks.find((c) => c.id === 'calculation_inputs')!.details[0].message).toMatch(/conflicting values for 'R'/);
    const units = gate.checks.find((c) => c.id === 'units')!.details[0].message;
    expect(units).toMatch(/result unit 'mg' differs/);
    expect(units).toMatch(/specification unit 'g' differs/);
  });

  it('fails the specification check for a missing version', () => {
    const rec = cds('T1', '2025-03-01', 99);
    const inp = input([rec], { lims: [lims(rec.sampleId, { specVersion: '' })] });
    expect(evaluateGate(inp, traceExposure(inp)).checks.find((c) => c.id === 'specification')!.details[0].message).toMatch(/limits or version missing/);
  });

  it('fails the uncertainty check for a missing certificate uncertainty and an incomplete method model', () => {
    const inp = input([cds('T1', '2025-03-01', 99)], {
      assessment: params({ correction: { ...params().correction, expandedUncertainty: null, coverageFactor: 0 } }),
      methods: [method({ coverageFactor: null, variables: method().variables.map((v) => (v.name === 'R' ? { ...v, uncertaintyValue: null } : v)) })],
    });
    const msgs = evaluateGate(inp, traceExposure(inp)).checks.find((c) => c.id === 'uncertainty')!.details.map((d) => d.message);
    expect(msgs).toEqual([
      'The expanded uncertainty of the corrected potency is not recorded.',
      'The coverage factor of the potency uncertainty is not recorded.',
      'M v1: coverage factor for the expanded uncertainty is not defined.',
      "M v1: Variable 'R': standard uncertainty is required and must be zero or greater.",
    ]);
  });
});

// ---------------------------------------------------------------- calculation

describe('reconstruction and uncertainty', () => {
  it('uses LIMS-supplied inputs and approved constants, with relative constant uncertainty', () => {
    const m = method({ equation: 'R * P / P0 * F * LC / LC' });
    m.variables.push({ name: 'LC', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0 });
    const rec = cds('T1', '2025-03-01', 98.4);
    const res = resolveInputs(params(), rec, lims(rec.sampleId, { variables: { LC: { value: 0.5, unit: 'g' } } }), m);
    expect(res.problems).toEqual([]);
    expect(res.inputs.find((i) => i.name === 'LC')).toMatchObject({ source: 'lims', value: 500, factor: 1000 });
    const { calc } = calculateRecord(params(), rec, m, res);
    const f = calc!.uncertainty!.components.find((c) => c.name === 'F')!;
    expect(f).toMatchObject({ shared: true, standardUncertainty: 0.0005 });
    expect(calc!.correctedText).toBe('95.9');
  });

  it('reports a potency unit that cannot be converted and missing potency values', () => {
    const rec = cds('T1', '2025-03-01', 98.4);
    const res = resolveInputs(params({ standard: { ...params().standard, potencyUnit: 'mg/mg' } }), rec, null, method());
    expect(res.problems[0]).toEqual({ check: 'units', message: expect.stringMatching(/^potency unit 'mg\/mg' cannot be converted/) });
    const noPotency = calculateRecord(params(), rec, method(), { ...res, originalPotency: null });
    expect(noPotency.exceptions[0].code).toBe('NO_POTENCY');
  });

  it('reports equation and evaluation errors as exceptions', () => {
    const rec = cds('T1', '2025-03-01', 98.4);
    const broken = method({ equation: 'R * P / ' });
    const r1 = calculateRecord(params(), rec, broken, resolveInputs(params(), rec, null, method()));
    expect(r1.exceptions[0].code).toBe('EQUATION_ERROR');
    const divZero = method({ equation: 'R * P / (P0 - P0) * F' });
    const r2 = calculateRecord(params(), rec, divZero, resolveInputs(params(), rec, null, divZero));
    expect(r2.exceptions[0]).toMatchObject({ code: 'EVALUATION_ERROR', message: expect.stringMatching(/Division by zero/) });
    expect(getAst('R + 1')).toBe(getAst('R + 1'));
  });

  it('gives a zero-width interval when every uncertainty is zero', () => {
    const m = method({ variables: method().variables.map((v) => (v.uncertaintyValue !== null ? { ...v, uncertaintyValue: 0 } : v)) });
    const a = params({ correction: { ...params().correction, expandedUncertainty: 0 } });
    const rec = cds('T1', '2025-03-01', 98.4);
    const { calc } = calculateRecord(a, rec, m, resolveInputs(a, rec, null, m));
    expect(calc!.uncertainty).toMatchObject({ combined: 0, expanded: 0, sharedPercent: 0 });
    expect(calc!.uncertainty!.components.every((c) => c.percent === 0)).toBe(true);
  });
});

// ---------------------------------------------------------------- specification

describe('specification comparison', () => {
  const two = { low: 98, high: 102, version: 'V', unit: '%' };
  const nlt = { low: 98, high: null, version: 'V', unit: '%' };
  const nmt = { low: null, high: 0.5, version: 'V', unit: '%' };
  it('classifies intervals on both sides, with inclusive limits', () => {
    expect(classifyInterval(98, 102, two)).toEqual({ classification: 'within', side: null });
    expect(classifyInterval(97.9, 99, two)).toEqual({ classification: 'crosses', side: 'lower' });
    expect(classifyInterval(101, 102.1, two)).toEqual({ classification: 'crosses', side: 'upper' });
    expect(classifyInterval(95, 97, two)).toEqual({ classification: 'outside', side: 'lower' });
    expect(classifyInterval(103, 104, two)).toEqual({ classification: 'outside', side: 'upper' });
  });

  it('handles one-sided specifications', () => {
    expect(classifyInterval(99, 200, nlt).classification).toBe('within');
    expect(classifyInterval(0.4, 0.6, nmt)).toEqual({ classification: 'crosses', side: 'upper' });
    expect(signedMargin(0.2, nmt)).toBeCloseTo(0.3, 12);
    expect(signedMargin(1, { low: null, high: null, version: '', unit: '' })).toBeNull();
    expect(conforms(0.6, nmt)).toBe(false);
    expect(specText(nlt, '%')).toBe('not less than 98 %');
    expect(specText(nmt, '%')).toBe('not more than 0.5 %');
  });

  it('describes results in neutral language', () => {
    expect(describeInterval('within', null, '98.1', '99.0', two, '%')).toBe('Corrected interval 98.1 to 99.0 % lies within the specification (98 to 102 %).');
    expect(describeInterval('crosses', 'lower', '97.0', '98.8', two, '%')).toBe('Corrected interval 97.0 to 98.8 % crosses the lower specification limit (98 %).');
    expect(describeInterval('outside', 'upper', '102.5', '103.0', two, '%')).toMatch(/lies entirely above the upper specification limit \(102 %\)/);
    expect(Object.values(CLASSIFICATION_LABELS).join(' ')).not.toMatch(/fail|reject|pass/i);
  });
});

// ---------------------------------------------------------------- prioritisation, retest, risk

const result = (over: Partial<RecordResult>): RecordResult => ({
  recordId: 'r',
  testId: 't',
  sampleId: 's',
  testDate: '2025-01-01',
  standardLot: 'L',
  batchId: 'b',
  product: 'p',
  batchStatus: null,
  trace: { status: 'included', reasons: [] },
  methodVersionDocId: 'M@v1',
  methodLabel: 'M v1',
  reported: 99,
  resultUnit: '%',
  spec: { low: 98, high: 102, version: 'V', unit: '%' },
  calc: null,
  classification: null,
  side: null,
  classificationReason: null,
  originalConforms: true,
  conclusionMayChange: false,
  exceptions: [],
  priority: null,
  retest: null,
  risk: null,
  ...over,
});

const withCalc = (corrected: number, U: number, classification: RecordResult['classification'], over: Partial<RecordResult> = {}) =>
  result({
    classification,
    calc: {
      equation: '',
      inputs: [],
      originalPotency: 100,
      correctedPotency: 97.5,
      recalculatedOriginal: 99,
      recalculatedOriginalText: '99.0',
      reportedText: '99.0',
      provenanceMatch: true,
      corrected,
      correctedText: String(corrected),
      uncertainty: {
        combined: U / 2,
        coverageFactor: 2,
        expanded: U,
        lower: corrected - U,
        upper: corrected + U,
        lowerText: String(corrected - U),
        upperText: String(corrected + U),
        shared: 0,
        independent: 0,
        sharedPercent: 0,
        components: [],
      },
    },
    ...over,
  });

describe('prioritisation', () => {
  it('orders by tier, then by normalised margin, with zero U falling back to the margin', () => {
    const records = [
      withCalc(100, 0.5, 'within', { testId: 'within-far' }),
      withCalc(98.6, 0, 'within', { testId: 'within-zeroU' }),
      result({ testId: 'exception', exceptions: [{ code: 'X', message: 'boom' }], reported: 98.2 }),
      withCalc(97.9, 0.5, 'crosses', { testId: 'crossing' }),
      withCalc(96, 0.5, 'outside', { testId: 'outside' }),
    ];
    assignPriorities(records);
    const ordered = [...records].sort((a, b) => a.priority!.rank - b.priority!.rank);
    expect(ordered.map((r) => r.testId)).toEqual(['outside', 'crossing', 'exception', 'within-far', 'within-zeroU']);
    expect(ordered[2].priority).toMatchObject({ tier: 3, tierLabel: PRIORITY_TIERS[3] });
    expect(ordered[2].priority!.reasons.join(' ')).toMatch(/boom.*Evidence incomplete.*0\.2 % from the nearest/);
    expect(ordered[4].priority!.normalizedMargin).toBeNull();
  });

  it('explains when the original result was already outside the specification', () => {
    const r = withCalc(96, 0.5, 'outside', { originalConforms: false, reported: 97 });
    assignPriorities([r]);
    expect(r.priority!.reasons.join(' ')).toMatch(/was already outside the specification/);
  });
});

describe('retest selection', () => {
  it('collapses selections to one retest per sample', () => {
    const records = [
      withCalc(97.9, 0.5, 'crosses', { testId: 'A1', sampleId: 'S1', side: 'lower' }),
      withCalc(97.8, 0.5, 'crosses', { testId: 'A2', sampleId: 's1', side: 'lower' }),
      withCalc(96, 0.5, 'outside', { testId: 'B1', sampleId: 'S2' }),
    ];
    assignPriorities(records);
    const { set, summary } = selectRetests(records);
    // A2 (sample 's1') is closer to the limit, so it represents the sample; A1 ('S1', same sample) is covered by it.
    expect(set.map((s) => `${s.sampleId}:${s.rule}`)).toEqual(['S2:R2', 's1:R1']);
    expect(records.find((r) => r.testId === 'A2')!.retest).toMatchObject({ rule: 'R1', coveredBySample: null });
    expect(records.find((r) => r.testId === 'A1')!.retest).toMatchObject({ coveredBySample: 's1' });
    expect(summary).toMatch(/Retest 2 sample\(s\) out of 3/);
  });

  it('explains when no retest is indicated or none can be derived', () => {
    const within = [withCalc(100, 0.5, 'within')];
    assignPriorities(within);
    expect(selectRetests(within).summary).toMatch(/No physical retest is indicated/);
    expect(selectRetests([result({})]).summary).toMatch(/No reconstructed results/);
    expect(RETEST_RULES.map((r) => r.id)).toEqual(['R1', 'R2', 'R3']);
  });
});

describe('risk characterisation', () => {
  it('ranks by original proximity, places records without a specification last and lists gaps', () => {
    const gate: GateResult = {
      mode: 'risk',
      reasons: [],
      checks: [
        { id: 'correction_value', label: 'Correction', status: 'fail', summary: 'missing', details: [{ message: 'no value' }] },
        { id: 'specification', label: 'Spec', status: 'fail', summary: 'missing', details: [{ recordId: 'r3', message: 'r3: no spec' }] },
        { id: 'issue_scope', label: 'Scope', status: 'pass', summary: 'ok', details: [] },
      ],
    };
    const records = [
      result({ recordId: 'r1', testId: 'T1', reported: 101.5 }),
      result({ recordId: 'r2', testId: 'T2', reported: 97 }),
      result({ recordId: 'r3', testId: 'T3', spec: null, trace: { status: 'flagged', reasons: [{ code: 'MISSING_SAMPLE_RELATIONSHIP', message: 'No LIMS record.' }] } }),
    ];
    const summary = characteriseRisk(gate, records);
    expect(records.map((r) => [r.testId, r.risk!.rank])).toEqual([
      ['T1', 2],
      ['T2', 1],
      ['T3', 3],
    ]);
    expect(records[1].risk!.reasonText).toMatch(/lies 1 % outside the specification/);
    expect(records[2].risk!.gaps).toEqual(['No LIMS record.', 'Spec: r3: no spec']);
    expect(records[2].risk!.reasonText).toMatch(/specification limits unavailable/);
    expect(summary.evidenceAvailable).toEqual(['Scope: ok']);
    expect(summary.statement).toMatch(/2 evidence requirement\(s\) are not met. 3 exposed record\(s\)/);
  });
});

// ---------------------------------------------------------------- full run

describe('engine run', () => {
  it('reports correlation for a single result and counts every category', () => {
    const out = runEngine(input([cds('T1', '2025-03-01', 98.4)]));
    expect(out.correlation).toMatchObject({ resultCount: 1, pairCount: 0, minR: null });
    expect(out.counts).toMatchObject({ records: 1, included: 1, reconstructed: 1, retest: 1 });
    expect(out.methodsUsed).toEqual(['M@v1']);
  });

  it('records method constants as shared between results of the same method version', () => {
    const out = runEngine(input([cds('T1', '2025-03-01', 98.4), cds('T2', '2025-03-02', 101)]));
    expect(out.correlation!.sharedComponents).toEqual(['F', 'P']);
    expect(out.correlation!.statement).toMatch(/is 0\.\d+|ranges from/);
  });
});
