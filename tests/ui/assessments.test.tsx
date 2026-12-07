// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { localIsoToday } from '../../src/engine/dates';
import { createAssessment } from '../../src/services/assessments';
import { currentPath, renderApp, screen, toast, waitFor, within } from '../helpers/render';
import { assessmentForm, freshRepo, makeUser, scenario } from '../helpers/scenario';

describe('assessments list (dashboard)', () => {
  it('shows empty states for each role', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const first = renderApp('/', analyst);
    expect(await screen.findByText('No assessments yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create the first assessment' })).toBeInTheDocument();
    expect(await screen.findByText(/Account registered/)).toBeInTheDocument();
    first.unmount();
    const reviewer = await makeUser('reviewer');
    renderApp('/', reviewer);
    expect(await screen.findByText('Assessments appear here once analysts create them.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New assessment' })).toBeNull();
  });

  it('lists saved assessments, filters by status and searches', async () => {
    const { analyst, assessment } = await scenario();
    await createAssessment(analyst, assessmentForm({ title: 'Second case', lotId: 'LOT-77' }));
    const { user } = renderApp('/', analyst);
    expect(await screen.findByText('WS-2291 potency re-assignment (test)')).toBeInTheDocument();
    expect(screen.getByText('Second case')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Processing/ }));
    expect(currentPath()).toBe('/?status=processing');
    expect(screen.queryByText('Second case')).toBeNull();
    await user.click(screen.getByRole('button', { name: /All assessments/ }));
    await user.type(screen.getByPlaceholderText('Search ID, title, lot or analyst'), 'lot-77');
    expect(screen.queryByText('WS-2291 potency re-assignment (test)')).toBeNull();
    expect(screen.getByText('Second case')).toBeInTheDocument();
    await user.clear(screen.getByPlaceholderText('Search ID, title, lot or analyst'));
    await user.type(screen.getByPlaceholderText('Search ID, title, lot or analyst'), 'nothing-matches');
    expect(screen.getByText('No assessments match the current filter')).toBeInTheDocument();
    await user.clear(screen.getByPlaceholderText('Search ID, title, lot or analyst'));
    await user.click(within(screen.getByRole('table')).getByText(assessment.id));
    expect(await screen.findByRole('heading', { name: 'WS-2291 potency re-assignment (test)' })).toBeInTheDocument();
    expect(currentPath()).toBe(`/assessments/${assessment.id}`);
  });

  it('shows the review queue with a count for reviewers', async () => {
    const { reviewer, assessment } = await scenario();
    const { getRepo } = await import('../../src/data');
    await getRepo().update('assessments', assessment.id, { status: 'awaiting_review' });
    const { user } = renderApp('/', reviewer);
    const queue = await screen.findByRole('link', { name: /Review queue/ });
    await waitFor(() => expect(within(queue).getByText('1')).toBeInTheDocument());
    await user.click(queue);
    expect(await screen.findByRole('heading', { name: 'Review queue' })).toBeInTheDocument();
    expect(within(await screen.findByRole('table')).getByText(assessment.id)).toBeInTheDocument();
  });
});

describe('new assessment', () => {
  it('validates the form, then creates the assessment and opens its data tab', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const { user } = renderApp('/assessments/new', analyst);
    await user.click(await screen.findByRole('button', { name: 'Create assessment' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please correct the highlighted fields.');
    expect(screen.getByText('Assessment title is required.')).toBeInTheDocument();
    expect(screen.getByText('Select the issue type.')).toBeInTheDocument();
    // The date picker offers no future dates, and a typed future date is refused.
    const discovered = screen.getByLabelText(/Date the issue was identified/);
    expect(discovered).toHaveAttribute('max', localIsoToday());
    fireEvent.change(discovered, { target: { value: '2999-01-01' } });
    await user.click(screen.getByRole('button', { name: 'Create assessment' }));
    expect(screen.getByText('Date the issue was identified cannot be in the future.')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Assessment title/), 'UI-created assessment');
    await user.selectOptions(screen.getByLabelText(/Issue type/), 'potency_reassignment');
    fireEvent.change(screen.getByLabelText(/Date the issue was identified/), { target: { value: '2026-02-01' } });
    await user.type(screen.getByLabelText(/Issue details/), 'Created through the UI test.');
    await user.type(screen.getByLabelText(/Reference-standard name/), 'Standard X');
    await user.type(screen.getByLabelText(/Reference-standard lot/), 'LOT-UI');
    await user.type(screen.getByLabelText(/Originally assigned potency/), '99.8');
    await user.type(screen.getByLabelText(/Potency unit/), '%');
    fireEvent.change(screen.getByLabelText(/Standard validity start/), { target: { value: '2025-01-01' } });
    fireEvent.change(screen.getByLabelText(/Standard validity end/), { target: { value: '2025-12-31' } });
    await user.selectOptions(screen.getByLabelText(/Correction approval status/), 'approved');
    await user.click(screen.getByRole('button', { name: 'Create assessment' }));
    expect(screen.getByText('An approved correction needs the corrected potency value.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Correction approval status/), 'not_available');
    await user.click(screen.getByRole('button', { name: 'Create assessment' }));
    await toast(/Assessment AMIE-\d{6}-[A-Z2-9]{4} created\./);
    expect(currentPath()).toMatch(/^\/assessments\/AMIE-\d{6}-[A-Z2-9]{4}\?tab=data$/);
    expect(await screen.findByRole('heading', { name: 'UI-created assessment' })).toBeInTheDocument();
  });

  it('is only available to analysts', async () => {
    freshRepo();
    const reviewer = await makeUser('reviewer');
    renderApp('/assessments/new', reviewer);
    expect(await screen.findByRole('heading', { name: 'Assessments' })).toBeInTheDocument();
    expect(currentPath()).toBe('/');
  });

  it('can be cancelled', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const { user } = renderApp('/assessments/new', analyst);
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(currentPath()).toBe('/');
  });
});

describe('global audit trail page', () => {
  it('lists entries and filters by action and text', async () => {
    const { analyst, assessment } = await scenario();
    const { user } = renderApp('/audit', analyst);
    expect(await screen.findByRole('heading', { name: 'Audit trail' })).toBeInTheDocument();
    expect((await screen.findAllByText('CSV imported')).length).toBeGreaterThan(0);
    await user.selectOptions(screen.getByLabelText('Filter by action'), 'run.executed');
    expect(screen.getByText('1 entry')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: assessment.id })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by action'), '');
    await user.type(screen.getByLabelText('Search the audit trail'), 'zzz-no-match');
    expect(screen.getByText('No audit entries')).toBeInTheDocument();
  });
});
