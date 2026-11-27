import { describe, expect, it } from 'vitest';
import { setRepo } from '../../src/data';
import { validateFile } from '../../src/engine/importValidation';
import { listAuditForAssessment } from '../../src/services/audit';
import { loadFile } from '../../src/services/files';
import { createAssessment } from '../../src/services/assessments';
import {
  RecordValidationError,
  addManualRecord,
  displayKey,
  existingKeys,
  importCsv,
  listRecords,
  lockedFields,
  parseCsvText,
  quarantineRecord,
  releaseRecord,
  rowOf,
  updateRecord,
} from '../../src/services/records';
import { CDS_CSV, LIMS_CSV, assessmentForm, fresh, freshRepo, importText, makeUser } from '../helpers/scenario';

async function setup() {
  const repo = freshRepo();
  const analyst = await makeUser('analyst');
  const reviewer = await makeUser('reviewer');
  const a = await createAssessment(analyst, assessmentForm());
  return { repo, analyst, reviewer, a };
}

const limsRow = (over: Record<string, string> = {}) => ({
  fields: { sample_id: 'S-900', batch_id: 'B-900', product: 'P', spec_version: 'V', spec_low: '98', spec_high: '102', spec_unit: '%', batch_status: '', ...over },
  variables: {},
});

describe('CSV parsing', () => {
  it('handles BOM, CRLF line endings, quoted fields and blank lines', () => {
    expect(parseCsvText('﻿a,b\r\n"1,5","x ""y"""\r\n\r\n3,4\r\n')).toEqual([
      ['a', 'b'],
      ['1,5', 'x "y"'],
      ['3', '4'],
    ]);
  });
});

describe('CSV import', () => {
  it('saves accepted and quarantined rows with their original values, the file reference and an audit entry', async () => {
    const { analyst, a } = await setup();
    const { upload, storageWarning } = await importText(analyst, a.id, 'cds', CDS_CSV, 'cds.csv');
    expect(storageWarning).toBeNull();
    expect(upload).toMatchObject({ rows: 7, accepted: 6, quarantined: 1, recordType: 'cds', fileName: 'cds.csv', storageError: null });
    expect(upload.sha256).toMatch(/^[0-9a-f]{64}$/);
    // The CSV file itself is kept in Firestore (no Firebase Storage) and can be retrieved exactly.
    expect(upload.fileId).toMatch(/^file_/);
    const stored = await loadFile(upload.fileId!);
    expect(await stored.blob.text()).toBe(CDS_CSV);
    expect(stored.file).toMatchObject({ assessmentId: a.id, kind: 'csv', sha256: upload.sha256 });
    const records = await listRecords(a.id);
    const t7 = records.find((r) => r.fields.test_id === 'T-007')!;
    expect(t7.status).toBe('quarantined');
    expect(t7.errors.map((e) => e.message).join(' ')).toMatch(/ISO 8601.*decimal comma/);
    expect(t7.originalRow.find((c) => c.column === 'reported_result')!.value).toBe('98,7');
    expect(t7.originalRow.find((c) => c.column === 'analyst')!.value).toBe('AK');
    expect((await fresh(a.id)).uploads).toHaveLength(1);
    const audit = (await listAuditForAssessment(a.id)).find((e) => e.action === 'import.csv')!;
    expect(audit.summary).toMatch(/6 accepted, 1 quarantined/);
  });

  it('rejects a file with structural errors, saving nothing but auditing the attempt', async () => {
    const { analyst, a } = await setup();
    await expect(importText(analyst, a.id, 'lims', 'sample_id,batch_id\nS,B', 'bad.csv')).rejects.toThrow(/Required column\(s\) missing/);
    expect(await listRecords(a.id)).toEqual([]);
    expect((await listAuditForAssessment(a.id)).map((e) => e.action)).toContain('import.csv_rejected');
  });

  it('keeps the records and reports the error when the file copy cannot be saved', async () => {
    const { repo, analyst, a } = await setup();
    setRepo(
      Object.assign(Object.create(Object.getPrototypeOf(repo)), repo, {
        setMany: (col: string, items: { id: string; data: object }[]) =>
          col === 'storedFileChunks' ? Promise.reject(new Error('quota exceeded')) : repo.setMany(col, items),
      }),
    );
    const { upload, storageWarning } = await importText(analyst, a.id, 'lims', LIMS_CSV, 'lims.csv');
    expect(storageWarning).toBe('quota exceeded');
    expect(upload).toMatchObject({ fileId: null, storageError: 'quota exceeded' });
    expect(await listRecords(a.id)).toHaveLength(6);
    setRepo(repo);
  });

  it('only allows the preparing analyst to import', async () => {
    const { reviewer, a } = await setup();
    const v = validateFile('lims', parseCsvText(LIMS_CSV), new Set());
    await expect(importCsv(reviewer, a, 'lims', { name: 'x.csv', size: 1, text: LIMS_CSV }, v)).rejects.toThrow(/Analyst/);
  });

  it('treats only accepted records as existing, so corrected data can be re-imported', async () => {
    const { analyst, a } = await setup();
    await importText(analyst, a.id, 'cds', CDS_CSV, 'cds.csv');
    const keys = existingKeys(await listRecords(a.id), 'cds');
    expect(keys.has('t-001')).toBe(true);
    expect(keys.has('t-007')).toBe(false);
    const again = await importText(analyst, a.id, 'cds', CDS_CSV.replace('15/06/2025', '2025-06-15').replace('"98,7"', '98.7'), 'cds-fixed.csv');
    expect(again.upload).toMatchObject({ accepted: 1, quarantined: 6 });
  });
});

describe('manual entry and corrections', () => {
  it('validates manual entries before saving and rejects duplicates', async () => {
    const { analyst, a } = await setup();
    const bad = await addManualRecord(analyst, a, 'lims', limsRow({ spec_low: 'abc', product: '' }), []).catch((e) => e);
    expect(bad).toBeInstanceOf(RecordValidationError);
    expect((bad as RecordValidationError).issues.map((i) => i.field)).toEqual(['product', 'spec_low']);
    const saved = await addManualRecord(analyst, a, 'lims', { ...limsRow(), variables: { LC: { raw: ' 500 ', unit: ' mg ' } } }, []);
    expect(saved).toMatchObject({ source: 'manual', status: 'accepted', variables: { LC: { raw: '500', unit: 'mg' } } });
    expect(saved.originalRow).toContainEqual({ column: 'LC [mg]', value: '500' });
    await expect(addManualRecord(analyst, a, 'lims', limsRow(), await listRecords(a.id))).rejects.toThrow(/already exists/);
    expect(displayKey('lims', rowOf(saved))).toBe('S-900');
  });

  it('locks imported values but allows missing information to be added', async () => {
    const { analyst, a } = await setup();
    await importText(analyst, a.id, 'lims', LIMS_CSV.replace(',Released', ','), 'lims.csv');
    const records = await listRecords(a.id);
    const s1 = records.find((r) => r.fields.sample_id === 'S-001')!;
    expect([...lockedFields(s1).fields].sort()).toEqual(['batch_id', 'product', 'sample_id', 'spec_high', 'spec_low', 'spec_unit', 'spec_version']);
    await expect(updateRecord(analyst, a, s1, { ...rowOf(s1), fields: { ...s1.fields, spec_low: '97.0' } }, records)).rejects.toThrow(
      /Imported value 'spec_low' cannot be changed/,
    );
    const updated = await updateRecord(analyst, a, s1, { ...rowOf(s1), fields: { ...s1.fields, batch_status: 'Released' } }, records);
    expect(updated).toMatchObject({ status: 'accepted', editCount: 1, fields: { batch_status: 'Released' } });
    const audit = (await listAuditForAssessment(a.id)).find((e) => e.action === 'record.updated')!;
    expect(audit.details.changes).toEqual({ batch_status: { before: '', after: 'Released' } });
  });

  it('locks imported calculation inputs', async () => {
    const { analyst, a } = await setup();
    await importText(analyst, a.id, 'cds', CDS_CSV, 'cds.csv');
    const records = await listRecords(a.id);
    const t1 = records.find((r) => r.fields.test_id === 'T-001')!;
    expect(lockedFields(t1).variables.has('W_std')).toBe(true);
    const { W_std: _removed, ...others } = t1.variables;
    await expect(updateRecord(analyst, a, t1, { fields: t1.fields, variables: others }, records)).rejects.toThrow(/'W_std' cannot be changed/);
  });

  it('fixes a quarantined row and keeps an analyst quarantine until it is released', async () => {
    const { analyst, a } = await setup();
    await importText(analyst, a.id, 'cds', CDS_CSV, 'cds.csv');
    let records = await listRecords(a.id);
    const t7 = records.find((r) => r.fields.test_id === 'T-007')!;
    expect(lockedFields(t7).fields.size).toBe(0);
    const stillBad = await updateRecord(analyst, a, t7, { ...rowOf(t7), fields: { ...t7.fields, test_date: '2025-06-15' } }, records);
    expect(stillBad.status).toBe('quarantined');
    expect(stillBad.errors.map((e) => e.field)).toEqual(['reported_result']);
    const fixed = await updateRecord(analyst, a, stillBad, { ...rowOf(stillBad), fields: { ...stillBad.fields, reported_result: '98.7' } }, records);
    expect(fixed).toMatchObject({ status: 'accepted', quarantineKind: null, errors: [] });

    records = await listRecords(a.id);
    const t1 = records.find((r) => r.fields.test_id === 'T-001')!;
    await expect(quarantineRecord(analyst, a, t1, ' ')).rejects.toThrow(/Give a reason/);
    const q = await quarantineRecord(analyst, a, t1, 'Instrument fault (test)');
    expect(q).toMatchObject({ status: 'quarantined', quarantineKind: 'manual', quarantineReason: 'Instrument fault (test)' });
    const edited = await updateRecord(analyst, a, q, rowOf(q), records);
    expect(edited.status).toBe('quarantined');
    const released = await releaseRecord(analyst, a, edited, records);
    expect(released).toMatchObject({ status: 'accepted', quarantineReason: '' });
    const actions = (await listAuditForAssessment(a.id)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['record.updated', 'record.quarantined', 'record.released']));
  });

  it('keeps a record quarantined when revalidation still finds problems', async () => {
    const { analyst, a } = await setup();
    await importText(analyst, a.id, 'cds', CDS_CSV, 'cds.csv');
    const records = await listRecords(a.id);
    const t7 = records.find((r) => r.fields.test_id === 'T-007')!;
    const result = await releaseRecord(analyst, a, t7, records);
    expect(result.status).toBe('quarantined');
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
