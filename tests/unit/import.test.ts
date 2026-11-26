import { describe, expect, it } from 'vitest';
import {
  analyseHeaders,
  rowFromCells,
  templateCsv,
  toCdsRecord,
  toLimsRecord,
  validateCdsRow,
  validateFile,
  validateLimsRow,
  type RowInput,
} from '../../src/engine/importValidation';

const cdsRow = (variables: RowInput['variables'] = {}, fields: Partial<Record<string, string>> = {}): RowInput => ({
  fields: {
    test_id: 'T-1',
    sample_id: 'S-1',
    test_date: '2025-03-01',
    method_id: 'M1',
    standard_lot: 'L1',
    reported_result: '98.4',
    result_unit: '%',
    ...fields,
  } as Record<string, string>,
  variables,
});

describe('calculation input units (brief: validate units)', () => {
  it('flags an input value whose column has no unit', () => {
    const issues = validateCdsRow(cdsRow({ W_std: { raw: '25', unit: '' } }));
    expect(issues).toContainEqual({ field: 'W_std', message: expect.stringMatching(/W_std: unit is missing/) });
  });

  it('does not flag an empty input (a missing input is a Sufficiency Gate finding, not an import error)', () => {
    expect(validateCdsRow(cdsRow({ W_std: { raw: '', unit: '' } }))).toEqual([]);
  });

  it('quarantines CSV rows whose input column header has an empty unit and explains why', () => {
    const v = validateFile(
      'cds',
      [
        ['test_id', 'sample_id', 'test_date', 'method_id', 'standard_lot', 'reported_result', 'result_unit', 'W_std []'],
        ['T-1', 'S-1', '2025-03-01', 'M1', 'L1', '98.4', '%', '25'],
      ],
      new Set(),
    );
    expect(v.quarantined).toBe(1);
    expect(v.rows[0].errors[0].message).toMatch(/unit is missing/);
    expect(v.analysis.warnings.join()).toMatch(/W_std \[\]' has no unit/);
  });

  it('applies the same rule to LIMS input columns', () => {
    const issues = validateLimsRow({
      fields: { sample_id: 'S', batch_id: 'B', product: 'P', spec_version: 'V', spec_low: '98', spec_high: '', spec_unit: '%' },
      variables: { LC: { raw: '500', unit: ' ' } },
    });
    expect(issues.map((i) => i.message)).toContain('LC: unit is missing; name the column "LC [unit]" (use [1] for dimensionless).');
  });
});

describe('headers and rows', () => {
  it('matches core columns case-insensitively and reads name [unit] input columns', () => {
    const a = analyseHeaders('cds', [' Test_ID ', 'Sample ID', 'test-date', 'METHOD_ID', 'standard_lot', 'reported_result', 'result_unit', 'W_std [mg]', 'Notes']);
    expect(a.missingColumns).toEqual([]);
    expect(a.headers.map((h) => h.kind)).toEqual(['core', 'core', 'core', 'core', 'core', 'core', 'core', 'variable', 'ignored']);
    expect(a.headers[7]).toMatchObject({ key: 'W_std', unit: 'mg' });
    expect(a.warnings[0]).toMatch(/Notes/);
  });

  it('rejects input columns that reuse a core field name and reports duplicate columns', () => {
    const a = analyseHeaders('cds', ['test_id', 'test_id', 'reported_result [%]', 'W [mg]', 'W [g]']);
    expect(a.duplicateColumns).toEqual(['test_id', 'W [g]']);
    expect(a.warnings.join()).toMatch(/uses the name of a core field/);
  });

  it('warns about columns without a header', () => {
    expect(analyseHeaders('lims', ['sample_id', '']).warnings.join()).toMatch(/Column 2 has no header/);
  });

  it('builds a row from cells, trimming values', () => {
    const a = analyseHeaders('cds', ['test_id', 'W_std [mg]']);
    expect(rowFromCells(a, [' T-9 ', ' 25.0 '])).toEqual({ fields: { test_id: 'T-9' }, variables: { W_std: { raw: '25.0', unit: 'mg' } } });
  });

  it('reports structural problems: no header, missing columns, no data rows', () => {
    expect(validateFile('cds', [], new Set()).structuralErrors).toEqual(
      expect.arrayContaining(['The file has no header row.', 'The file contains no data rows.']),
    );
    expect(validateFile('lims', [['sample_id']], new Set()).structuralErrors.join()).toMatch(/batch_id, product, spec_version/);
  });

  it('flags rows whose field count differs from the header', () => {
    const v = validateFile('lims', [['sample_id', 'batch_id', 'product', 'spec_version', 'spec_low', 'spec_high', 'spec_unit'], ['S', 'B', 'P', 'V', '1', '2']], new Set());
    expect(v.rows[0].errors[0].message).toBe('Row has 6 field(s) but the header has 7');
  });

  it('converts validated rows to typed records', () => {
    const cds = toCdsRecord('r1', cdsRow({ W: { raw: '1e3', unit: 'g' }, X: { raw: '', unit: 'g' } }, { test_date: '2025-03-01T10:15' }));
    expect(cds).toMatchObject({ testDate: '2025-03-01', testTimestamp: '2025-03-01T10:15', reportedResult: 98.4, variables: { W: { value: 1000, unit: 'g' } } });
    expect(cds.variables.X).toBeUndefined();
    const lims = toLimsRecord('l1', { fields: { sample_id: 'S', batch_id: 'B', product: 'P', spec_version: 'V', spec_low: '', spec_high: '2', spec_unit: '%' }, variables: {} });
    expect(lims).toMatchObject({ specLow: null, specHigh: 2, batchStatus: '' });
  });

  it('validates LIMS limits: numbers and order', () => {
    const issues = validateLimsRow({
      fields: { sample_id: 'S', batch_id: 'B', product: 'P', spec_version: 'V', spec_low: '103', spec_high: 'x', spec_unit: '%' },
      variables: {},
    });
    expect(issues.map((i) => i.field)).toEqual(['spec_high']);
    const order = validateLimsRow({
      fields: { sample_id: 'S', batch_id: 'B', product: 'P', spec_version: 'V', spec_low: '103', spec_high: '98', spec_unit: '%' },
      variables: {},
    });
    expect(order[0].message).toMatch(/greater than upper limit/);
  });

  it('does not treat rows without a key as duplicates of each other', () => {
    const header = ['test_id', 'sample_id', 'test_date', 'method_id', 'standard_lot', 'reported_result', 'result_unit'];
    const blankKey = ['', 'S', '2025-01-01', 'M', 'L', '1', '%'];
    const v = validateFile('cds', [header, blankKey, blankKey], new Set(['']));
    expect(v.rows.map((r) => r.errors.map((e) => e.message))).toEqual([['Test ID is required'], ['Test ID is required']]);
  });

  it('requires input names to be identifiers', () => {
    expect(validateCdsRow(cdsRow({ '1bad': { raw: '1', unit: 'mg' } }))[0].message).toMatch(/must start with a letter/);
  });

  it('produces header-only templates', () => {
    expect(templateCsv('lims')).toBe('sample_id,batch_id,product,spec_version,spec_low,spec_high,spec_unit,batch_status\n');
    expect(templateCsv('cds', ['W_std [mg]'])).toMatch(/result_unit,W_std \[mg\]\n$/);
  });
});
