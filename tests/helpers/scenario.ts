import { setRepo } from '../../src/data';
import { LocalRepo } from '../../src/data/localRepo';
import { validateFile, type RecordType } from '../../src/engine/importValidation';
import type { MethodDraft } from '../../src/engine/methods';
import { createAssessment, emptyAssessmentForm, getAssessment, type AssessmentForm } from '../../src/services/assessments';
import { registerUser } from '../../src/services/auth';
import { approveMethodVersion, createMethodVersion, listMethods } from '../../src/services/methodRegistry';
import { existingKeys, importCsv, listRecords, parseCsvText } from '../../src/services/records';
import { runAssessment } from '../../src/services/runs';
import type { AssessmentDoc, SessionUser } from '../../src/services/types';

/** Test-only scenario data (lives in tests/, never in the application). */

export const PASSWORD = 'Passw0rd-test';

export const CDS_CSV = [
  'test_id,sample_id,test_date,method_id,standard_lot,reported_result,result_unit,A_spl [mAU*s],A_std [mAU*s],W_std [mg],W_spl [mg],analyst',
  'T-001,S-001,2025-02-10,HPLC-ASSAY-01,WS-2291,98.4,%,984,1000,25.00,25.00,JD',
  'T-002,S-002,2025-03-12,HPLC-ASSAY-01,WS-2291,101.5,%,1015,1000,25.00,25.00,JD',
  'T-003,S-003,2025-04-15T09:30,HPLC-ASSAY-01,WS-2291,100.4,%,1004,1000,25.00,25.00,AK',
  'T-004,S-004,2025-05-20,HPLC-ASSAY-01,WS-1100,99.9,%,999,1000,25.00,25.00,AK',
  'T-005,S-005,2026-01-15,HPLC-ASSAY-01,WS-2291,99.0,%,990,1000,25.00,25.00,JD',
  'T-006,S-006,2025-06-01,HPLC-ASSAY-01,WS-2291,99.2,%,995,1000,25.00,25.00,JD',
  'T-007,S-007,15/06/2025,HPLC-ASSAY-01,WS-2291,"98,7",%,987,1000,25.00,25.00,AK',
].join('\r\n');

export const LIMS_CSV = [
  'sample_id,batch_id,product,spec_version,spec_low,spec_high,spec_unit,batch_status',
  'S-001,B-24001,Product A,SPEC-ASSAY-03,98.0,102.0,%,Released',
  'S-002,B-24002,Product A,SPEC-ASSAY-03,98.0,102.0,%,Released',
  'S-003,B-24003,Product A,SPEC-ASSAY-03,98.0,102.0,%,Released',
  'S-004,B-24004,Product A,SPEC-ASSAY-03,98.0,102.0,%,Released',
  'S-005,B-24005,Product A,SPEC-ASSAY-03,98.0,102.0,%,Quarantined',
  'S-006,B-24006,Product A,SPEC-ASSAY-03,98.0,102.0,%,Released',
].join('\r\n');

export function methodDraft(over: Partial<MethodDraft> = {}): MethodDraft {
  return {
    methodId: 'HPLC-ASSAY-01',
    methodName: 'Assay by HPLC (test data)',
    sourceDocument: 'TEST-STP-001 rev 1',
    effectiveFrom: '2024-01-01',
    effectiveTo: '',
    resultUnit: '%',
    equation: '(A_spl / A_std) * (W_std / W_spl) * P',
    coverageFactor: 2,
    rounding: { mode: 'decimals', digits: 1, tie: 'half_up' },
    variables: [
      { name: 'A_spl', kind: 'input', unit: 'mAU*s', description: '', value: null, uncertaintyType: 'relative', uncertaintyValue: 0.3 },
      { name: 'A_std', kind: 'input', unit: 'mAU*s', description: '', value: null, uncertaintyType: 'relative', uncertaintyValue: 0.3 },
      { name: 'P', kind: 'potency', unit: '%', description: '', value: null, uncertaintyType: null, uncertaintyValue: null },
      { name: 'W_spl', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0.02 },
      { name: 'W_std', kind: 'input', unit: 'mg', description: '', value: null, uncertaintyType: 'absolute', uncertaintyValue: 0.02 },
    ],
    ...over,
  };
}

export function assessmentForm(over: Partial<AssessmentForm> = {}): AssessmentForm {
  return {
    ...emptyAssessmentForm(),
    title: 'WS-2291 potency re-assignment (test)',
    issueType: 'potency_reassignment',
    issueDescription: 'Supplier re-assigned the potency of lot WS-2291 (test).',
    discoveredDate: '2026-01-05',
    standardName: 'Product A working standard',
    lotId: 'WS-2291',
    originalPotency: '100.0',
    potencyUnit: '%',
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    correctedPotency: '97.5',
    approvalStatus: 'approved',
    approvalReference: 'CC-2026-014',
    approvedBy: 'QA Manager',
    approvalDate: '2026-01-10',
    expandedUncertainty: '0.3',
    coverageFactor: '2',
    uncertaintySource: 'Certificate rev. 2',
    ...over,
  };
}

let counter = 0;

export function freshRepo(): LocalRepo {
  const repo = new LocalRepo();
  setRepo(repo);
  return repo;
}

export async function makeUser(role: 'analyst' | 'reviewer', name?: string): Promise<SessionUser> {
  counter++;
  return registerUser({
    name: name ?? `${role === 'analyst' ? 'Ana' : 'Rev'} ${counter}`,
    email: `${role}${counter}@lab.test`,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    role,
  });
}

export const fresh = async (id: string): Promise<AssessmentDoc> => (await getAssessment(id))!;

export async function importText(user: SessionUser, assessmentId: string, type: RecordType, text: string, name: string) {
  const a = await fresh(assessmentId);
  const validation = validateFile(type, parseCsvText(text), existingKeys(await listRecords(a.id), type));
  return importCsv(user, a, type, { name, size: text.length, text, blob: new Blob([text], { type: 'text/csv' }) }, validation);
}

export async function approvedMethod(analyst: SessionUser, reviewer: SessionUser, over: Partial<MethodDraft> = {}) {
  const m = await createMethodVersion(analyst, methodDraft(over), '');
  return approveMethodVersion(reviewer, m);
}

/** Users, an approved method, an assessment with CDS + LIMS imported, and (optionally) a run. */
export async function scenario(opts: { run?: boolean; form?: Partial<AssessmentForm> } = {}) {
  const repo = freshRepo();
  const analyst = await makeUser('analyst');
  const reviewer = await makeUser('reviewer');
  await approvedMethod(analyst, reviewer);
  const created = await createAssessment(analyst, assessmentForm(opts.form));
  await importText(analyst, created.id, 'cds', CDS_CSV, 'cds.csv');
  await importText(analyst, created.id, 'lims', LIMS_CSV, 'lims.csv');
  let assessment = await fresh(created.id);
  if (opts.run !== false) {
    await runAssessment(analyst, assessment, await listRecords(assessment.id), await listMethods());
    assessment = await fresh(created.id);
  }
  return { repo, analyst, reviewer, assessment };
}
