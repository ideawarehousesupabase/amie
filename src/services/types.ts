import type { FieldIssue, RecordType, VariableRaw } from '../engine/importValidation';
import type {
  AssessmentParams,
  CorrectionInfo,
  CorrelationSummary,
  GateResult,
  IssueType,
  Mode,
  MethodVersion,
  RecordResult,
  RetestEntry,
  RiskSummary,
  RunCounts,
} from '../engine/types';

export type Role = 'analyst' | 'reviewer';

export const ROLE_LABELS: Record<Role, string> = {
  analyst: 'Analyst',
  reviewer: 'Reviewer / Approver',
};

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface UserDoc extends SessionUser {
  app: 'amie';
  passwordHash: string;
  passwordSalt: string;
  passwordIterations: number;
  passwordAlgorithm: 'PBKDF2-SHA256';
  createdAt: string;
}

export type AssessmentStatus = 'draft' | 'processing' | 'awaiting_review' | 'returned' | 'signed_off';

export const STATUS_LABELS: Record<AssessmentStatus, string> = {
  draft: 'Draft',
  processing: 'Processing',
  awaiting_review: 'Awaiting Review',
  returned: 'Returned for Rework',
  signed_off: 'Signed Off',
};

export const EDITABLE_STATUSES: AssessmentStatus[] = ['draft', 'processing', 'returned'];

export interface UploadRef {
  uploadId: string;
  recordType: RecordType;
  fileName: string;
  size: number;
  sha256: string;
  /** Id of the file copy kept in Firestore (storedFiles); null if it could not be saved. */
  fileId: string | null;
  storageError: string | null;
  rows: number;
  accepted: number;
  quarantined: number;
  /** Column notes from validation (ignored columns, columns without units). */
  warnings: string[];
  uploadedAt: string;
  uploadedBy: string;
  uploadedByName: string;
}

export interface ReportRef {
  reportId: string;
  runId: string;
  fileName: string;
  /** Id of the file copy kept in Firestore (storedFiles); null if it could not be saved. */
  fileId: string | null;
  storageError: string | null;
  contentChecksum: string;
  status: AssessmentStatus;
  generatedAt: string;
  generatedBy: string;
  generatedByName: string;
}

export interface LastRunRef {
  runId: string;
  runAt: string;
  runBy: string;
  runByName: string;
  inputHash: string;
  mode: Mode;
  rulesetVersion: string;
  counts: RunCounts;
}

/** Numeric values exactly as entered (precision such as "100.0" is preserved for display). */
export interface EnteredValues {
  originalPotency: string;
  correctedPotency: string;
  expandedUncertainty: string;
  coverageFactor: string;
}

export interface AssessmentDoc {
  id: string;
  title: string;
  issueType: IssueType;
  issueDescription: string;
  discoveredDate: string;
  standard: AssessmentParams['standard'];
  affectedFrom: string;
  affectedTo: string;
  correction: CorrectionInfo;
  enteredValues?: EnteredValues;
  status: AssessmentStatus;
  mode: Mode | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  updatedByName: string;
  lastRun: LastRunRef | null;
  uploads: UploadRef[];
  reports: ReportRef[];
  reviewCycle: number;
  submittedAt: string | null;
  submittedBy: string | null;
  submittedByName: string | null;
  signedOffAt: string | null;
  signedOffBy: string | null;
  signedOffByName: string | null;
  signOffStatement: string | null;
}

export interface OriginalCell {
  column: string;
  value: string;
}

export interface ImportedRecordDoc {
  id: string;
  assessmentId: string;
  recordType: RecordType;
  source: 'csv' | 'manual';
  uploadId: string | null;
  fileName: string | null;
  rowNumber: number | null;
  status: 'accepted' | 'quarantined';
  quarantineKind: 'validation' | 'manual' | null;
  quarantineReason: string;
  errors: FieldIssue[];
  fields: Record<string, string>;
  variables: Record<string, VariableRaw>;
  /** The row exactly as imported; never modified. */
  originalRow: OriginalCell[];
  editCount: number;
  createdAt: string;
  createdBy: string;
  createdByName: string;
  updatedAt: string;
  updatedBy: string;
  updatedByName: string;
}

export interface MethodDoc extends MethodVersion {
  notes: string;
  createdAt: string;
  createdBy: string;
  createdByName: string;
  approvedAt: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectedByName: string | null;
  rejectionReason: string | null;
}

export interface RunSummaryDoc {
  id: string;
  kind: 'run_summary';
  assessmentId: string;
  runAt: string;
  runBy: string;
  runByName: string;
  rulesetVersion: string;
  inputHash: string;
  mode: Mode;
  gate: GateResult;
  counts: RunCounts;
  correlation: CorrelationSummary | null;
  retestSet: RetestEntry[];
  retestSummary: string;
  risk: RiskSummary | null;
  methodsUsed: string[];
  methodSnapshots: MethodVersion[];
  assessmentSnapshot: AssessmentParams;
}

export interface RecordResultDoc extends RecordResult {
  id: string;
  kind: 'record_result';
  runId: string;
  assessmentId: string;
}

export type ReviewAction = 'submitted' | 'comment' | 'returned' | 'approved';

export const REVIEW_ACTION_LABELS: Record<ReviewAction, string> = {
  submitted: 'Submitted for review',
  comment: 'Comment',
  returned: 'Returned for rework',
  approved: 'Approved and signed off',
};

export interface ReviewEntry {
  id: string;
  assessmentId: string;
  action: ReviewAction;
  comment: string;
  recordId: string | null;
  testId: string | null;
  correctionRequested: boolean;
  runId: string | null;
  cycle: number;
  userId: string;
  userName: string;
  userRole: Role;
  timestamp: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  serverTime?: string;
  userId: string | null;
  userName: string;
  userRole: Role | null;
  action: string;
  summary: string;
  assessmentId: string | null;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
}

export const COLLECTIONS = {
  users: 'users',
  assessments: 'assessments',
  importedRecords: 'importedRecords',
  calculationMethods: 'calculationMethods',
  calculationResults: 'calculationResults',
  reviewHistory: 'reviewHistory',
  auditLogs: 'auditLogs',
  /** Uploaded CSV files and generated PDF reports, stored in Firestore (no Firebase Storage). */
  storedFiles: 'storedFiles',
  storedFileChunks: 'storedFileChunks',
} as const;
