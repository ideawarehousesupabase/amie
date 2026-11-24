import { Badge, KeyValue, Modal } from '../../components/ui';
import { specText } from '../../engine/spec';
import { VARIABLE_KIND_LABELS } from '../../engine/types';
import { fmt } from '../../engine/util';
import { CLASSIFICATION_LABELS } from '../../engine/spec';
import type { RecordResultDoc } from '../../services/types';

export const CLASS_TONES = { within: 'green', crosses: 'amber', outside: 'red' } as const;

export default function ResultDetailModal({ r, onClose }: { r: RecordResultDoc; onClose: () => void }) {
  const c = r.calc;
  const u = c?.uncertainty;
  const unit = r.resultUnit;
  const potencyUnit = c?.inputs.find((i) => i.kind === 'potency')?.unit ?? '';
  return (
    <Modal title={`Calculation detail: ${r.testId}`} onClose={onClose} wide>
      <div className="stack">
        <KeyValue
          items={[
            ['Sample / batch', `${r.sampleId} / ${r.batchId ?? '-'}${r.product ? ` (${r.product})` : ''}`],
            ['Test date', r.testDate],
            ['Method version', r.methodLabel ?? '-'],
            ['Specification', r.spec ? `${specText(r.spec, unit)} (version ${r.spec.version})` : 'Unavailable'],
            ['Batch status', r.batchStatus ?? '-'],
            ['Tracing', r.trace.reasons.map((x) => x.message).join(' ')],
          ]}
        />

        {c ? (
          <>
            <div>
              <div className="form-section-title">Reconstruction</div>
              <div className="equation mt-8">{`result [${unit}] = ${c.equation}`}</div>
            </div>
            <div className="grid grid-4">
              <div className="stat">
                <div className="stat-value">
                  {fmt(r.reported)} <span className="small">{unit}</span>
                </div>
                <div className="stat-label">Original reported (never modified)</div>
              </div>
              <div className="stat">
                <div className="stat-value">
                  {c.recalculatedOriginalText} <span className="small">{unit}</span>
                </div>
                <div className="stat-label">
                  Recalculated with original potency {fmt(c.originalPotency)} {potencyUnit}
                </div>
              </div>
              <div className="stat">
                <div className="stat-value">{c.provenanceMatch ? <Badge tone="green">Reproduced</Badge> : <Badge tone="red">Not reproduced</Badge>}</div>
                <div className="stat-label">Provenance check</div>
              </div>
              <div className="stat">
                <div className="stat-value">
                  {c.correctedText ?? '-'} <span className="small">{c.correctedText ? unit : ''}</span>
                </div>
                <div className="stat-label">
                  Corrected with potency {fmt(c.correctedPotency)} {potencyUnit}
                </div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Variable</th>
                    <th>Role</th>
                    <th>Source</th>
                    <th className="num">Value as supplied</th>
                    <th className="num">Conversion</th>
                    <th className="num">Value used</th>
                  </tr>
                </thead>
                <tbody>
                  {c.inputs.map((i) => (
                    <tr key={i.name}>
                      <td className="mono strong">{i.name}</td>
                      <td className="small">{VARIABLE_KIND_LABELS[i.kind]}</td>
                      <td className="small">{i.source === 'cds' ? 'CDS record' : i.source === 'lims' ? 'LIMS record' : i.source === 'method' ? 'Method version' : 'Assessment'}</td>
                      <td className="num">
                        {fmt(i.rawValue, 10)} {i.rawUnit}
                      </td>
                      <td className="num">{i.factor === 1 ? '-' : `x ${fmt(i.factor, 10)}`}</td>
                      <td className="num">
                        {fmt(i.value, 10)} {i.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="small muted">No reconstruction was performed for this record.</div>
        )}

        {u && (
          <div>
            <div className="form-section-title">Uncertainty budget (GUM, exact sensitivity coefficients)</div>
            <div className="table-wrap mt-8">
              <table className="table">
                <thead>
                  <tr>
                    <th>Component</th>
                    <th className="num">Value</th>
                    <th className="num">Standard uncertainty u</th>
                    <th className="num">Sensitivity c</th>
                    <th className="num">|c · u| ({unit})</th>
                    <th className="num">Share of variance</th>
                    <th>Correlation</th>
                  </tr>
                </thead>
                <tbody>
                  {u.components.map((x) => (
                    <tr key={x.name}>
                      <td className="mono strong">{x.name}</td>
                      <td className="num">
                        {fmt(x.value, 8)} {x.unit}
                      </td>
                      <td className="num">{fmt(x.standardUncertainty, 4)}</td>
                      <td className="num">{fmt(x.sensitivity, 5)}</td>
                      <td className="num">{fmt(x.contribution, 4)}</td>
                      <td className="num">{fmt(x.percent, 3)} %</td>
                      <td className="small">{x.shared ? (x.kind === 'potency' ? 'Shared by all results of the lot' : 'Shared (method constant)') : 'Independent per record'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-8">
              <KeyValue
                items={[
                  ['Combined standard uncertainty u(c)', `${fmt(u.combined, 4)} ${unit}`],
                  ['Shared / independent part', `${fmt(u.shared, 4)} / ${fmt(u.independent, 4)} ${unit} (${fmt(u.sharedPercent, 3)} % of variance shared)`],
                  ['Expanded uncertainty U', `${fmt(u.expanded, 4)} ${unit} (k = ${fmt(u.coverageFactor)})`],
                  ['Corrected interval', `${u.lowerText} to ${u.upperText} ${unit}`],
                ]}
              />
            </div>
          </div>
        )}

        {(r.classification || r.exceptions.length > 0) && (
          <div>
            <div className="form-section-title">Specification comparison and priority</div>
            <ul className="check-details">
              {r.classification && (
                <li>
                  <Badge tone={CLASS_TONES[r.classification]}>{CLASSIFICATION_LABELS[r.classification]}</Badge> {r.classificationReason}
                </li>
              )}
              {r.exceptions.map((e) => (
                <li key={e.code}>{e.message}</li>
              ))}
              {r.priority?.reasons
                .filter((x) => x !== r.classificationReason && !r.exceptions.some((e) => e.message === x))
                .map((x) => (
                  <li key={x}>{x}</li>
                ))}
              {r.retest && <li>Retest ({r.retest.rule}): {r.retest.reason}</li>}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
