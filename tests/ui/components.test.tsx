// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import IntervalBar from '../../src/components/IntervalBar';
import { Alert, Badge, Button, Card, CheckIcon, EmptyState, Field, KeyValue, Loading, Modal, ModeBadge, Stat, StatusBadge, Tabs } from '../../src/components/ui';
import { ToastProvider, useToast } from '../../src/state/toast';

describe('UI building blocks', () => {
  it('Button shows a spinner and is disabled while loading', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} loading variant="danger" size="sm" block>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveClass('btn-danger', 'btn-sm', 'btn-block');
    expect(button.querySelector('.spinner')).not.toBeNull();
  });

  it('Field links its label to a single control and shows errors before hints', () => {
    render(
      <>
        <Field label="Lot" required hint="As on the certificate">
          <input />
        </Field>
        <Field label="Potency" error="Potency is required.">
          <input id="potency" />
        </Field>
        <Field label="Group">
          <div>not a control</div>
        </Field>
      </>,
    );
    expect(screen.getByLabelText(/Lot/)).toBeInstanceOf(HTMLInputElement);
    expect(screen.getByText('As on the certificate')).toBeInTheDocument();
    expect(screen.getByLabelText('Potency')).toHaveAttribute('id', 'potency');
    expect(screen.getByText('Potency is required.')).toHaveClass('error-text');
    expect(screen.getByText('Group').getAttribute('for')).toBeNull();
  });

  it('Modal closes with Escape and on backdrop click, but not when clicking inside', async () => {
    const onClose = vi.fn();
    render(
      <Modal title="Dialog" onClose={onClose} footer={<span>footer</span>}>
        <p>Body</p>
      </Modal>,
    );
    expect(screen.getByRole('dialog')).toHaveTextContent('Body');
    fireEvent.mouseDown(screen.getByText('Body'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.mouseDown(document.querySelector('.modal-backdrop')!);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('Tabs report the selected tab', async () => {
    function Harness() {
      const [tab, setTab] = useState<'a' | 'b'>('a');
      return (
        <Tabs
          tabs={[
            { id: 'a', label: 'First' },
            { id: 'b', label: 'Second', badge: <Badge tone="red">2</Badge> },
          ]}
          active={tab}
          onChange={setTab}
        />
      );
    }
    render(<Harness />);
    expect(screen.getByRole('tab', { name: 'First' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: /Second/ }));
    expect(screen.getByRole('tab', { name: /Second/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders status, mode, stats, key-values, alerts, empty and loading states', async () => {
    const onStat = vi.fn();
    render(
      <>
        <StatusBadge status="awaiting_review" />
        <ModeBadge mode={null} />
        <ModeBadge mode="risk" />
        <Stat label="Open" value={3} onClick={onStat} active tone="amber" />
        <Stat label="Static" value={1} />
        <KeyValue items={[['Empty', ''], ['Filled', 'x']]} />
        <Alert tone="error" title="Problem">
          details
        </Alert>
        <EmptyState title="Nothing here" action={<button type="button">Act</button>}>
          hint
        </EmptyState>
        <Loading />
        <Card title="Card" subtitle="sub" actions={<span>act</span>} flush>
          content
        </Card>
        <CheckIcon state="fail" />
      </>,
    );
    expect(screen.getByText('Awaiting Review')).toHaveClass('badge-amber');
    expect(screen.getByText('Not run')).toBeInTheDocument();
    expect(screen.getByText('Risk / Investigation Mode')).toHaveClass('badge-amber');
    await userEvent.click(screen.getByRole('button', { name: /Open/ }));
    expect(onStat).toHaveBeenCalled();
    expect(screen.getByText('Empty').nextElementSibling).toHaveTextContent('-');
    expect(screen.getByRole('alert')).toHaveTextContent('Problem');
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.getByText('✕')).toHaveClass('fail');
  });
});

describe('IntervalBar', () => {
  it('draws the interval against the specification band with an accessible label', () => {
    const { container } = render(<IntervalBar low={98} high={102} lower={95.05} upper={96.83} value={95.94} original={98.4} classification="outside" />);
    expect(screen.getByRole('img', { name: 'Corrected interval 95.05 to 96.83' })).toBeInTheDocument();
    const lines = container.querySelectorAll('line');
    expect(lines.length).toBe(6);
    expect(container.querySelector('circle')!.getAttribute('stroke')).toBe('#b42318');
  });

  it('supports one-sided specifications', () => {
    const { container } = render(<IntervalBar low={null} high={0.5} lower={0.3} upper={0.4} value={0.35} original={0.3} classification="within" width={100} />);
    expect(container.querySelectorAll('line').length).toBe(5);
    expect(container.querySelector('circle')!.getAttribute('stroke')).toBe('#1d7a45');
  });
});

describe('toasts', () => {
  it('shows messages and removes them after a delay', async () => {
    vi.useFakeTimers();
    function Trigger() {
      const toast = useToast();
      return (
        <>
          <button type="button" onClick={() => toast.success('Saved')}>
            ok
          </button>
          <button type="button" onClick={() => toast.error('Failed')}>
            bad
          </button>
        </>
      );
    }
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('ok'));
    fireEvent.click(screen.getByText('bad'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
    act(() => vi.advanceTimersByTime(5100));
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(4000));
    expect(screen.queryByText('Failed')).toBeNull();
    vi.useRealTimers();
  });

  it('requires the provider', () => {
    const Bad = () => {
      useToast();
      return null;
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Bad />)).toThrow(/inside ToastProvider/);
    vi.restoreAllMocks();
  });
});
