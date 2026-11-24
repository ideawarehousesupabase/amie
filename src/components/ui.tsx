import { cloneElement, isValidElement, useEffect, useId, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from 'react';
import { MODE_LABELS, type Mode } from '../engine/types';
import { STATUS_LABELS, type AssessmentStatus } from '../services/types';

type Variant = 'primary' | 'secondary' | 'success' | 'danger' | 'ghost';

export function Button({
  variant = 'primary',
  size,
  loading,
  block,
  children,
  disabled,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm'; loading?: boolean; block?: boolean }) {
  const cls = ['btn', `btn-${variant}`, size === 'sm' ? 'btn-sm' : '', block ? 'btn-block' : '', className ?? ''].join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} {...rest}>
      {loading && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

export type Tone = 'gray' | 'blue' | 'teal' | 'amber' | 'red' | 'green';

export function Badge({ tone = 'gray', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

const STATUS_TONES: Record<AssessmentStatus, Tone> = {
  draft: 'gray',
  processing: 'blue',
  awaiting_review: 'amber',
  returned: 'red',
  signed_off: 'green',
};

export function StatusBadge({ status }: { status: AssessmentStatus }) {
  return <Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge>;
}

export function ModeBadge({ mode }: { mode: Mode | null }) {
  if (!mode) return <Badge tone="gray">Not run</Badge>;
  return <Badge tone={mode === 'quantitative' ? 'teal' : 'amber'}>{MODE_LABELS[mode]}</Badge>;
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  flush,
  className,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h3 className="card-title">{title}</h3>}
            {subtitle && <div className="card-subtitle">{subtitle}</div>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      <div className={`card-body ${flush ? 'flush' : ''}`}>{children}</div>
    </section>
  );
}

export function Field({
  label,
  error,
  hint,
  required,
  htmlFor,
  children,
  className,
}: {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  // Associate the label with a single form control child when no explicit id is given.
  const autoId = useId();
  let control = children;
  let target = htmlFor;
  if (!target && isValidElement(children)) {
    const el = children as ReactElement<{ id?: string }>;
    const tag = typeof el.type === 'string' ? el.type : '';
    if (['input', 'select', 'textarea'].includes(tag)) {
      target = el.props.id ?? autoId;
      if (!el.props.id) control = cloneElement(el, { id: autoId });
    }
  }
  return (
    <div className={`field ${className ?? ''}`}>
      <label className="label" htmlFor={target}>
        {label}
        {required && <span className="req">*</span>}
      </label>
      {control}
      {error ? <span className="error-text">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: 'info' | 'success' | 'warning' | 'error'; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      {title && <div className="alert-title">{title}</div>}
      {children}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading-block">
      <span className="spinner lg" aria-hidden />
      {label}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="small">{children}</div>}
      {action && <div className="mt-16">{action}</div>}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-header">
          <h3 className="modal-title">{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export interface TabDef<T extends string> {
  id: T;
  label: string;
  badge?: ReactNode;
}

export function Tabs<T extends string>({ tabs, active, onChange }: { tabs: TabDef<T>[]; active: T; onChange: (id: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === active}
          className={`tab ${t.id === active ? 'active' : ''}`}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.badge}
        </button>
      ))}
    </div>
  );
}

export function KeyValue({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v === '' || v === null || v === undefined ? <span className="muted">-</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Stat({
  label,
  value,
  tone,
  onClick,
  active,
}: {
  label: string;
  value: ReactNode;
  tone?: 'green' | 'amber' | 'red' | 'teal';
  onClick?: () => void;
  active?: boolean;
}) {
  const cls = `stat ${tone ? `tone-${tone}` : ''} ${active ? 'active' : ''}`;
  const body = (
    <>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </>
  );
  return onClick ? (
    <button type="button" className={cls} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function CheckIcon({ state }: { state: 'pass' | 'fail' | 'todo' }) {
  return <span className={`check-icon ${state}`}>{state === 'pass' ? '✓' : state === 'fail' ? '✕' : '•'}</span>;
}
