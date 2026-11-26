import { describe, expect, it } from 'vitest';
import { canonicalStringify } from '../../src/engine/canonical';
import { parseIsoDate } from '../../src/engine/dates';
import { ExpressionError, evaluate, evaluateWithGradient, parseExpression } from '../../src/engine/expression';
import { validateFile, validateLimsRow } from '../../src/engine/importValidation';
import { resolveMethodVersion, validateMethodDefinition } from '../../src/engine/methods';
import { applyRounding } from '../../src/engine/rounding';
import { runEngine } from '../../src/engine/run';
import type { AssessmentParams, CdsRecord, EngineInput, LimsRecord, MethodVersion } from '../../src/engine/types';
import { convertUnit } from '../../src/engine/units';

// ---------------------------------------------------------------- fixtures (test-only inputs)

const assessment = (over: Partial<AssessmentParams> = {}): AssessmentParams => ({
  id: 'AMIE-TEST',
  issueType: 'potency_reassignment',
  standard: { name: 'Reference standard', lotId: 'RS-001', originalPotency: 100, potencyUnit: '%', validFrom: '2025-01-01', validTo: '2025-12-31' },
  correction: {
    correctedPotency: 97.5,
    approvalStatus: 'approved',
    approvalReference: 'CoA rev 2',
    approvedBy: 'QA',
    approvalDate: '2026-01-10',
    expandedUncertainty: 0.3,
    coverageFactor: 2,
    uncertaintySource: 'Certificate',
  },
  affectedFrom: '',
  affectedTo: '',
  ...over,
});

/** Proportional-correction method used only to exercise the engine in tests. */
const ratioMethod = (over: Partial<MethodVersion> = {}): MethodVersion => ({
  docId: 'M1@v1',
  methodId: 'M1',
  methodName: 'Test method',
  version: 1,
  status: 'approved',
  equation: 'R * P / P0',
  resultUnit: '%',
  variables: [
    { name: 'R', kind: 'input', unit: '%', description: '', value: null, uncertaintyType: 'relative', uncertaintyValue: 0.15 },
    { name: 'P', kind: 'potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
    { name: 'P0', kind: 'original_potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
  ],
  coverageFactor: 2,
  rounding: { mode: 'decimals', digits: 1, tie: 'half_up' },
  effectiveFrom: '2024-01-01',
  effectiveTo: '',
  sourceDocument: 'TEST-SOP',
  ...over,
});

const cds = (id: string, sample: string, date: string, reported: number, lot = 'RS-001', vars?: CdsRecord['variables']): CdsRecord => ({
  id,
  testId: id,
  sampleId: sample,
  testDate: date,
  testTimestamp: date,
  methodId: 'M1',
  standardLot: lot,
  reportedResult: reported,
  resultUnit: '%',
  variables: vars ?? { R: { value: reported, unit: '%' } },
});

const lims = (sample: string, batch: string): LimsRecord => ({
  id: `L-${sample}`,
  sampleId: sample,
  batchId: batch,
  product: 'Product A',
  specVersion: 'SPEC-1',
  specLow: 98,
  specHigh: 102,
  specUnit: '%',
  batchStatus: 'Released',
  variables: {},
});

const baseInput = (over: Partial<EngineInput> = {}): EngineInput => ({
  assessment: assessment(),
  cds: [
    cds('T1', 'S1', '2025-03-01', 98.4),
    cds('T2', 'S2', '2025-04-01', 101.5),
    cds('T3', 'S3', '2025-05-01', 100.4),
    cds('T4', 'S4', '2025-05-02', 99.9, 'RS-999'),
    cds('T5', 'S5', '2026-02-01', 99.0),
  ],
  lims: [lims('S1', 'B1'), lims('S2', 'B2'), lims('S3', 'B3'), lims('S4', 'B4'), lims('S5', 'B5')],
  quarantinedLimsSampleIds: [],
  methods: [ratioMethod()],
  ...over,
});

// ---------------------------------------------------------------- expression

describe('expression', () => {
  it('respects precedence and associativity', () => {
    expect(evaluate(parseExpression('1 + 2 * 3'), {})).toBe(7);
    expect(evaluate(parseExpression('-2^2'), {})).toBe(-4);
    expect(evaluate(parseExpression('2^3^2'), {})).toBe(512);
    expect(evaluate(parseExpression('(1 + 2) * 3 / 9'), {})).toBe(1);
    expect(evaluate(parseExpression('sqrt(16) + ln(1) + log10(100)'), {})).toBe(6);
  });

  it('gives exact partial derivatives', () => {
    const { value, gradient } = evaluateWithGradient(parseExpression('a * b / c + a^2'), { a: 2, b: 3, c: 4 }, ['a', 'b', 'c']);
    expect(value).toBeCloseTo(5.5, 12);
    expect(gradient.a).toBeCloseTo(3 / 4 + 4, 12);
    expect(gradient.b).toBeCloseTo(0.5, 12);
    expect(gradient.c).toBeCloseTo(-6 / 16, 12);
  });

  it('treats a repeated variable as one fully correlated quantity', () => {
    const { gradient } = evaluateWithGradient(parseExpression('(A1 * P + A2 * P) / 2'), { A1: 1, A2: 3, P: 10 }, ['P']);
    expect(gradient.P).toBe(2);
  });

  it('rejects unsafe or malformed input', () => {
    expect(() => parseExpression('alert(1)')).toThrow(ExpressionError);
    expect(() => parseExpression('a +')).toThrow(ExpressionError);
    expect(() => parseExpression('a ; b')).toThrow(ExpressionError);
    expect(() => evaluate(parseExpression('a / b'), { a: 1, b: 0 })).toThrow(/Division by zero/);
    expect(() => evaluate(parseExpression('a * x'), { a: 1 })).toThrow(/No value/);
  });
});

// ---------------------------------------------------------------- rounding, units, dates

describe('rounding', () => {
  const dec = (digits: number, tie: 'half_up' | 'half_even' = 'half_up') => ({ mode: 'decimals' as const, digits, tie });
  it('rounds decimal-exactly', () => {
    expect(applyRounding(1.005, dec(2)).text).toBe('1.01');
    expect(applyRounding(95.94, dec(1)).text).toBe('95.9');
    expect(applyRounding(98.9625, dec(1)).text).toBe('99.0');
    expect(applyRounding(9.96, dec(1)).text).toBe('10.0');
    expect(applyRounding(-0.04, dec(1)).text).toBe('0.0');
  });
  it('supports half-to-even and significant figures', () => {
    expect(applyRounding(2.5, dec(0, 'half_even')).text).toBe('2');
    expect(applyRounding(3.5, dec(0, 'half_even')).text).toBe('4');
    expect(applyRounding(0.0999, { mode: 'significant', digits: 2, tie: 'half_up' }).text).toBe('0.10');
    expect(applyRounding(12345, { mode: 'significant', digits: 3, tie: 'half_up' }).text).toBe('12300');
  });
});

describe('units and dates', () => {
  it('converts only defined unit families', () => {
    expect(convertUnit(1.5, 'g', 'mg')).toEqual({ ok: true, factor: 1000, value: 1500 });
    const mv = convertUnit(0.5, 'mg/mL', 'µg/mL');
    expect(mv.ok && mv.value).toBe(500);
    expect(convertUnit(1, 'mL', 'mg').ok).toBe(false);
    expect(convertUnit(1, '%', '% w/w').ok).toBe(false);
    expect(convertUnit(1, 'mAU*s', 'mau * s').ok).toBe(true);
  });
  it('accepts ISO dates only', () => {
    expect(parseIsoDate('2025-03-14')?.date).toBe('2025-03-14');
    expect(parseIsoDate('2025-03-14T10:22')?.date).toBe('2025-03-14');
    expect(parseIsoDate('14/03/2025')).toBeNull();
    expect(parseIsoDate('2025-02-30')).toBeNull();
  });
});

// ---------------------------------------------------------------- import validation

describe('import validation', () => {
  const header = ['test_id', 'sample_id', 'test_date', 'method_id', 'standard_lot', 'reported_result', 'result_unit', 'R [%]'];
  it('rejects files with missing required columns', () => {
    const v = validateFile('cds', [['test_id', 'sample_id'], ['T1', 'S1']], new Set());
    expect(v.structuralErrors[0]).toMatch(/test_date/);
    expect(v.rows).toHaveLength(0);
  });
  it('quarantines invalid and duplicate rows with reasons', () => {
    const v = validateFile(
      'cds',
      [
        header,
        ['T1', 'S1', '2025-03-01', 'M1', 'RS-001', '98.4', '%', '98.4'],
        ['T2', 'S2', '01/03/2025', 'M1', 'RS-001', '98,4', '%', 'abc'],
        ['T3', 'S3', '2025-03-01', 'M1', 'RS-001', '99.1', '%', ''],
        ['T3', 'S3', '2025-03-01', 'M1', 'RS-001', '99.1', '%', ''],
        ['T9', 'S9', '2025-03-01', 'M1', 'RS-001', '99.1', '%', ''],
      ],
      new Set(['t9']),
    );
    expect(v.accepted).toBe(1);
    expect(v.quarantined).toBe(4);
    const t2 = v.rows[1].errors.map((e) => e.message).join(' | ');
    expect(t2).toMatch(/ISO 8601/);
    expect(t2).toMatch(/decimal comma/);
    expect(t2).toMatch(/R: 'abc'/);
    expect(v.rows[2].errors[0].message).toMatch(/Duplicate test_id/);
    expect(v.rows[4].errors[0].message).toMatch(/already been imported/);
  });
  it('requires at least one specification limit', () => {
    const issues = validateLimsRow({
      fields: { sample_id: 'S1', batch_id: 'B1', product: 'P', spec_version: 'V1', spec_low: '', spec_high: '', spec_unit: '%' },
      variables: {},
    });
    expect(issues.map((i) => i.message).join()).toMatch(/At least one specification limit/);
  });
});

// ---------------------------------------------------------------- method registry

describe('method registry', () => {
  it('validates completeness of a method definition', () => {
    const { docId: _d, status: _s, version: _v, ...draft } = ratioMethod();
    expect(validateMethodDefinition(draft)).toEqual([]);
    const broken = { ...draft, equation: 'R * P / Q', coverageFactor: null };
    const errors = validateMethodDefinition(broken).join(' | ');
    expect(errors).toMatch(/Coverage factor/);
    expect(errors).toMatch(/'Q', which is not defined/);
    expect(errors).toMatch(/'P0' is defined but not used/);
  });
  it('selects the version in force and never substitutes an older version', () => {
    const v1 = ratioMethod();
    const v2 = ratioMethod({ docId: 'M1@v2', version: 2, effectiveFrom: '2025-06-01', status: 'pending_approval' });
    expect(resolveMethodVersion([v1, v2], 'm1', '2025-05-31')).toMatchObject({ ok: true });
    expect(resolveMethodVersion([v1, v2], 'M1', '2025-06-01')).toMatchObject({ ok: false, code: 'VERSION_NOT_APPROVED' });
    expect(resolveMethodVersion([v1], 'M1', '2023-12-31')).toMatchObject({ ok: false, code: 'NO_VERSION_IN_FORCE' });
    expect(resolveMethodVersion([v1], 'X', '2025-01-01')).toMatchObject({ ok: false, code: 'NO_METHOD' });
    const v3 = ratioMethod({ docId: 'M1@v3', version: 3, effectiveFrom: '2024-01-01' });
    expect(resolveMethodVersion([v1, v3], 'M1', '2025-01-01')).toMatchObject({ ok: false, code: 'AMBIGUOUS_VERSION' });
  });
});

// ---------------------------------------------------------------- full run

describe('assessment run', () => {
  it('reproduces the business-plan worked example in Quantitative Mode', () => {
    const out = runEngine(baseInput());
    expect(out.mode).toBe('quantitative');
    expect(out.gate.checks.every((c) => c.status === 'pass')).toBe(true);
    const byId = Object.fromEntries(out.records.map((r) => [r.testId, r]));

    // tracing
    expect(byId.T4.trace.status).toBe('excluded');
    expect(byId.T4.trace.reasons[0].code).toBe('DIFFERENT_LOT');
    expect(byId.T5.trace.reasons[0].code).toBe('OUTSIDE_VALIDITY_PERIOD');
    expect(out.counts).toMatchObject({ records: 5, included: 3, excluded: 2, reconstructed: 3 });

    // reconstruction: 98.4 -> 95.9 (outside), 101.5 -> 99.0 (within)
    expect(byId.T1.calc?.correctedText).toBe('95.9');
    expect(byId.T1.calc?.provenanceMatch).toBe(true);
    expect(byId.T1.classification).toBe('outside');
    expect(byId.T1.conclusionMayChange).toBe(true);
    expect(byId.T2.calc?.correctedText).toBe('99.0');
    expect(byId.T2.classification).toBe('within');
    expect(byId.T3.classification).toBe('crosses');

    // uncertainty: u_c^2 = (R/P0 * U/k)^2 + (P/P0 * 0.15% * R)^2
    const u = byId.T1.calc!.uncertainty!;
    const expected = Math.sqrt((0.984 * 0.15) ** 2 + (0.975 * 98.4 * 0.0015) ** 2);
    expect(u.combined).toBeCloseTo(expected, 12);
    expect(u.expanded).toBeCloseTo(2 * expected, 12);
    expect(u.components.find((c) => c.name === 'P')?.shared).toBe(true);

    // prioritisation: outside first, then crossing, then within
    expect([byId.T1.priority?.rank, byId.T3.priority?.rank, byId.T2.priority?.rank]).toEqual([1, 2, 3]);

    // retest set: R1 for the crossing interval, R2 confirmation for the changed conclusion
    expect(out.retestSet.map((s) => `${s.testId}:${s.rule}`).sort()).toEqual(['T1:R2', 'T3:R1']);

    // correlation between two results via the shared potency component
    const u2 = byId.T2.calc!.uncertainty!;
    const cP1 = u.components.find((c) => c.name === 'P')!;
    const cP2 = u2.components.find((c) => c.name === 'P')!;
    const r12 = (cP1.sensitivity * cP1.standardUncertainty * cP2.sensitivity * cP2.standardUncertainty) / (u.combined * u2.combined);
    expect(out.correlation!.minR! <= r12 + 1e-12 && r12 - 1e-12 <= out.correlation!.maxR!).toBe(true);
  });

  it('is deterministic for identical inputs', () => {
    expect(canonicalStringify(runEngine(baseInput()))).toBe(canonicalStringify(runEngine(baseInput())));
  });

  it('routes a missing or unapproved correction value to Risk / Investigation Mode', () => {
    const missing = runEngine(baseInput({ assessment: assessment({ correction: { ...assessment().correction, correctedPotency: null } }) }));
    expect(missing.mode).toBe('risk');
    expect(missing.records.every((r) => r.calc === null)).toBe(true);
    expect(missing.gate.checks.find((c) => c.id === 'correction_value')?.status).toBe('fail');
    const exposed = missing.records.filter((r) => r.trace.status !== 'excluded');
    expect(exposed.map((r) => r.risk?.rank)).toEqual(expect.arrayContaining([1, 2, 3]));
    expect(missing.risk?.evidenceMissing.join()).toMatch(/Approved reference-standard correction value/);

    const pending = runEngine(baseInput({ assessment: assessment({ correction: { ...assessment().correction, approvalStatus: 'pending' } }) }));
    expect(pending.mode).toBe('risk');
  });

  it('routes unsupported issue types and missing relationships to Risk mode', () => {
    expect(runEngine(baseInput({ assessment: assessment({ issueType: 'storage_excursion' }) })).mode).toBe('risk');
    const noLims = runEngine(baseInput({ lims: [lims('S2', 'B2'), lims('S3', 'B3')] }));
    expect(noLims.mode).toBe('risk');
    expect(noLims.records.find((r) => r.testId === 'T1')?.trace.status).toBe('flagged');
    expect(noLims.gate.checks.find((c) => c.id === 'specification')?.status).toBe('fail');
  });

  it('flags missing inputs and unit mismatches in the gate', () => {
    const input = baseInput();
    input.cds[0] = cds('T1', 'S1', '2025-03-01', 98.4, 'RS-001', {});
    input.cds[1] = cds('T2', 'S2', '2025-04-01', 101.5, 'RS-001', { R: { value: 101.5, unit: 'mg' } });
    const out = runEngine(input);
    expect(out.mode).toBe('risk');
    expect(out.gate.checks.find((c) => c.id === 'calculation_inputs')?.details[0].message).toMatch(/T1: missing 'R'/);
    expect(out.gate.checks.find((c) => c.id === 'units')?.details[0].message).toMatch(/T2/);
  });

  it('raises a provenance exception when the original result cannot be reproduced', () => {
    const raw = ratioMethod({
      equation: '(A_spl / A_std) * (W_std / W_spl) * P',
      variables: [
        { name: 'A_spl', kind: 'input', unit: 'mAU*s', description: '', value: null, uncertaintyType: 'relative', uncertaintyValue: 0.3 },
        { name: 'A_std', kind: 'input', unit: 'mAU*s', description: '', value: null, uncertaintyType: 'relative', uncertaintyValue: 0.3 },
        { name: 'W_std', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0.02 },
        { name: 'W_spl', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0.02 },
        { name: 'P', kind: 'potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
      ],
    });
    const vars = (aSpl: number) => ({
      A_spl: { value: aSpl, unit: 'mAU*s' },
      A_std: { value: 1000, unit: 'mAU*s' },
      W_std: { value: 0.025, unit: 'g' },
      W_spl: { value: 25, unit: 'mg' },
    });
    const input = baseInput({
      methods: [raw],
      cds: [cds('T1', 'S1', '2025-03-01', 98.4, 'RS-001', vars(984)), cds('T2', 'S2', '2025-04-01', 101.5, 'RS-001', vars(1000))],
    });
    const out = runEngine(input);
    expect(out.mode).toBe('quantitative');
    const t1 = out.records.find((r) => r.testId === 'T1')!;
    expect(t1.calc?.inputs.find((i) => i.name === 'W_std')).toMatchObject({ value: 25, factor: 1000 });
    expect(t1.calc?.correctedText).toBe('95.9');
    const t2 = out.records.find((r) => r.testId === 'T2')!;
    expect(t2.exceptions[0].code).toBe('PROVENANCE_MISMATCH');
    expect(t2.calc?.corrected).toBeNull();
    expect(t2.priority?.tier).toBe(3);
  });
});
