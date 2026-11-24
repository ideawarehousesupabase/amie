import { useCallback, useEffect, useMemo, useState } from 'react';
import MethodFormModal from '../components/MethodFormModal';
import { Alert, Badge, Button, Card, EmptyState, Field, KeyValue, Loading, Modal } from '../components/ui';
import { methodLabel } from '../engine/methods';
import { describeRounding } from '../engine/rounding';
import { VARIABLE_KIND_LABELS, type MethodStatus } from '../engine/types';
import { errorMessage, formatDate, formatDateTime } from '../lib/util';
import { approveMethodVersion, listMethods, rejectMethodVersion } from '../services/methodRegistry';
import type { MethodDoc } from '../services/types';
import { useUser } from '../state/session';
import { useToast } from '../state/toast';

export function MethodStatusBadge({ status }: { status: MethodStatus }) {
  if (status === 'approved') return <Badge tone="green">Approved</Badge>;
  if (status === 'rejected') return <Badge tone="red">Rejected</Badge>;
  return <Badge tone="amber">Pending approval</Badge>;
}

export function MethodDetails({ m }: { m: MethodDoc }) {
  return (
    <div className="stack">
      <KeyValue
        items={[
          ['Method', `${m.methodId} v${m.version} - ${m.methodName}`],
          ['Status', <MethodStatusBadge key="s" status={m.status} />],
          ['Source document', m.sourceDocument],
          ['Effective', `${formatDate(m.effectiveFrom)}${m.effectiveTo ? ` to ${formatDate(m.effectiveTo)}` : ' onwards'}`],
          ['Equation', <div key="e" className="equation">{`result [${m.resultUnit}] = ${m.equation}`}</div>],
          ['Coverage factor k', String(m.coverageFactor ?? '-')],
          ['Rounding', describeRounding(m.rounding)],
          ['Registered', `${formatDateTime(m.createdAt)} by ${m.createdByName}`],
          ['Approval', m.approvedAt ? `${formatDateTime(m.approvedAt)} by ${m.approvedByName}` : m.rejectedAt ? `Rejected ${formatDateTime(m.rejectedAt)} by ${m.rejectedByName}: ${m.rejectionReason}` : 'Pending'],
          ['Notes', m.notes],
        ]}
      />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Variable</th>
              <th>Role</th>
              <th>Unit</th>
              <th>Description</th>
              <th>Approved value</th>
              <th>Standard uncertainty</th>
            </tr>
          </thead>
          <tbody>
            {m.variables.map((v) => (
              <tr key={v.name}>
                <td className="mono strong">{v.name}</td>
                <td>{VARIABLE_KIND_LABELS[v.kind]}</td>
                <td>{v.unit}</td>
                <td>{v.description || <span className="muted">-</span>}</td>
                <td>{v.kind === 'constant' ? v.value : <span className="muted">-</span>}</td>
                <td>
                  {v.kind === 'input' || v.kind === 'constant'
                    ? v.uncertaintyType === 'relative'
                      ? `${v.uncertaintyValue} % (relative)`
                      : `${v.uncertaintyValue} ${v.unit}`
                    : v.kind === 'potency'
                      ? 'From the correction certificate'
                      : 'Exact'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function MethodsPage() {
  const user = useUser();
  const toast = useToast();
  const [methods, setMethods] = useState<MethodDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ prefill: MethodDoc | null } | null>(null);
  const [viewing, setViewing] = useState<MethodDoc | null>(null);
  const [rejecting, setRejecting] = useState<MethodDoc | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    listMethods()
      .then(setMethods)
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, MethodDoc[]>();
    for (const m of methods ?? []) {
      const key = m.methodId.toLowerCase();
      map.set(key, [...(map.get(key) ?? []), m]);
    }
    return [...map.values()].map((list) => list.sort((a, b) => b.version - a.version));
  }, [methods]);

  const approve = async (m: MethodDoc) => {
    setBusy(m.docId);
    try {
      await approveMethodVersion(user, m);
      toast.success(`${methodLabel(m)} approved.`);
      load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    setBusy(rejecting.docId);
    try {
      await rejectMethodVersion(user, rejecting, reason);
      toast.success(`${methodLabel(rejecting)} rejected.`);
      setRejecting(null);
      setReason('');
      load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">Calculation methods</h1>
          <div className="page-subtitle">
            Version-controlled registry of client-approved equations, parameters, units, rounding rules and uncertainty models. The version in force on each original test date is used for reconstruction.
          </div>
        </div>
        {user.role === 'analyst' && <Button onClick={() => setForm({ prefill: null })}>Register method version</Button>}
      </div>
      {error && <Alert tone="error" title="The method registry could not be loaded">{error}</Alert>}
      {!methods && !error && <Loading />}
      {methods && groups.length === 0 && (
        <Card>
          <EmptyState
            title="No calculation methods registered"
            action={user.role === 'analyst' ? <Button onClick={() => setForm({ prefill: null })}>Register the first method</Button> : undefined}
          >
            Quantitative reconstruction needs the client-approved method equation and uncertainty model. Analysts register versions; a Reviewer / Approver approves them.
          </EmptyState>
        </Card>
      )}
      <div className="stack">
        {groups.map((versions) => {
          const latest = versions[0];
          return (
            <Card
              key={latest.methodId}
              title={
                <span>
                  <span className="mono">{latest.methodId}</span> · {latest.methodName}
                </span>
              }
              subtitle={`${versions.length} version(s)`}
              actions={
                user.role === 'analyst' ? (
                  <Button variant="secondary" size="sm" onClick={() => setForm({ prefill: latest })}>
                    New version
                  </Button>
                ) : undefined
              }
              flush
            >
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Version</th>
                      <th>Status</th>
                      <th>Effective</th>
                      <th>Equation</th>
                      <th>Registered</th>
                      <th>Approval</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {versions.map((m) => (
                      <tr key={m.docId}>
                        <td className="strong">v{m.version}</td>
                        <td>
                          <MethodStatusBadge status={m.status} />
                        </td>
                        <td className="nowrap small">
                          {formatDate(m.effectiveFrom)}
                          {m.effectiveTo ? ` - ${formatDate(m.effectiveTo)}` : ' onwards'}
                        </td>
                        <td className="mono small wrap-anywhere">{m.equation}</td>
                        <td className="small">
                          {m.createdByName}
                          <div className="muted">{formatDateTime(m.createdAt)}</div>
                        </td>
                        <td className="small">
                          {m.approvedByName ? (
                            <>
                              {m.approvedByName}
                              <div className="muted">{formatDateTime(m.approvedAt)}</div>
                            </>
                          ) : m.rejectedByName ? (
                            <>
                              Rejected by {m.rejectedByName}
                              <div className="muted">{m.rejectionReason}</div>
                            </>
                          ) : (
                            <span className="muted">Awaiting Reviewer / Approver</span>
                          )}
                        </td>
                        <td className="nowrap right">
                          <Button variant="ghost" size="sm" onClick={() => setViewing(m)}>
                            View
                          </Button>
                          {user.role === 'reviewer' && m.status === 'pending_approval' && m.createdBy !== user.id && (
                            <>
                              <Button variant="success" size="sm" loading={busy === m.docId} onClick={() => approve(m)}>
                                Approve
                              </Button>{' '}
                              <Button variant="danger" size="sm" onClick={() => setRejecting(m)}>
                                Reject
                              </Button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          );
        })}
      </div>

      {form && methods && (
        <MethodFormModal
          prefill={form.prefill}
          existing={methods}
          onClose={() => setForm(null)}
          onSaved={(doc) => {
            toast.success(`${methodLabel(doc)} registered and awaiting approval by a Reviewer / Approver.`);
            setForm(null);
            load();
          }}
        />
      )}
      {viewing && (
        <Modal title={`${methodLabel(viewing)}`} onClose={() => setViewing(null)} wide>
          <MethodDetails m={viewing} />
        </Modal>
      )}
      {rejecting && (
        <Modal
          title={`Reject ${methodLabel(rejecting)}`}
          onClose={() => setRejecting(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setRejecting(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={reject} loading={busy === rejecting.docId} disabled={!reason.trim()}>
                Reject version
              </Button>
            </>
          }
        >
          <Field label="Reason for rejection" required>
            <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </Modal>
      )}
    </div>
  );
}
