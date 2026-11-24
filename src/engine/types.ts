/**
 * Shared types for the AMIE deterministic assessment engine.
 * The engine is pure: it never reads from Firebase or the UI, so every
 * output can be reproduced from the saved inputs.
 */

/** ISO 8601 calendar date, YYYY-MM-DD. */
export type IsoDate = string;

export type IssueType = 'potency_reassignment' | 'storage_excursion' | 'other';

export const ISSUE_TYPE_LABELS: Record<IssueType, string> = {
  potency_reassignment: 'Reference-standard potency re-assignment',
  storage_excursion: 'Storage excursion / suspected degradation',
  other: 'Other reference-standard issue',
};

export type CorrectionApproval = 'approved' | 'pending' | 'not_available';

export const CORRECTION_APPROVAL_LABELS: Record<CorrectionApproval, string> = {
  approved: 'Approved',
  pending: 'Pending approval',
  not_available: 'Not available',
};

export interface StandardInfo {
  name: string;
  lotId: string;
  originalPotency: number | null;
  potencyUnit: string;
  validFrom: IsoDate;
  validTo: IsoDate;
}

export interface CorrectionInfo {
  correctedPotency: number | null;
  approvalStatus: CorrectionApproval;
  approvalReference: string;
  approvedBy: string;
  approvalDate: IsoDate | '';
  /** Expanded uncertainty of the corrected potency, as stated on the certificate. */
  expandedUncertainty: number | null;
  /** Coverage factor used on the certificate (u = U / k). */
  coverageFactor: number | null;
  uncertaintySource: string;
}

export interface AssessmentParams {
  id: string;
  issueType: IssueType;
  standard: StandardInfo;
  correction: CorrectionInfo;
  affectedFrom: IsoDate | '';
  affectedTo: IsoDate | '';
}

export interface VariableValue {
  value: number;
  unit: string;
}

export interface CdsRecord {
  id: string;
  testId: string;
  sampleId: string;
  testDate: IsoDate;
  testTimestamp: string;
  methodId: string;
  standardLot: string;
  reportedResult: number;
  resultUnit: string;
  variables: Record<string, VariableValue>;
}

export interface LimsRecord {
  id: string;
  sampleId: string;
  batchId: string;
  product: string;
  specVersion: string;
  specLow: number | null;
  specHigh: number | null;
  specUnit: string;
  batchStatus: string;
  variables: Record<string, VariableValue>;
}

export type VariableKind = 'input' | 'constant' | 'potency' | 'original_potency';

export const VARIABLE_KIND_LABELS: Record<VariableKind, string> = {
  input: 'Measured input (from CDS/LIMS record)',
  constant: 'Approved constant',
  potency: 'Reference-standard potency (applied)',
  original_potency: 'Originally assigned potency (exact)',
};

export type UncertaintyType = 'absolute' | 'relative';

export interface MethodVariable {
  name: string;
  kind: VariableKind;
  unit: string;
  description: string;
  /** Constants only. */
  value: number | null;
  /** Inputs and constants: standard uncertainty, absolute (variable unit) or relative (% of value). */
  uncertaintyType: UncertaintyType | null;
  uncertaintyValue: number | null;
}

export type TieRule = 'half_up' | 'half_even';

export interface RoundingRule {
  mode: 'decimals' | 'significant';
  digits: number;
  tie: TieRule;
}

export type MethodStatus = 'pending_approval' | 'approved' | 'rejected';

export interface MethodVersion {
  docId: string;
  methodId: string;
  methodName: string;
  version: number;
  status: MethodStatus;
  equation: string;
  resultUnit: string;
  variables: MethodVariable[];
  coverageFactor: number | null;
  rounding: RoundingRule;
  effectiveFrom: IsoDate;
  effectiveTo: IsoDate | '';
  sourceDocument: string;
}

export interface EngineInput {
  assessment: AssessmentParams;
  cds: CdsRecord[];
  lims: LimsRecord[];
  /** Sample IDs that appear only in quarantined LIMS rows (used to explain ambiguous relationships). */
  quarantinedLimsSampleIds: string[];
  methods: MethodVersion[];
}

// ---------------------------------------------------------------- outputs

export interface Reason {
  code: string;
  message: string;
}

export type TraceStatus = 'included' | 'excluded' | 'flagged';

export interface TraceEntry {
  recordId: string;
  testId: string;
  sampleId: string;
  testDate: IsoDate;
  standardLot: string;
  batchId: string | null;
  product: string | null;
  status: TraceStatus;
  reasons: Reason[];
  methodVersionDocId: string | null;
}

export type GateCheckId =
  | 'issue_scope'
  | 'exposed_population'
  | 'correction_value'
  | 'method_version'
  | 'calculation_inputs'
  | 'units'
  | 'specification'
  | 'uncertainty';

export interface GateDetail {
  recordId?: string;
  testId?: string;
  message: string;
}

export interface GateCheck {
  id: GateCheckId;
  label: string;
  status: 'pass' | 'fail';
  summary: string;
  details: GateDetail[];
}

export type Mode = 'quantitative' | 'risk';

export const MODE_LABELS: Record<Mode, string> = {
  quantitative: 'Quantitative Reconstruction Mode',
  risk: 'Risk / Investigation Mode',
};

export interface GateResult {
  mode: Mode;
  checks: GateCheck[];
  reasons: string[];
}

export interface ResolvedInput {
  name: string;
  kind: VariableKind;
  source: 'cds' | 'lims' | 'method' | 'assessment';
  rawValue: number;
  rawUnit: string;
  value: number;
  unit: string;
  factor: number;
}

export interface UncertaintyComponent {
  name: string;
  kind: VariableKind;
  value: number;
  unit: string;
  standardUncertainty: number;
  sensitivity: number;
  /** |c · u| in result units. */
  contribution: number;
  /** Share of the combined variance, %. */
  percent: number;
  /** True when the component is common to every result (potency lot, method constants). */
  shared: boolean;
}

export interface UncertaintyResult {
  combined: number;
  coverageFactor: number;
  expanded: number;
  lower: number;
  upper: number;
  lowerText: string;
  upperText: string;
  shared: number;
  independent: number;
  sharedPercent: number;
  components: UncertaintyComponent[];
}

export type Classification = 'within' | 'crosses' | 'outside';

export interface SpecInfo {
  low: number | null;
  high: number | null;
  version: string;
  unit: string;
}

export interface CalcDetail {
  equation: string;
  inputs: ResolvedInput[];
  originalPotency: number;
  correctedPotency: number;
  recalculatedOriginal: number;
  recalculatedOriginalText: string;
  reportedText: string;
  provenanceMatch: boolean;
  corrected: number | null;
  correctedText: string | null;
  uncertainty: UncertaintyResult | null;
}

export interface PriorityInfo {
  rank: number;
  tier: 1 | 2 | 3 | 4;
  tierLabel: string;
  margin: number | null;
  normalizedMargin: number | null;
  reasons: string[];
}

export interface RetestInfo {
  rule: 'R1' | 'R2';
  reason: string;
  coveredBySample: string | null;
}

export interface RiskInfo {
  rank: number;
  margin: number | null;
  gaps: string[];
  reasonText: string;
}

export interface RecordResult {
  recordId: string;
  testId: string;
  sampleId: string;
  testDate: IsoDate;
  standardLot: string;
  batchId: string | null;
  product: string | null;
  batchStatus: string | null;
  trace: { status: TraceStatus; reasons: Reason[] };
  methodVersionDocId: string | null;
  methodLabel: string | null;
  reported: number;
  resultUnit: string;
  spec: SpecInfo | null;
  calc: CalcDetail | null;
  classification: Classification | null;
  side: 'lower' | 'upper' | null;
  classificationReason: string | null;
  originalConforms: boolean | null;
  conclusionMayChange: boolean;
  exceptions: Reason[];
  priority: PriorityInfo | null;
  retest: RetestInfo | null;
  risk: RiskInfo | null;
}

export interface CorrelationSummary {
  resultCount: number;
  pairCount: number;
  minR: number | null;
  maxR: number | null;
  sharedComponents: string[];
  statement: string;
}

export interface RetestEntry {
  recordId: string;
  testId: string;
  sampleId: string;
  batchId: string | null;
  rule: 'R1' | 'R2';
  reason: string;
}

export interface RiskSummary {
  evidenceAvailable: string[];
  evidenceMissing: string[];
  statement: string;
}

export interface RunCounts {
  records: number;
  included: number;
  excluded: number;
  flagged: number;
  reconstructed: number;
  exceptions: number;
  within: number;
  crosses: number;
  outside: number;
  conclusionMayChange: number;
  retest: number;
}

export interface RunOutput {
  rulesetVersion: string;
  mode: Mode;
  gate: GateResult;
  records: RecordResult[];
  correlation: CorrelationSummary | null;
  retestSet: RetestEntry[];
  retestSummary: string;
  risk: RiskSummary | null;
  counts: RunCounts;
  methodsUsed: string[];
}
