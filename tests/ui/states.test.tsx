// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { setRepo } from '../../src/data';
import type { LocalRepo } from '../../src/data/localRepo';
import type { Repo } from '../../src/data/repo';
import { createAssessment } from '../../src/services/assessments';
import { createMethodVersion, listMethods } from '../../src/services/methodRegistry';
import { listRecords, rowOf, updateRecord } from '../../src/services/records';
import { generateReport } from '../../src/services/reports';
import { submitForReview } from '../../src/services/review';
import { buildEngineInput, computeInputHash } from '../../src/services/runs';
import { currentPath, renderApp, screen, toast, within } from '../helpers/render';
import { LIMS_CSV, approvedMethod, assessmentForm, fresh, freshRepo, makeUser, methodDraft, scenario } from '../helpers/scenario';

/** A copy of the repository with some operations replaced (to simulate Firebase failures). */
function withOverrides(repo: LocalRepo, overrides: Partial<Repo>): Repo {
  return Object.assign(Object.create(Object.getPrototypeOf(repo)), repo, overrides);
}

describe('empty states before the first run', () => {
  it('offers to run the assessment from the gate, results and priority tabs', async () => {
    const { analyst, assessment } = await scenario({ run: false });
    const { user } = renderApp(`/assessments/${assessment.id}?tab=gate`, analyst);
    expect(await screen.findByText('The assessment has not been run yet')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Results & uncertainty' }));
    expect(screen.getByText('No results yet')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Priority & retest' }));
    expect(screen.getByText('No prioritisation yet')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Evidence report' }));
    expect(screen.getByText('Run the assessment before generating the evidence report.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate evidence report' })).toBeDisabled();
    expect(screen.getByText('No reports generated yet')).toBeInTheDocument();
  });

  it('links workflow steps to their tabs', async () => {
    const { analyst, assessment } = await scenario({ run: false });
    const { user } = renderApp(`/assessments/${assessment.id}`, analyst);
    await user.click(await screen.findByRole('link', { name: 'Laboratory data imported' }));
    expect(currentPath()).toBe(`/assessments/${assessment.id}?tab=data`);
  });
});

describe('Firebase Storage failures', () => {
  it('keeps imported records and shows that the CSV file was not stored', async () => {
    const repo = freshRepo();
    const analyst = await makeUser('analyst');
    const reviewer = await makeUser('reviewer');
    await approvedMethod(analyst, reviewer);
    const a = await createAssessment(analyst, assessmentForm());
    setRepo(withOverrides(repo, { putFile: () => Promise.reject(new Error('Storage bucket unavailable')) }));
    const { user } = renderApp(`/assessments/${a.id}?tab=data`, analyst);
    await user.upload(await screen.findByLabelText('LIMS CSV file'), new File([LIMS_CSV], 'lims.csv', { type: 'text/csv' }));
    await user.click(await screen.findByRole('button', { name: 'Import 6 row(s)' }));
    await toast(/could not be stored in Firebase Storage: Storage bucket unavailable/);
    expect(await screen.findByText('Not stored: Storage bucket unavailable')).toBeInTheDocument();
  });

  it('still provides the PDF when the report cannot be stored', async () => {
    const { repo, analyst, assessment } = await scenario();
    setRepo(withOverrides(repo, { putFile: () => Promise.reject(new Error('Storage bucket unavailable')) }));
    const { user } = renderApp(`/assessments/${assessment.id}?tab=report`, analyst);
    await user.click(await screen.findByRole('button', { name: 'Generate evidence report' }));
    await toast(/could not be stored in Firebase Storage: Storage bucket unavailable\. Download it from this page\./);
    expect(await screen.findByText('Report ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Download AMIE-/ })).toBeInTheDocument();
    expect(screen.getByText('Not stored: Storage bucket unavailable')).toBeInTheDocument();
  });
});

describe('load failures', () => {
  it('reports when the method registry, audit trail or an assessment cannot be loaded', async () => {
    const { repo, analyst, assessment } = await scenario();
    const fail = () => Promise.reject(new Error('Firebase is unreachable while trying to read data.'));
    setRepo(
      withOverrides(repo, {
        all: (col: string) => (col === 'calculationMethods' ? fail() : repo.all(col)),
        recent: fail,
        whereEq: (col: string, filters) => (col === 'importedRecords' ? fail() : repo.whereEq(col, filters)),
      } as Partial<Repo>),
    );
    const first = renderApp('/methods', analyst);
    expect(await screen.findByText('The method registry could not be loaded')).toBeInTheDocument();
    first.unmount();
    const second = renderApp('/audit', analyst);
    expect(await screen.findByText('The audit trail could not be loaded')).toBeInTheDocument();
    second.unmount();
    renderApp(`/assessments/${assessment.id}`, analyst);
    expect(await screen.findByText('The assessment could not be loaded')).toBeInTheDocument();
  });

  it('reports when the assessment list cannot be loaded', async () => {
    const { repo, analyst } = await scenario({ run: false });
    setRepo(withOverrides(repo, { all: () => Promise.reject(new Error('offline')) }));
    renderApp('/', analyst);
    expect(await screen.findByText('Assessments could not be loaded')).toBeInTheDocument();
  });
});

describe('review-time and audit details', () => {
  it('warns the reviewer when registry inputs changed after submission', async () => {
    const { analyst, reviewer, assessment } = await scenario();
    await generateReport(analyst, assessment);
    const a = await fresh(assessment.id);
    await submitForReview(analyst, a, '', await computeInputHash(buildEngineInput(a, await listRecords(a.id), await listMethods())));
    await createMethodVersion(analyst, methodDraft({ effectiveFrom: '2025-04-01' }), 'Later version');
    renderApp(`/assessments/${assessment.id}`, reviewer);
    expect(await screen.findByText(/Registry or data inputs changed after submission/)).toBeInTheDocument();
  });

  it('shows field-level record corrections in the assessment audit trail', async () => {
    const { analyst, assessment } = await scenario({ run: false });
    const records = await listRecords(assessment.id);
    const t7 = records.find((r) => r.fields.test_id === 'T-007')!;
    await updateRecord(analyst, assessment, t7, { ...rowOf(t7), fields: { ...t7.fields, test_date: '2025-06-15', reported_result: '98.7' } }, records);
    const { user } = renderApp(`/assessments/${assessment.id}?tab=audit`, analyst);
    const entry = (await screen.findByText('Record corrected')).closest('tr') as HTMLElement;
    expect(within(entry).getByText('test_date')).toBeInTheDocument();
    expect(within(entry).getByText(/"15\/06\/2025" to "2025-06-15"/)).toBeInTheDocument();
    void user;
  });
});
