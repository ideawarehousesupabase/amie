import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../../lib/util';
import { getAssessment } from '../../services/assessments';
import { listAuditForAssessment } from '../../services/audit';
import { listMethods } from '../../services/methodRegistry';
import { canEditAssessment } from '../../services/permissions';
import { listRecords } from '../../services/records';
import { listReviewHistory } from '../../services/review';
import { buildEngineInput, computeInputHash, loadRun } from '../../services/runs';
import type {
  AssessmentDoc,
  AuditEntry,
  ImportedRecordDoc,
  MethodDoc,
  RecordResultDoc,
  ReviewEntry,
  RunSummaryDoc,
  SessionUser,
} from '../../services/types';

export interface WorkspaceData {
  assessment: AssessmentDoc;
  records: ImportedRecordDoc[];
  methods: MethodDoc[];
  summary: RunSummaryDoc | null;
  results: RecordResultDoc[];
  review: ReviewEntry[];
  audit: AuditEntry[];
}

export interface Workspace extends WorkspaceData {
  /** Fingerprint of the current inputs; compare with lastRun.inputHash. */
  currentHash: string | null;
  stale: boolean;
  canEdit: boolean;
  reload: () => Promise<void>;
}

export function useWorkspace(id: string, user: SessionUser) {
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [currentHash, setCurrentHash] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const assessment = await getAssessment(id);
      if (!assessment) {
        setNotFound(true);
        return;
      }
      const [records, methods, review, audit, run] = await Promise.all([
        listRecords(id),
        listMethods(),
        listReviewHistory(id),
        listAuditForAssessment(id),
        assessment.lastRun ? loadRun(assessment.lastRun.runId) : Promise.resolve({ summary: null, results: [] as RecordResultDoc[] }),
      ]);
      setData({ assessment, records, methods, review, audit, summary: run.summary, results: run.results });
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);

  useEffect(() => {
    setData(null);
    setNotFound(false);
    setError(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    computeInputHash(buildEngineInput(data.assessment, data.records, data.methods))
      .then((h) => !cancelled && setCurrentHash(h))
      .catch(() => !cancelled && setCurrentHash(null));
    return () => {
      cancelled = true;
    };
  }, [data]);

  const workspace: Workspace | null = data
    ? {
        ...data,
        currentHash,
        stale: !!data.assessment.lastRun && currentHash !== null && currentHash !== data.assessment.lastRun.inputHash,
        canEdit: canEditAssessment(user, data.assessment),
        reload: load,
      }
    : null;
  return { workspace, error, notFound };
}
