import { beforeAll, describe, expect, it } from 'vitest';
import { setRepo } from '../../src/data';
import { LocalRepo } from '../../src/data/localRepo';
import { validateFile } from '../../src/engine/importValidation';
import type { MethodDraft } from '../../src/engine/methods';
import { createAssessment, emptyAssessmentForm, getAssessment, updateAssessmentDetails } from '../../src/services/assessments';
import { listAuditForAssessment } from '../../src/services/audit';
import { loginUser, registerUser } from '../../src/services/auth';
import { approveMethodVersion, createMethodVersion, listMethods, rejectMethodVersion } from '../../src/services/methodRegistry';
import { addManualRecord, existingKeys, importCsv, listRecords, parseCsvText, quarantineRecord, updateRecord } from '../../src/services/records';
import { generateReport } from '../../src/services/reports';
import { addReviewComment, approveAssessment, listReviewHistory, returnForRework, submitForReview } from '../../src/services/review';
import { buildEngineInput, computeInputHash, loadRun, runAssessment } from '../../src/services/runs';
import type { AssessmentDoc, SessionUser } from '../../src/services/types';

const repo = new LocalRepo();
setRepo(repo);

let analyst: SessionUser;
let reviewer: SessionUser;

const methodDraft = (): MethodDraft => ({
  methodId: 'HPLC-ASSAY-01',
  methodName: 'Test assay method',
  equation: 'R * P / P0',
  resultUnit: '%',
  variables: [
    { name: 'R', kind: 'input', unit: '%', description: 'Reported assay', value: null, uncertaintyType: 'relative', uncertaintyValue: 0.15 },
    { name: 'P', kind: 'potency', unit: '%', description: 'Applied potency', value: null, uncertaintyType: null, uncertaintyValue: null },
    { name: 'P0', kind: 'original_potency', unit: '%', description: 'Original potency', value: null, uncertaintyType: null, uncertaintyValue: null },
  ],
  coverageFactor: 2,
  rounding: { mode: 'decimals', digits: 1, tie: 'half_up' },
  effectiveFrom: '2024-01-01',
  effectiveTo: '',
  sourceDocument: 'TEST-SOP-001',
});

const CDS_CSV = [
  'test_id,sample_id,test_date,method_id,standard_lot,reported_result,result_unit,R [%]',
  'T1,S1,2025-03-01,HPLC-ASSAY-01,RS-001,98.4,%,98.4',
  'T2,S2,2025-04-01,HPLC-ASSAY-01,RS-001,101.5,%,101.5',
  'T3,S3,2025-05-01,HPLC-ASSAY-01,RS-001,100.4,%,100.4',
  'T4,S4,2025-05-01,HPLC-ASSAY-01,RS-002,99.0,%,99.0',
  'T5,S5,2025-13-01,HPLC-ASSAY-01,RS-001,99.0,%,99.0',
].join('\n');

const LIMS_CSV = [
  'sample_id,batch_id,product,spec_version,spec_low,spec_high,spec_unit,batch_status',
  'S1,B1,Product A,SPEC-7,98.0,102.0,%,Released',
  'S2,B2,Product A,SPEC-7,98.0,102.0,%,Released',
  'S3,B3,Product A,SPEC-7,98.0,102.0,%,Released',
  'S4,B4,Product A,SPEC-7,98.0,102.0,%,Released',
].join('\n');

async function upload(a: AssessmentDoc, type: 'cds' | 'lims', text: string, name: string) {
  const validation = validateFile(type, parseCsvText(text), existingKeys(await listRecords(a.id), type));
  return importCsv(analyst, a, type, { name, size: text.length, text, blob: new Blob([text], { type: 'text/csv' }) }, validation);
}

const fresh = async (id: string): Promise<AssessmentDoc> => (await getAssessment(id))!;

beforeAll(async () => {
  analyst = await registerUser({ name: 'Ana Analyst', email: 'analyst@lab.test', password: 'Passw0rd!', confirmPassword: 'Passw0rd!', role: 'analyst' });
  reviewer = await registerUser({ name: 'Rob Reviewer', email: 'reviewer@lab.test', password: 'Passw0rd!', confirmPassword: 'Passw0rd!', role: 'reviewer' });
}, 60000);

describe('accounts', () => {
  it('prevents duplicate registrations and verifies password hashes', async () => {
    await expect(
      registerUser({ name: 'Dup', email: ' Analyst@Lab.test ', password: 'Passw0rd!', confirmPassword: 'Passw0rd!', role: 'reviewer' }),
    ).rejects.toThrow(/already exists/);
    await expect(loginUser('analyst@lab.test', 'wrong-password1')).rejects.toThrow(/Incorrect/);
    const user = await loginUser('ANALYST@lab.test', 'Passw0rd!');
    expect(user).toMatchObject({ id: analyst.id, role: 'analyst' });
    const stored = await repo.get<Record<string, unknown>>('users', analyst.id);
    expect(JSON.stringify(stored)).not.toContain('Passw0rd!');
  }, 30000);
});

describe('end-to-end workflow', () => {
  it('runs the full analyst / reviewer journey with persisted data', async () => {
    // Method registry: analyst registers, reviewer approves (never the author)
    await expect(createMethodVersion(reviewer, methodDraft(), '')).rejects.toThrow(/Analyst/);
    const method = await createMethodVersion(analyst, methodDraft(), 'Initial version');
    expect(method.status).toBe('pending_approval');
    await expect(approveMethodVersion(analyst, method)).rejects.toThrow(/Reviewer/);
    const rejected = await createMethodVersion(analyst, { ...methodDraft(), effectiveFrom: '2030-01-01' }, '');
    await rejectMethodVersion(reviewer, rejected, 'Not applicable');
    await approveMethodVersion(reviewer, method);
    expect((await listMethods()).map((m) => `${m.docId}:${m.status}`)).toEqual(['HPLC-ASSAY-01@v1:approved', 'HPLC-ASSAY-01@v2:rejected']);

    // Assessment creation (analyst only)
    const form = {
      ...emptyAssessmentForm(),
      title: 'RS-001 potency re-assignment',
      issueType: 'potency_reassignment' as const,
      issueDescription: 'Supplier re-assigned the potency of lot RS-001.',
      discoveredDate: '2026-01-05',
      standardName: 'Drug substance RS',
      lotId: 'RS-001',
      originalPotency: '100.0',
      potencyUnit: '%',
      validFrom: '2025-01-01',
      validTo: '2025-12-31',
      correctedPotency: '97.5',
      approvalStatus: 'pending' as const,
    };
    await expect(createAssessment(reviewer, form)).rejects.toThrow(/Analyst/);
    let a = await createAssessment(analyst, form);
    expect(a.id).toMatch(/^AMIE-\d{6}-[A-Z2-9]{4}$/);
    expect(a.status).toBe('draft');

    // Import: invalid rows are quarantined, never dropped
    const cds = await upload(a, 'cds', CDS_CSV, 'cds.csv');
    expect(cds.upload).toMatchObject({ rows: 5, accepted: 4, quarantined: 1 });
    expect(cds.upload.storagePath).toContain(`amie/assessments/${a.id}/uploads/`);
    await upload(await fresh(a.id), 'lims', LIMS_CSV, 'lims.csv');
    let records = await listRecords(a.id);
    expect(records.filter((r) => r.status === 'quarantined').map((r) => r.fields.test_id)).toEqual(['T5']);
    const dup = await upload(await fresh(a.id), 'cds', CDS_CSV, 'cds-again.csv');
    expect(dup.upload.accepted).toBe(0);

    // Correction pending approval -> Risk / Investigation Mode, no corrected numbers
    a = await fresh(a.id);
    let run = await runAssessment(analyst, a, records, await listMethods());
    expect(run.summary.mode).toBe('risk');
    expect(run.results.every((r) => r.calc === null)).toBe(true);
    expect(run.assessment.status).toBe('processing');

    // Approve correction details -> stale inputs -> Quantitative Mode
    a = await updateAssessmentDetails(analyst, await fresh(a.id), {
      ...form,
      approvalStatus: 'approved',
      approvalReference: 'CC-2026-014',
      expandedUncertainty: '0.3',
      coverageFactor: '2',
    });
    const staleHash = await computeInputHash(buildEngineInput(a, records, await listMethods()));
    expect(staleHash).not.toBe(a.lastRun?.inputHash);
    await expect(submitForReview(analyst, a, '', staleHash)).rejects.toThrow(/changed since the last run/);

    run = await runAssessment(analyst, a, records, await listMethods());
    expect(run.summary.mode).toBe('quantitative');
    const stored = await loadRun(run.summary.id);
    expect(stored.results).toHaveLength(4);
    const t1 = stored.results.find((r) => r.testId === 'T1')!;
    expect(t1.calc?.correctedText).toBe('95.9');
    expect(t1.reported).toBe(98.4);
    expect(stored.results.find((r) => r.testId === 'T4')?.trace.status).toBe('excluded');
    expect(stored.summary?.retestSet.map((s) => s.sampleId).sort()).toEqual(['S1', 'S3']);

    // Report required before submission
    a = await fresh(a.id);
    let hash = await computeInputHash(buildEngineInput(a, records, await listMethods()));
    await expect(submitForReview(analyst, a, '', hash)).rejects.toThrow(/evidence report/);
    const report = await generateReport(analyst, a);
    expect(report.blob.size).toBeGreaterThan(5000);
    expect(report.ref.contentChecksum).toMatch(/^[0-9a-f]{64}$/);
    a = await submitForReview(analyst, await fresh(a.id), 'Ready for review', hash);
    expect(a.status).toBe('awaiting_review');

    // Locked while awaiting review
    await expect(quarantineRecord(analyst, await fresh(a.id), records[0], 'test')).rejects.toThrow(/awaiting review/);

    // Reviewer comments and returns
    await expect(approveAssessment(analyst, await fresh(a.id), 'Passw0rd!', '')).rejects.toThrow(/Reviewer/);
    await addReviewComment(reviewer, await fresh(a.id), 'Please add the missing T5 date.', { recordId: t1.recordId, testId: 'T1' }, true);
    a = await returnForRework(reviewer, await fresh(a.id), 'Correct T5 and re-run.');
    expect(a.status).toBe('returned');

    // Analyst fixes the quarantined record, re-runs, regenerates the report and resubmits
    records = await listRecords(a.id);
    const t5 = records.find((r) => r.fields.test_id === 'T5' && r.fileName === 'cds.csv')!;
    const fixed = await updateRecord(analyst, a, t5, { fields: { ...t5.fields, test_date: '2025-06-01' }, variables: t5.variables }, records);
    expect(fixed.status).toBe('accepted');
    const accepted = records.find((r) => r.fields.test_id === 'T1' && r.status === 'accepted')!;
    await expect(
      updateRecord(analyst, a, accepted, { fields: { ...accepted.fields, reported_result: '99.9' }, variables: accepted.variables }, records),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      addManualRecord(analyst, a, 'lims', { fields: { sample_id: 'S1', batch_id: 'B9', product: 'P', spec_version: 'V', spec_low: '1', spec_high: '2', spec_unit: '%' }, variables: {} }, records),
    ).rejects.toThrow(/already exists/);
    await addManualRecord(
      analyst,
      a,
      'lims',
      { fields: { sample_id: 'S5', batch_id: 'B5', product: 'Product A', spec_version: 'SPEC-7', spec_low: '98.0', spec_high: '102.0', spec_unit: '%', batch_status: 'Released' }, variables: {} },
      records,
    );
    records = await listRecords(a.id);
    run = await runAssessment(analyst, await fresh(a.id), records, await listMethods());
    expect(run.summary.counts.included).toBe(4);
    await generateReport(analyst, await fresh(a.id));
    hash = await computeInputHash(buildEngineInput(await fresh(a.id), records, await listMethods()));
    a = await submitForReview(analyst, await fresh(a.id), 'Corrected T5', hash);
    expect(a.reviewCycle).toBe(2);

    // Electronic signature
    await expect(approveAssessment(reviewer, a, 'wrong-pass1', '')).rejects.toThrow(/Password incorrect/);
    a = await approveAssessment(reviewer, a, 'Passw0rd!', 'Agreed.');
    expect(a.status).toBe('signed_off');
    expect(a.signedOffByName).toBe('Rob Reviewer');
    await expect(updateAssessmentDetails(analyst, a, form)).rejects.toThrow(/signed off/);

    // History and audit trail persisted
    const history = await listReviewHistory(a.id);
    expect(history.map((h) => h.action)).toEqual(['submitted', 'comment', 'returned', 'submitted', 'approved']);
    const audit = await listAuditForAssessment(a.id);
    const actions = audit.map((e) => e.action);
    for (const expected of ['assessment.created', 'import.csv', 'run.executed', 'assessment.updated', 'report.generated', 'review.submitted', 'review.comment', 'review.returned', 'record.updated', 'record.manual_created', 'review.approved']) {
      expect(actions).toContain(expected);
    }
    expect(audit.every((e) => e.userId && e.timestamp && e.serverTime)).toBe(true);
  }, 60000);
});
