import { getRepo } from '../data';
import { canonicalStringify } from '../engine/canonical';
import { AppError, nowIso, sha256Hex, uuid } from '../lib/util';
import { logAudit } from './audit';
import { saveFile } from './files';
import { renderEvidencePdf } from './pdf';
import { assertRole } from './permissions';
import { displayKey, listRecords, rowOf } from './records';
import { listReviewHistory } from './review';
import { loadRun } from './runs';
import {
  COLLECTIONS,
  type AssessmentDoc,
  type RecordResultDoc,
  type ReportRef,
  type ReviewEntry,
  type RunSummaryDoc,
  type SessionUser,
  type UploadRef,
} from './types';

export interface QuarantineFinding {
  recordType: string;
  key: string;
  source: string;
  reason: string;
}

/** Everything printed in the evidence package; its canonical hash is the content checksum. */
export interface ReportModel {
  assessment: Pick<
    AssessmentDoc,
    'id' | 'title' | 'issueType' | 'issueDescription' | 'discoveredDate' | 'status' | 'createdByName' | 'createdAt' | 'reviewCycle' | 'signedOffAt' | 'signedOffByName' | 'signOffStatement' | 'submittedAt' | 'submittedByName' | 'enteredValues'
  >;
  run: RunSummaryDoc;
  results: RecordResultDoc[];
  uploads: UploadRef[];
  recordCounts: { cdsAccepted: number; cdsQuarantined: number; limsAccepted: number; limsQuarantined: number; manual: number };
  quarantine: QuarantineFinding[];
  review: ReviewEntry[];
}

export async function buildReportModel(a: AssessmentDoc): Promise<ReportModel> {
  if (!a.lastRun) throw new AppError('Run the assessment before generating the evidence report.');
  const [{ summary, results }, records, review] = await Promise.all([loadRun(a.lastRun.runId), listRecords(a.id), listReviewHistory(a.id)]);
  if (!summary) throw new AppError('The results of the last run could not be found.');
  const count = (type: string, status: string) => records.filter((r) => r.recordType === type && r.status === status).length;
  return {
    assessment: {
      id: a.id,
      title: a.title,
      issueType: a.issueType,
      issueDescription: a.issueDescription,
      discoveredDate: a.discoveredDate,
      status: a.status,
      createdByName: a.createdByName,
      createdAt: a.createdAt,
      reviewCycle: a.reviewCycle,
      signedOffAt: a.signedOffAt,
      signedOffByName: a.signedOffByName,
      signOffStatement: a.signOffStatement,
      submittedAt: a.submittedAt,
      submittedByName: a.submittedByName,
      enteredValues: a.enteredValues,
    },
    run: summary,
    results,
    uploads: a.uploads,
    recordCounts: {
      cdsAccepted: count('cds', 'accepted'),
      cdsQuarantined: count('cds', 'quarantined'),
      limsAccepted: count('lims', 'accepted'),
      limsQuarantined: count('lims', 'quarantined'),
      manual: records.filter((r) => r.source === 'manual').length,
    },
    quarantine: records
      .filter((r) => r.status === 'quarantined')
      .map((r) => ({
        recordType: r.recordType.toUpperCase(),
        key: displayKey(r.recordType, rowOf(r)) || '(no key)',
        source: r.source === 'csv' ? `${r.fileName ?? 'CSV'} row ${r.rowNumber ?? '-'}` : 'Manual entry',
        reason: [r.quarantineReason ? `Quarantined by analyst: ${r.quarantineReason}` : '', ...r.errors.map((e) => e.message)].filter(Boolean).join('; '),
      })),
    review,
  };
}

export async function generateReport(user: SessionUser, a: AssessmentDoc): Promise<{ ref: ReportRef; blob: Blob; assessment: AssessmentDoc }> {
  assertRole(user, 'analyst');
  if (a.createdBy !== user.id) throw new AppError('Only the analyst who prepared this assessment can generate its evidence report.');
  const model = await buildReportModel(a);
  const contentChecksum = await sha256Hex(canonicalStringify(model));
  const generatedAt = nowIso();
  const reportId = `rpt_${uuid().slice(0, 12)}`;
  const fileName = `${a.id}_evidence_${generatedAt.slice(0, 10)}_${reportId.slice(4, 10)}.pdf`;
  const bytes = renderEvidencePdf(model, { contentChecksum, generatedAt, generatedBy: user.name });
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });

  // The PDF is kept in Firestore (no Firebase Storage).
  let fileId: string | null = null;
  let storageError: string | null = null;
  try {
    fileId = (await saveFile(user, { assessmentId: a.id, kind: 'pdf', fileName, contentType: 'application/pdf', content: bytes })).id;
  } catch (e) {
    storageError = e instanceof Error ? e.message : String(e);
  }
  const ref: ReportRef = {
    reportId,
    runId: model.run.id,
    fileName,
    fileId,
    storageError,
    contentChecksum,
    status: a.status,
    generatedAt,
    generatedBy: user.id,
    generatedByName: user.name,
  };
  await getRepo().appendToArray(COLLECTIONS.assessments, a.id, 'reports', ref);
  await logAudit(user, 'report.generated', `Generated evidence report ${fileName}${storageError ? ' (PDF copy not saved)' : ''}`, {
    assessmentId: a.id,
    entityType: 'report',
    entityId: reportId,
    details: { runId: model.run.id, contentChecksum, fileId, storageError },
  });
  return { ref, blob, assessment: { ...a, reports: [...a.reports, ref] } };
}
