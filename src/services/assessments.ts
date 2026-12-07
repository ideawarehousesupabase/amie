import { getRepo } from '../data';
import { isIsoDate, localIsoToday } from '../engine/dates';
import { parseNumber } from '../engine/importValidation';
import type { AssessmentParams, CorrectionApproval, IssueType } from '../engine/types';
import { ISSUE_TYPE_LABELS } from '../engine/types';
import { fmt } from '../engine/util';
import { AppError, nowIso, randomCode } from '../lib/util';
import { diff, logAudit } from './audit';
import { assertCanEdit, assertRole } from './permissions';
import { COLLECTIONS, type AssessmentDoc, type EnteredValues, type SessionUser } from './types';

export interface AssessmentForm {
  title: string;
  issueType: IssueType | '';
  issueDescription: string;
  discoveredDate: string;
  standardName: string;
  lotId: string;
  originalPotency: string;
  potencyUnit: string;
  validFrom: string;
  validTo: string;
  affectedFrom: string;
  affectedTo: string;
  correctedPotency: string;
  approvalStatus: CorrectionApproval;
  approvalReference: string;
  approvedBy: string;
  approvalDate: string;
  expandedUncertainty: string;
  coverageFactor: string;
  uncertaintySource: string;
}

export type FormErrors<T> = Partial<Record<keyof T, string>>;

export const emptyAssessmentForm = (): AssessmentForm => ({
  title: '',
  issueType: '',
  issueDescription: '',
  discoveredDate: '',
  standardName: '',
  lotId: '',
  originalPotency: '',
  potencyUnit: '',
  validFrom: '',
  validTo: '',
  affectedFrom: '',
  affectedTo: '',
  correctedPotency: '',
  approvalStatus: 'not_available',
  approvalReference: '',
  approvedBy: '',
  approvalDate: '',
  expandedUncertainty: '',
  coverageFactor: '',
  uncertaintySource: '',
});

const numText = (n: number | null): string => (n === null ? '' : String(n));

const ENTERED_FIELDS: [keyof EnteredValues, string][] = [
  ['originalPotency', 'standard.originalPotency'],
  ['correctedPotency', 'correction.correctedPotency'],
  ['expandedUncertainty', 'correction.expandedUncertainty'],
  ['coverageFactor', 'correction.coverageFactor'],
];

/** The value as entered when it still matches the stored number, otherwise the number itself. */
export function displayValue(entered: string | undefined, value: number | null): string {
  if (entered !== undefined && entered.trim() && value !== null && parseNumber(entered) === value) return entered.trim();
  return value === null ? '' : fmt(value);
}

export function formFromAssessment(a: AssessmentDoc): AssessmentForm {
  const entered = a.enteredValues;
  return {
    title: a.title,
    issueType: a.issueType,
    issueDescription: a.issueDescription,
    discoveredDate: a.discoveredDate,
    standardName: a.standard.name,
    lotId: a.standard.lotId,
    originalPotency: entered?.originalPotency ?? numText(a.standard.originalPotency),
    potencyUnit: a.standard.potencyUnit,
    validFrom: a.standard.validFrom,
    validTo: a.standard.validTo,
    affectedFrom: a.affectedFrom,
    affectedTo: a.affectedTo,
    correctedPotency: entered?.correctedPotency ?? numText(a.correction.correctedPotency),
    approvalStatus: a.correction.approvalStatus,
    approvalReference: a.correction.approvalReference,
    approvedBy: a.correction.approvedBy,
    approvalDate: a.correction.approvalDate,
    expandedUncertainty: entered?.expandedUncertainty ?? numText(a.correction.expandedUncertainty),
    coverageFactor: entered?.coverageFactor ?? numText(a.correction.coverageFactor),
    uncertaintySource: a.correction.uncertaintySource,
  };
}

export function validateAssessmentForm(f: AssessmentForm, today: string = localIsoToday()): FormErrors<AssessmentForm> {
  const e: FormErrors<AssessmentForm> = {};
  const req = (key: keyof AssessmentForm, label: string): void => {
    if (!String(f[key]).trim()) e[key] = `${label} is required.`;
  };
  const date = (key: keyof AssessmentForm, label: string, required: boolean): void => {
    const v = String(f[key]).trim();
    if (!v) {
      if (required) e[key] = `${label} is required.`;
    } else if (!isIsoDate(v)) e[key] = `${label} must be a valid date.`;
  };
  const num = (key: keyof AssessmentForm, label: string, opts: { required?: boolean; min?: number; exclusiveMin?: boolean }): void => {
    const v = String(f[key]).trim();
    if (!v) {
      if (opts.required) e[key] = `${label} is required.`;
      return;
    }
    const n = parseNumber(v);
    if (n === null) e[key] = `${label} must be a number (use a decimal point).`;
    else if (opts.min !== undefined && (opts.exclusiveMin ? n <= opts.min : n < opts.min)) {
      e[key] = `${label} must be ${opts.exclusiveMin ? 'greater than' : 'at least'} ${opts.min}.`;
    }
  };

  req('title', 'Assessment title');
  if (f.title.trim().length > 120) e.title = 'Title must be 120 characters or fewer.';
  if (!f.issueType || !(f.issueType in ISSUE_TYPE_LABELS)) e.issueType = 'Select the issue type.';
  req('issueDescription', 'Issue description');
  date('discoveredDate', 'Date the issue was identified', true);
  if (!e.discoveredDate && f.discoveredDate.trim() > today) e.discoveredDate = 'Date the issue was identified cannot be in the future.';
  req('standardName', 'Reference-standard name');
  req('lotId', 'Reference-standard lot');
  num('originalPotency', 'Originally assigned potency', { required: true, min: 0, exclusiveMin: true });
  req('potencyUnit', 'Potency unit');
  date('validFrom', 'Validity start', true);
  date('validTo', 'Validity end', true);
  if (!e.validFrom && !e.validTo && f.validFrom > f.validTo) e.validTo = 'Validity end is before the validity start.';
  date('affectedFrom', 'Affected period start', false);
  date('affectedTo', 'Affected period end', false);
  if (f.affectedFrom && f.affectedTo && !e.affectedFrom && !e.affectedTo && f.affectedFrom > f.affectedTo) {
    e.affectedTo = 'Affected period end is before its start.';
  }
  num('correctedPotency', 'Corrected potency', { min: 0, exclusiveMin: true });
  date('approvalDate', 'Approval date', false);
  if (f.approvalStatus === 'approved') {
    if (!f.correctedPotency.trim()) e.correctedPotency = 'An approved correction needs the corrected potency value.';
    if (!f.approvalReference.trim()) e.approvalReference = 'Record the approval reference (e.g. certificate or change-control number).';
  }
  num('expandedUncertainty', 'Expanded uncertainty', { min: 0 });
  num('coverageFactor', 'Coverage factor', { min: 0, exclusiveMin: true });
  if (f.expandedUncertainty.trim() && !f.coverageFactor.trim()) e.coverageFactor = 'Enter the coverage factor stated with the uncertainty.';
  if (f.coverageFactor.trim() && !f.expandedUncertainty.trim()) e.expandedUncertainty = 'Enter the expanded uncertainty for this coverage factor.';
  return e;
}

const n = (s: string): number | null => (s.trim() ? parseNumber(s) : null);

function detailFields(
  f: AssessmentForm,
): Pick<AssessmentDoc, 'title' | 'issueType' | 'issueDescription' | 'discoveredDate' | 'standard' | 'affectedFrom' | 'affectedTo' | 'correction'> & {
  enteredValues: EnteredValues;
} {
  return {
    enteredValues: {
      originalPotency: f.originalPotency.trim(),
      correctedPotency: f.correctedPotency.trim(),
      expandedUncertainty: f.expandedUncertainty.trim(),
      coverageFactor: f.coverageFactor.trim(),
    },
    title: f.title.trim(),
    issueType: f.issueType as IssueType,
    issueDescription: f.issueDescription.trim(),
    discoveredDate: f.discoveredDate.trim(),
    standard: {
      name: f.standardName.trim(),
      lotId: f.lotId.trim(),
      originalPotency: n(f.originalPotency),
      potencyUnit: f.potencyUnit.trim(),
      validFrom: f.validFrom.trim(),
      validTo: f.validTo.trim(),
    },
    affectedFrom: f.affectedFrom.trim(),
    affectedTo: f.affectedTo.trim(),
    correction: {
      correctedPotency: n(f.correctedPotency),
      approvalStatus: f.approvalStatus,
      approvalReference: f.approvalReference.trim(),
      approvedBy: f.approvedBy.trim(),
      approvalDate: f.approvalDate.trim(),
      expandedUncertainty: n(f.expandedUncertainty),
      coverageFactor: n(f.coverageFactor),
      uncertaintySource: f.uncertaintySource.trim(),
    },
  };
}

function newAssessmentId(): string {
  const d = new Date();
  const ymd = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `AMIE-${ymd}-${randomCode(4)}`;
}

export async function createAssessment(user: SessionUser, form: AssessmentForm): Promise<AssessmentDoc> {
  assertRole(user, 'analyst');
  const errors = validateAssessmentForm(form);
  if (Object.keys(errors).length) throw new AppError(Object.values(errors)[0] as string);
  const now = nowIso();
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc: AssessmentDoc = {
      id: newAssessmentId(),
      ...detailFields(form),
      status: 'draft',
      mode: null,
      createdBy: user.id,
      createdByName: user.name,
      createdAt: now,
      updatedAt: now,
      updatedBy: user.id,
      updatedByName: user.name,
      lastRun: null,
      uploads: [],
      reports: [],
      reviewCycle: 0,
      submittedAt: null,
      submittedBy: null,
      submittedByName: null,
      signedOffAt: null,
      signedOffBy: null,
      signedOffByName: null,
      signOffStatement: null,
    };
    if (await getRepo().createIfAbsent(COLLECTIONS.assessments, doc.id, doc)) {
      await logAudit(user, 'assessment.created', `Created assessment ${doc.id}: ${doc.title}`, {
        assessmentId: doc.id,
        entityType: 'assessment',
        entityId: doc.id,
        details: { standardLot: doc.standard.lotId, issueType: doc.issueType },
      });
      return doc;
    }
  }
  throw new AppError('Could not allocate a unique assessment ID. Please try again.');
}

export async function updateAssessmentDetails(user: SessionUser, a: AssessmentDoc, form: AssessmentForm): Promise<AssessmentDoc> {
  assertCanEdit(user, a);
  const errors = validateAssessmentForm(form);
  if (Object.keys(errors).length) throw new AppError(Object.values(errors)[0] as string);
  const fields = detailFields(form);
  const flatten = (x: Pick<AssessmentDoc, 'title' | 'issueType' | 'issueDescription' | 'discoveredDate' | 'affectedFrom' | 'affectedTo' | 'standard' | 'correction'>) => ({
    title: x.title,
    issueType: x.issueType,
    issueDescription: x.issueDescription,
    discoveredDate: x.discoveredDate,
    affectedFrom: x.affectedFrom,
    affectedTo: x.affectedTo,
    ...Object.fromEntries(Object.entries(x.standard).map(([k, v]) => [`standard.${k}`, v])),
    ...Object.fromEntries(Object.entries(x.correction).map(([k, v]) => [`correction.${k}`, v])),
  });
  const valueChanges = diff(flatten(a), flatten(fields));
  // A change of how a number is written (e.g. 100 -> 100.0) is recorded only when the value itself is unchanged.
  const before = formFromAssessment(a);
  const formatChanges = Object.fromEntries(
    ENTERED_FIELDS.filter(([key, path]) => !(path in valueChanges) && before[key] !== fields.enteredValues[key]).map(([key]) => [
      `entered.${key}`,
      { before: before[key], after: fields.enteredValues[key] },
    ]),
  );
  const changes = { ...valueChanges, ...formatChanges };
  if (!Object.keys(changes).length) return a;
  const updated: AssessmentDoc = { ...a, ...fields, updatedAt: nowIso(), updatedBy: user.id, updatedByName: user.name };
  await getRepo().update(COLLECTIONS.assessments, a.id, {
    ...fields,
    updatedAt: updated.updatedAt,
    updatedBy: user.id,
    updatedByName: user.name,
  });
  await logAudit(user, 'assessment.updated', `Changed ${Object.keys(changes).join(', ')}`, {
    assessmentId: a.id,
    entityType: 'assessment',
    entityId: a.id,
    details: { changes },
  });
  return updated;
}

export async function getAssessment(id: string): Promise<AssessmentDoc | null> {
  return getRepo().get<AssessmentDoc>(COLLECTIONS.assessments, id);
}

export async function listAssessments(): Promise<AssessmentDoc[]> {
  const rows = await getRepo().all<AssessmentDoc>(COLLECTIONS.assessments);
  return rows.filter((r) => typeof r.id === 'string' && r.id.startsWith('AMIE-')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function toEngineParams(a: AssessmentDoc): AssessmentParams {
  return {
    id: a.id,
    issueType: a.issueType,
    standard: a.standard,
    correction: a.correction,
    affectedFrom: a.affectedFrom,
    affectedTo: a.affectedTo,
  };
}
