import { describe, expect, it } from 'vitest';
import { getRepo } from '../../src/data';
import { updateAssessmentDetails } from '../../src/services/assessments';
import { listAuditForAssessment } from '../../src/services/audit';
import { listMethods } from '../../src/services/methodRegistry';
import { listRecords } from '../../src/services/records';
import { generateReport } from '../../src/services/reports';
import {
  SIGN_OFF_STATEMENT,
  addReviewComment,
  approveAssessment,
  listReviewHistory,
  returnForRework,
  submissionBlockers,
  submitForReview,
} from '../../src/services/review';
import { buildEngineInput, computeInputHash } from '../../src/services/runs';
import type { AssessmentDoc } from '../../src/services/types';
import { PASSWORD, assessmentForm, fresh, scenario } from '../helpers/scenario';

async function hashOf(a: AssessmentDoc) {
  return computeInputHash(buildEngineInput(a, await listRecords(a.id), await listMethods()));
}

async function submitted() {
  const s = await scenario();
  await generateReport(s.analyst, s.assessment);
  const a = await fresh(s.assessment.id);
  const assessment = await submitForReview(s.analyst, a, 'Please review', await hashOf(a));
  return { ...s, assessment };
}

describe('submission', () => {
  it('lists what is missing before submission', async () => {
    const { assessment } = await scenario({ run: false });
    expect(submissionBlockers(assessment, null)).toEqual([
      'Run the assessment.',
      'Only assessments in Processing or Returned for Rework can be submitted.',
    ]);
    const s = await scenario();
    expect(submissionBlockers(s.assessment, 'different-hash')).toEqual([
      'Inputs have changed since the last run; run the assessment again.',
      'Generate the evidence report for the current run.',
    ]);
  });

  it('submits with a note, locks the assessment and starts a review cycle', async () => {
    const { analyst, assessment } = await submitted();
    expect(assessment).toMatchObject({ status: 'awaiting_review', reviewCycle: 1, submittedBy: analyst.id });
    const history = await listReviewHistory(assessment.id);
    expect(history).toMatchObject([{ action: 'submitted', comment: 'Please review', cycle: 1, userRole: 'analyst', runId: assessment.lastRun!.runId }]);
    await expect(updateAssessmentDetails(analyst, assessment, assessmentForm({ title: 'x' }))).rejects.toThrow(/locked/);
    await expect(submitForReview(analyst, assessment, '', 'h')).rejects.toThrow(/awaiting review/);
  });

  it('refuses to submit while blockers remain', async () => {
    const { analyst, assessment } = await scenario();
    await expect(submitForReview(analyst, assessment, '', await hashOf(assessment))).rejects.toThrow(/Generate the evidence report/);
  });
});

describe('quality review', () => {
  it('records comments and correction requests against records (reviewers only)', async () => {
    const { analyst, reviewer, assessment } = await submitted();
    await expect(addReviewComment(analyst, assessment, 'x', null, false)).rejects.toThrow(/Reviewer/);
    await expect(addReviewComment(reviewer, assessment, '  ', null, false)).rejects.toThrow(/Enter a comment/);
    const entry = await addReviewComment(reviewer, assessment, 'Check T-003', { recordId: 'rec-1', testId: 'T-003' }, true);
    expect(entry).toMatchObject({ action: 'comment', testId: 'T-003', correctionRequested: true, userRole: 'reviewer', cycle: 1 });
    expect((await listAuditForAssessment(assessment.id)).find((e) => e.action === 'review.comment')!.summary).toMatch(/Correction requested on T-003/);
  });

  it('returns for rework only with an explanation', async () => {
    const { reviewer, assessment } = await submitted();
    await expect(returnForRework(reviewer, assessment, '')).rejects.toThrow(/Explain what needs to be corrected/);
    const returned = await returnForRework(reviewer, assessment, 'Fix T-006');
    expect(returned.status).toBe('returned');
    expect((await fresh(assessment.id)).status).toBe('returned');
    const last = (await listReviewHistory(assessment.id)).at(-1)!;
    expect(last).toMatchObject({ action: 'returned', comment: 'Fix T-006', correctionRequested: true });
    await expect(returnForRework(reviewer, returned, 'again')).rejects.toThrow(/not awaiting review/);
  });

  it('signs off with an electronic signature (password re-entry)', async () => {
    const { reviewer, assessment } = await submitted();
    await expect(approveAssessment(reviewer, assessment, '', '')).rejects.toThrow(/Enter your password/);
    await expect(approveAssessment(reviewer, assessment, 'wrong-pass-1', '')).rejects.toThrow(/Password incorrect/);
    const signed = await approveAssessment(reviewer, assessment, PASSWORD, '');
    expect(signed).toMatchObject({ status: 'signed_off', signedOffBy: reviewer.id, signOffStatement: SIGN_OFF_STATEMENT });
    expect(SIGN_OFF_STATEMENT).toMatch(/not a batch disposition decision/);
    expect((await listReviewHistory(assessment.id)).at(-1)).toMatchObject({ action: 'approved', comment: 'Approved and signed off.' });
    expect((await listAuditForAssessment(assessment.id)).map((e) => e.action)).toContain('review.approved');
  });

  it('never lets a person approve an assessment they prepared or submitted', async () => {
    const { analyst, reviewer, assessment } = await submitted();
    await expect(approveAssessment(analyst, assessment, PASSWORD, '')).rejects.toThrow(/Reviewer/);
    await getRepo().update('assessments', assessment.id, { submittedBy: reviewer.id });
    await expect(approveAssessment(reviewer, await fresh(assessment.id), PASSWORD, '')).rejects.toThrow(/cannot review or approve an assessment you prepared/);
  });
});
