// @vitest-environment jsdom
import { fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMethodVersion } from '../../src/services/methodRegistry';
import { renderApp, screen, toast, within } from '../helpers/render';
import { freshRepo, makeUser, methodDraft } from '../helpers/scenario';

describe('calculation method registry screens', () => {
  it('lets an analyst register a version through the form, with validation', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const { user } = renderApp('/methods', analyst);
    expect(await screen.findByText('No calculation methods registered')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Register method version' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Register version 1 (pending approval)' }));
    expect(within(dialog).getByText('The method version cannot be registered yet')).toBeInTheDocument();
    expect(within(dialog).getByText(/Method ID is required/)).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Method ID/), 'HPLC-ASSAY-01');
    await user.type(within(dialog).getByLabelText(/Method name/), 'Assay (UI test)');
    await user.type(within(dialog).getByLabelText(/Source document/), 'STP-1 rev 1');
    await user.type(within(dialog).getByLabelText(/Result unit/), '%');
    fireEvent.change(within(dialog).getByLabelText(/Effective from/), { target: { value: '2024-01-01' } });
    await user.type(within(dialog).getByLabelText(/Equation/), '(A_spl / A_std) * (W_std / W_spl) * P');
    await user.click(within(dialog).getByRole('button', { name: 'Detect variables' }));
    await user.selectOptions(within(dialog).getByLabelText('Role of P'), 'potency');
    for (const [name, unit, type, value] of [
      ['A_spl', 'mAU*s', 'relative', '0.3'],
      ['A_std', 'mAU*s', 'relative', '0.3'],
      ['W_spl', 'mg', 'absolute', '0.02'],
      ['W_std', 'mg', 'absolute', '0.02'],
    ]) {
      await user.type(within(dialog).getByLabelText(`Unit of ${name}`), unit);
      await user.selectOptions(within(dialog).getByLabelText(`Uncertainty type of ${name}`), type);
      await user.type(within(dialog).getByLabelText(`Standard uncertainty of ${name}`), value);
    }
    await user.type(within(dialog).getByLabelText('Unit of P'), '%');
    await user.type(within(dialog).getByLabelText(/Coverage factor k/), '2');
    await user.type(within(dialog).getByLabelText('Rounding digits'), '1');
    await user.click(within(dialog).getByRole('button', { name: 'Register version 1 (pending approval)' }));
    await toast('HPLC-ASSAY-01 v1 registered and awaiting approval by a Reviewer / Approver.');
    expect(screen.getByText('Pending approval')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'View' }));
    expect(within(screen.getByRole('dialog')).getByText('result [%] = (A_spl / A_std) * (W_std / W_spl) * P')).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'New version' }));
    expect(within(screen.getByRole('dialog')).getByLabelText(/Method ID/)).toHaveValue('HPLC-ASSAY-01');
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Register version 2 (pending approval)' })).toBeInTheDocument();
  });

  it('shows an empty rounding-digits box without a sample number that looks like a filled-in value', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const { user } = renderApp('/methods', analyst);
    await user.click(await screen.findByRole('button', { name: 'Register method version' }));
    const dialog = screen.getByRole('dialog');
    const digits = within(dialog).getByLabelText('Rounding digits');
    expect(digits).toHaveValue('');
    expect(digits.getAttribute('placeholder') ?? '').not.toMatch(/\d/);
    expect(within(dialog).getByText(/Enter the number of decimal places or significant figures \(0–10\)/)).toBeInTheDocument();
  });

  it('lets a reviewer approve or reject pending versions', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const reviewer = await makeUser('reviewer');
    await createMethodVersion(analyst, methodDraft(), '');
    await createMethodVersion(analyst, methodDraft({ effectiveFrom: '2026-01-01' }), '');
    const { user } = renderApp('/methods', reviewer);
    expect(await screen.findByText('HPLC-ASSAY-01')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register method version' })).toBeNull();
    const [approveV2, approveV1] = screen.getAllByRole('button', { name: 'Approve' });
    void approveV2;
    await user.click(approveV1);
    await toast('HPLC-ASSAY-01 v1 approved.');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Reject version' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason for rejection/), 'Effective date not approved');
    await user.click(within(dialog).getByRole('button', { name: 'Reject version' }));
    await toast('HPLC-ASSAY-01 v2 rejected.');
    expect(screen.getByText('Rejected by Rev', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Effective date not approved')).toBeInTheDocument();
  });
});
