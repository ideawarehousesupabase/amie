// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { getRepo } from '../../src/data';
import { createAssessment } from '../../src/services/assessments';
import { listMethods } from '../../src/services/methodRegistry';
import { listRecords } from '../../src/services/records';
import { generateReport } from '../../src/services/reports';
import { submitForReview } from '../../src/services/review';
import { buildEngineInput, computeInputHash, runAssessment } from '../../src/services/runs';
import type { AssessmentDoc, SessionUser } from '../../src/services/types';
import { currentPath, renderApp, screen, toast, waitFor, within } from '../helpers/render';
import { CDS_CSV, LIMS_CSV, PASSWORD, approvedMethod, assessmentForm, fresh, freshRepo, importText, makeUser, scenario } from '../helpers/scenario';

const rowOf = (text: string) => screen.getByText(text).closest('tr') as HTMLElement;

async function submit(analyst: SessionUser, a: AssessmentDoc) {
  await generateReport(analyst, a);
  const latest = await fresh(a.id);
  const hash = await computeInputHash(buildEngineInput(latest, await listRecords(a.id), await listMethods()));
  return submitForReview(analyst, latest, 'Ready', hash);
}

describe('laboratory data tab', () => {
  it('imports CSV files with preview, quarantine and column notes, and corrects records', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const reviewer = await makeUser('reviewer');
    await approvedMethod(analyst, reviewer);
    const a = await createAssessment(analyst, assessmentForm());
    const { user } = renderApp(`/assessments/${a.id}?tab=data`, analyst);
    expect(await screen.findByText('No CDS test results yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run assessment' })).toBeDisabled();

    await user.upload(screen.getByLabelText('CDS CSV file'), new File([CDS_CSV], 'cds.csv', { type: 'text/csv' }));
    expect(await screen.findByText('Preview: cds.csv')).toBeInTheDocument();
    expect(screen.getByText(/6 row\(s\) will be accepted and 1 quarantined/)).toBeInTheDocument();
    expect(screen.getByText(/Column 'analyst' is not a recognised field/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import 7 row(s)' }));
    await toast('cds.csv: 6 record(s) accepted, 1 quarantined.');
    expect(rowOf('T-007')).toHaveTextContent('Quarantined');

    await user.upload(screen.getByLabelText('LIMS CSV file'), new File(['sample_id\nS-1'], 'bad.csv', { type: 'text/csv' }));
    expect(await screen.findByText('This file cannot be imported')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 0 row(s)' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.upload(screen.getByLabelText('LIMS CSV file'), new File([LIMS_CSV], 'lims.csv', { type: 'text/csv' }));
    await user.click(await screen.findByRole('button', { name: 'Import 6 row(s)' }));
    await toast('lims.csv: 6 record(s) accepted, 0 quarantined.');

    const uploads = screen.getByText('Uploaded files').closest('section') as HTMLElement;
    expect(within(uploads).getByText(/Column 'analyst' is not a recognised field/)).toBeInTheDocument();
    const downloads = within(uploads).getAllByRole('button', { name: 'Download' });
    expect(downloads).toHaveLength(2);
    const created = vi.spyOn(URL, 'createObjectURL');
    await user.click(downloads[1]);
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect(await (created.mock.calls[0][0] as Blob).text()).toBe(CDS_CSV);
    created.mockRestore();

    // Fix the quarantined row
    await user.click(screen.getByRole('button', { name: /^CDS/ }));
    await user.click(within(rowOf('T-007')).getByRole('button', { name: 'Fix' }));
    let dialog = screen.getByRole('dialog');
    await user.clear(within(dialog).getByLabelText(/Test date/));
    await user.type(within(dialog).getByLabelText(/Test date/), '2025-06-15');
    await user.clear(within(dialog).getByLabelText(/Reported result/));
    await user.type(within(dialog).getByLabelText(/Reported result/), '98.7');
    await user.click(within(dialog).getByRole('button', { name: 'Save and revalidate' }));
    await toast('Record T-007 saved and accepted.');
    expect(rowOf('T-007')).toHaveTextContent('Accepted');

    // Quarantine and release
    await user.click(within(rowOf('T-006')).getByRole('button', { name: 'Quarantine' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Quarantine record' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/), 'Instrument fault (test)');
    await user.click(within(dialog).getByRole('button', { name: 'Quarantine record' }));
    await toast('Record quarantined and excluded from the assessment.');
    expect(rowOf('T-006')).toHaveTextContent('Quarantined by analyst: Instrument fault (test)');
    await user.selectOptions(screen.getByLabelText('Filter records by status'), 'quarantined');
    expect(screen.queryByText('T-001')).toBeNull();
    await user.click(within(rowOf('T-006')).getByRole('button', { name: 'Revalidate' }));
    await toast('Record revalidated and accepted.');
    await user.selectOptions(screen.getByLabelText('Filter records by status'), 'all');

    // Original row as imported
    await user.click(within(rowOf('T-001')).getByRole('button', { name: 'Original' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Original row: cds.csv · row 2')).toBeInTheDocument();
    expect(within(dialog).getByText('JD')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    // Manual LIMS entry with validation
    await user.click(screen.getAllByRole('button', { name: 'Enter manually' })[1]);
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Validate and save record' }));
    expect(within(dialog).getByText('Sample ID is required')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Sample ID/), 'S-900');
    await user.type(within(dialog).getByLabelText(/Batch ID/), 'B-900');
    await user.type(within(dialog).getByLabelText(/^Product/), 'Product A');
    await user.type(within(dialog).getByLabelText(/Specification version/), 'SPEC-1');
    await user.type(within(dialog).getByLabelText(/Lower limit/), '98.0');
    await user.type(within(dialog).getByLabelText(/Specification unit/), '%');
    await user.click(within(dialog).getByRole('button', { name: 'Add input' }));
    await user.type(within(dialog).getByLabelText('Input name'), 'LC');
    await user.type(within(dialog).getByLabelText('Value of LC'), '500');
    await user.click(within(dialog).getByRole('button', { name: 'Validate and save record' }));
    expect(within(dialog).getByText(/LC: unit is missing/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Unit of LC'), 'mg');
    await user.click(within(dialog).getByRole('button', { name: 'Validate and save record' }));
    await toast('Record S-900 saved and accepted.');
    expect(screen.getByRole('button', { name: 'Run assessment' })).toBeEnabled();
  });

  it('suggests the method inputs when entering a CDS record manually', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const reviewer = await makeUser('reviewer');
    await approvedMethod(analyst, reviewer);
    const a = await createAssessment(analyst, assessmentForm());
    const { user } = renderApp(`/assessments/${a.id}?tab=data`, analyst);
    await user.click((await screen.findAllByRole('button', { name: 'Enter manually' }))[0]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/Reference-standard lot/)).toHaveValue('WS-2291');
    await user.type(within(dialog).getByLabelText(/Method ID/), 'HPLC-ASSAY-01');
    await user.type(within(dialog).getByLabelText(/Test date/), '2025-03-01');
    expect(within(dialog).getByText('HPLC-ASSAY-01 v1')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '+ A_spl [mAU*s]' }));
    expect(within(dialog).getByLabelText('Unit of A_spl')).toHaveValue('mAU*s');
  });

  it('lists calculation inputs in the same order on every row, whatever order the database returns them in', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const a = await createAssessment(analyst, assessmentForm());
    await importText(analyst, a.id, 'cds', CDS_CSV, 'cds.csv');
    // Firestore does not keep the key order of a map field; simulate a record that comes back shuffled.
    const t1 = (await listRecords(a.id)).find((r) => r.fields.test_id === 'T-001')!;
    const shuffled = Object.fromEntries(['W_spl', 'A_std', 'W_std', 'A_spl'].map((k) => [k, t1.variables[k]]));
    await getRepo().update('importedRecords', t1.id, { variables: shuffled });

    const { user } = renderApp(`/assessments/${a.id}?tab=data`, analyst);
    const expected = 'A_spl = 984 mAU*s, A_std = 1000 mAU*s, W_spl = 25.00 mg, W_std = 25.00 mg';
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(rowOf('T-002')).toHaveTextContent('A_spl = 1015 mAU*s, A_std = 1000 mAU*s, W_spl = 25.00 mg, W_std = 25.00 mg');

    await user.click(within(rowOf('T-001')).getByRole('button', { name: 'Edit' }));
    const names = within(screen.getByRole('dialog')).getAllByLabelText('Input name').map((i) => (i as HTMLInputElement).value);
    expect(names).toEqual(['A_spl', 'A_std', 'W_spl', 'W_std']);
  });
});

describe('run, gate, results and prioritisation tabs', () => {
  it('runs the assessment and shows the quantitative results', async () => {
    const { analyst, assessment } = await scenario({ run: false });
    const { user } = renderApp(`/assessments/${assessment.id}`, analyst);
    expect(await screen.findByText('Workflow')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Run assessment' })[0]);
    await toast('Assessment run complete: Quantitative Reconstruction Mode.');
    expect(currentPath()).toBe(`/assessments/${assessment.id}?tab=gate`);
    expect(await screen.findByText('All evidence required for quantitative reconstruction is available.')).toBeInTheDocument();
    expect(screen.getAllByText('✓')).toHaveLength(8);
    await user.selectOptions(screen.getByLabelText('Filter traced records'), 'excluded');
    expect(screen.getByText('T-004')).toBeInTheDocument();
    expect(screen.queryByText('T-001')).toBeNull();

    await user.click(screen.getByRole('tab', { name: 'Results & uncertainty' }));
    expect(await screen.findByText('Shared uncertainty and correlation')).toBeInTheDocument();
    expect(rowOf('T-001')).toHaveTextContent('95.9');
    expect(rowOf('T-001')).toHaveTextContent('Original conclusion may change');
    expect(rowOf('T-006')).toHaveTextContent('Not reproduced');
    await user.click(rowOf('T-001'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Calculation detail: T-001')).toBeInTheDocument();
    expect(within(dialog).getByText('Reproduced')).toBeInTheDocument();
    expect(within(dialog).getByText(/Uncertainty budget/)).toBeInTheDocument();
    expect(within(dialog).getByText('Shared by all results of the lot')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('tab', { name: 'Priority & retest' }));
    const retest = (await screen.findByText('Minimum discriminating retest set')).closest('section') as HTMLElement;
    expect(within(retest).getByText('S-001')).toBeInTheDocument();
    expect(within(retest).getByText('S-003')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by priority'), '2');
    const queue = screen.getByText('Reason-coded review queue').closest('section') as HTMLElement;
    expect(within(queue).getByText('T-003')).toBeInTheDocument();
    expect(within(queue).queryByText('T-001')).toBeNull();
  });

  it('shows Risk / Investigation Mode without corrected results', async () => {
    const { analyst, assessment } = await scenario({ form: { approvalStatus: 'pending' } });
    const { user } = renderApp(`/assessments/${assessment.id}?tab=gate`, analyst);
    expect(await screen.findByText(/The correction value is pending approval/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Results & uncertainty' }));
    expect(await screen.findByText('Risk / Investigation Mode: no corrected results are generated')).toBeInTheDocument();
    expect(screen.getByText('Evidence missing or insufficient')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Priority & retest' }));
    expect(await screen.findByText('Investigation ranking')).toBeInTheDocument();
    expect(rowOf('T-001')).toHaveTextContent('No corrected value is generated');
  });
});

describe('report, review and approval', () => {
  it('generates the report, then submits for review and locks data entry', async () => {
    const { analyst, assessment } = await scenario();
    const { user } = renderApp(`/assessments/${assessment.id}?tab=review`, analyst);
    expect(await screen.findByText('Generate the evidence report for the current run.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Go to evidence report' }));
    await user.click(await screen.findByRole('button', { name: 'Generate evidence report' }));
    expect(await screen.findByText('Report ready')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open PDF' })).toHaveAttribute('href', expect.stringMatching(/^blob:/));
    expect(screen.getByText('Current run')).toBeInTheDocument();
    const created = vi.spyOn(URL, 'createObjectURL');
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(created).toHaveBeenCalled());
    expect((created.mock.calls[0][0] as Blob).type).toBe('application/pdf');
    created.mockRestore();
    await user.click(screen.getByRole('tab', { name: /Review/ }));
    await user.type(await screen.findByLabelText(/Note to the reviewer/), 'Please review');
    await user.click(screen.getByRole('button', { name: 'Submit for review' }));
    await toast('Assessment submitted for review.');
    expect(await screen.findByText(/locked until a Reviewer \/ Approver/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Laboratory data/ }));
    expect((await screen.findAllByText('Data entry is closed for this assessment (awaiting review).')).length).toBe(2);
    expect(screen.queryByRole('button', { name: /Run assessment/ })).toBeNull();
  });

  it('lets a reviewer comment, return, and finally approve with an electronic signature', async () => {
    const { analyst, reviewer, assessment } = await scenario();
    await submit(analyst, assessment);
    const first = renderApp(`/assessments/${assessment.id}`, reviewer);
    await first.user.click(await screen.findByRole('button', { name: 'Review and sign off' }));
    await first.user.type(await screen.findByLabelText(/^Comment/), 'Check T-003 retest');
    await first.user.selectOptions(screen.getByLabelText(/Related record/), screen.getByRole('option', { name: 'T-003 (S-003)' }));
    await first.user.click(screen.getByLabelText('Correction requested'));
    await first.user.click(screen.getByRole('button', { name: 'Add comment' }));
    await toast('Comment added.');
    expect(screen.getByText('Correction requested', { selector: '.badge' })).toBeInTheDocument();
    await first.user.click(screen.getByRole('button', { name: 'Return for rework' }));
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Return to analyst' })).toBeDisabled();
    await first.user.type(within(dialog).getByLabelText(/What needs to be corrected/), 'Confirm the T-003 retest plan.');
    await first.user.click(within(dialog).getByRole('button', { name: 'Return to analyst' }));
    await toast('Assessment returned to the analyst.');
    expect(await screen.findByText('Returned for Rework', { selector: '.badge' })).toBeInTheDocument();
    first.unmount();

    // Analyst re-runs, regenerates the report and resubmits
    const records = await listRecords(assessment.id);
    await runAssessment(analyst, await fresh(assessment.id), records, await listMethods());
    await submit(analyst, await fresh(assessment.id));

    const { user } = renderApp(`/assessments/${assessment.id}?tab=review`, reviewer);
    await user.click(await screen.findByRole('button', { name: 'Approve and sign off' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/not a batch disposition decision/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Password for/), 'wrong-password-1');
    await user.click(within(dialog).getByRole('button', { name: 'Apply electronic signature' }));
    expect(await within(dialog).findByText('Password incorrect: the signature was not applied.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Password for/), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Apply electronic signature' }));
    await toast('Assessment approved and signed off.');
    expect(await screen.findByText('Signed off')).toBeInTheDocument();
    expect(screen.getByText('Signed Off', { selector: '.badge' })).toBeInTheDocument();
    expect(screen.getByText('Approved and signed off')).toBeInTheDocument();
  });
});

describe('overview, audit and access', () => {
  it('edits details, flags the run as out of date and records the change', async () => {
    const { analyst, assessment } = await scenario();
    const { user } = renderApp(`/assessments/${assessment.id}`, analyst);
    await user.click(await screen.findByRole('button', { name: 'Edit details' }));
    await user.clear(screen.getByLabelText(/Corrected potency/));
    await user.type(screen.getByLabelText(/Corrected potency/), '97.6');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await toast('Assessment details saved.');
    expect(await screen.findByText('Inputs have changed since the last run')).toBeInTheDocument();
    expect(screen.getByText('97.6 %')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Audit trail' }));
    expect(await screen.findByText('Assessment details changed')).toBeInTheDocument();
    expect(screen.getByText('correction.correctedPotency')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    await user.click((await screen.findAllByRole('button', { name: 'Re-run assessment' }))[0]);
    await toast('Assessment run complete: Quantitative Reconstruction Mode.');
    await waitFor(() => expect(screen.queryByText('Inputs have changed since the last run')).toBeNull());
  });

  it('shows assessments read-only to reviewers outside review and reports unknown IDs', async () => {
    const { reviewer, assessment } = await scenario();
    const { user, unmount } = renderApp(`/assessments/${assessment.id}?tab=data`, reviewer);
    expect((await screen.findAllByText('Data entry is closed for this assessment (read only).')).length).toBe(2);
    expect(screen.queryByRole('button', { name: /Run assessment/ })).toBeNull();
    await user.click(screen.getByRole('tab', { name: /Review/ }));
    expect(await screen.findByText('This assessment is processing and is not awaiting review.')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Evidence report' }));
    expect(await screen.findByText(/generated by the analyst who prepared the assessment/)).toBeInTheDocument();
    unmount();
    renderApp('/assessments/AMIE-000000-ZZZZ', reviewer);
    expect(await screen.findByText('Assessment not found')).toBeInTheDocument();
  });
});
