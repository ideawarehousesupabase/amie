import { jsPDF } from 'jspdf';
import autoTable, { type Styles } from 'jspdf-autotable';
import { RETEST_RULES } from '../engine/retest';
import { describeRounding } from '../engine/rounding';
import { CLASSIFICATION_LABELS, specText } from '../engine/spec';
import { CORRECTION_APPROVAL_LABELS, ISSUE_TYPE_LABELS, MODE_LABELS, VARIABLE_KIND_LABELS } from '../engine/types';
import { fmt } from '../engine/util';
import { formatDate, formatDateTime } from '../lib/util';
import { displayValue } from './assessments';
import type { ReportModel } from './reports';
import { REVIEW_ACTION_LABELS, ROLE_LABELS, STATUS_LABELS } from './types';

const M = 14;
const PAGE_W = 210;
const PAGE_H = 297;
const W = PAGE_W - 2 * M;
const TOP = 22;
const BOTTOM = 18;

/** The standard PDF font covers Latin-1 only; map common symbols and replace the rest. */
function safe(value: unknown): string {
  return String(value ?? '')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/[−–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/μ/g, 'µ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ]/g, '?');
}

export function renderEvidencePdf(
  model: ReportModel,
  meta: { contentChecksum: string; generatedAt: string; generatedBy: string },
): Uint8Array {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const { run, results, assessment: a } = model;
  const snap = run.assessmentSnapshot;
  const potencyUnit = snap.standard.potencyUnit;
  let y = TOP;

  const reset = (): void => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 30, 30);
  };
  const ensure = (h: number): void => {
    if (y + h > PAGE_H - BOTTOM) {
      doc.addPage();
      y = TOP;
    }
  };
  const lastY = (): number => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const h1 = (t: string): void => {
    ensure(14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(20, 40, 70);
    doc.text(safe(t), M, y);
    y += 8;
    reset();
  };
  const h2 = (t: string): void => {
    ensure(16);
    y += 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(20, 40, 70);
    doc.text(safe(t), M, y);
    y += 2;
    doc.setDrawColor(200, 210, 222);
    doc.line(M, y, PAGE_W - M, y);
    y += 5;
    reset();
  };
  const h3 = (t: string): void => {
    ensure(10);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(safe(t), M, y);
    y += 5;
    reset();
  };
  const p = (t: string): void => {
    reset();
    for (const line of doc.splitTextToSize(safe(t), W) as string[]) {
      ensure(4.5);
      doc.text(line, M, y);
      y += 4.2;
    }
    y += 1.5;
  };
  const bullets = (items: string[]): void => {
    reset();
    for (const item of items) {
      (doc.splitTextToSize(safe(item), W - 5) as string[]).forEach((line, i) => {
        ensure(4.5);
        if (i === 0) doc.text('-', M + 1, y);
        doc.text(line, M + 5, y);
        y += 4.2;
      });
    }
    y += 1.5;
  };
  const table = (head: string[], body: unknown[][], columnStyles?: Record<number, Partial<Styles>>): void => {
    if (!body.length) {
      p('None.');
      return;
    }
    autoTable(doc, {
      startY: y,
      head: [head.map(safe)],
      body: body.map((r) => r.map(safe)),
      margin: { left: M, right: M, top: TOP, bottom: BOTTOM },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 7.2, cellPadding: 1.3, overflow: 'linebreak', valign: 'top', textColor: [30, 30, 30], lineColor: [210, 216, 224] },
      headStyles: { fillColor: [29, 61, 98], textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [245, 247, 250] },
      columnStyles,
    });
    y = lastY() + 5;
  };
  const kv = (rows: [string, string][]): void => {
    autoTable(doc, {
      startY: y,
      body: rows.map(([k, v]) => [safe(k), safe(v)]),
      theme: 'plain',
      margin: { left: M, right: M, top: TOP, bottom: BOTTOM },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 1, textColor: [30, 30, 30] },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 52, textColor: [70, 80, 95] } },
    });
    y = lastY() + 4;
  };

  // ---------------------------------------------------------------- title
  h1('Retrospective Impact Assessment - Evidence Package');
  kv([
    ['Assessment ID', a.id],
    ['Title', a.title],
    ['Status', STATUS_LABELS[a.status]],
    ['Routing decision', MODE_LABELS[run.mode]],
    ['Run', `${run.id} (${formatDateTime(run.runAt)}, ${run.runByName})`],
    ['Ruleset', run.rulesetVersion],
    ['Input hash (SHA-256)', run.inputHash],
    ['Content checksum (SHA-256)', meta.contentChecksum],
    ['Generated', `${formatDateTime(meta.generatedAt)} by ${meta.generatedBy}`],
  ]);
  p(
    'AMIE produces a linked retrospective assessment record. It never overwrites original laboratory results and does not make batch disposition decisions; final disposition remains with the authorised QA function in the customer quality management system. Statements use neutral evidentiary language.',
  );

  // ---------------------------------------------------------------- 1. details
  h2('1. Assessment details');
  const c = snap.correction;
  const ev = a.enteredValues;
  kv([
    ['Issue type', ISSUE_TYPE_LABELS[a.issueType]],
    ['Issue description', a.issueDescription],
    ['Date identified', formatDate(a.discoveredDate)],
    ['Reference standard', `${snap.standard.name}, lot ${snap.standard.lotId}`],
    ['Originally assigned potency', `${displayValue(ev?.originalPotency, snap.standard.originalPotency)} ${potencyUnit}`],
    ['Validity period', `${snap.standard.validFrom} to ${snap.standard.validTo}`],
    ['Affected period', snap.affectedFrom || snap.affectedTo ? `${snap.affectedFrom || snap.standard.validFrom} to ${snap.affectedTo || snap.standard.validTo}` : 'Same as validity period'],
    ['Corrected potency', c.correctedPotency === null ? 'Not recorded' : `${displayValue(ev?.correctedPotency, c.correctedPotency)} ${potencyUnit}`],
    ['Correction approval', `${CORRECTION_APPROVAL_LABELS[c.approvalStatus]}${c.approvalReference ? `, ref. ${c.approvalReference}` : ''}${c.approvedBy ? `, by ${c.approvedBy}` : ''}${c.approvalDate ? `, ${c.approvalDate}` : ''}`],
    ['Potency uncertainty', c.expandedUncertainty === null ? 'Not recorded' : `U = ${displayValue(ev?.expandedUncertainty, c.expandedUncertainty)} ${potencyUnit}, k = ${displayValue(ev?.coverageFactor, c.coverageFactor)}${c.uncertaintySource ? ` (${c.uncertaintySource})` : ''}`],
    ['Prepared by', `${a.createdByName}, ${formatDateTime(a.createdAt)}`],
  ]);

  // ---------------------------------------------------------------- 2. imported records
  h2('2. Imported record summary');
  const rc = model.recordCounts;
  p(`CDS test results: ${rc.cdsAccepted} accepted, ${rc.cdsQuarantined} quarantined. LIMS sample records: ${rc.limsAccepted} accepted, ${rc.limsQuarantined} quarantined. Records entered manually: ${rc.manual}.`);
  table(
    ['File', 'Type', 'Rows', 'Accepted', 'Quarantined', 'SHA-256', 'Uploaded', 'File copy saved'],
    model.uploads.map((u) => [
      u.fileName,
      u.recordType.toUpperCase(),
      u.rows,
      u.accepted,
      u.quarantined,
      `${u.sha256.slice(0, 16)}...`,
      `${formatDateTime(u.uploadedAt)} ${u.uploadedByName}`,
      u.fileId ? 'Yes (Firestore)' : `No: ${u.storageError ?? 'unknown'}`,
    ]),
  );

  // ---------------------------------------------------------------- 3. validation findings
  h2('3. Data validation findings');
  if (model.quarantine.length) {
    p(`${model.quarantine.length} record(s) are quarantined and excluded from the assessment.`);
    table(['Type', 'Record', 'Source', 'Reason'], model.quarantine.map((q) => [q.recordType, q.key, q.source, q.reason]), { 3: { cellWidth: 95 } });
  } else p('No records are quarantined.');
  const notes = model.uploads.filter((u) => (u.warnings ?? []).length);
  if (notes.length) {
    h3('Column notes');
    bullets(notes.flatMap((u) => (u.warnings ?? []).map((w) => `${u.fileName}: ${w}`)));
  }

  // ---------------------------------------------------------------- 4. gate
  h2('4. Data Sufficiency Gate decision');
  p(`Decision: ${MODE_LABELS[run.mode]}.`);
  bullets(run.gate.reasons);
  table(
    ['Check', 'Result', 'Finding'],
    run.gate.checks.map((ch) => [ch.label, ch.status === 'pass' ? 'Pass' : 'Not met', ch.summary]),
    { 0: { cellWidth: 52 }, 1: { cellWidth: 18 } },
  );
  for (const ch of run.gate.checks.filter((x) => x.status === 'fail' && x.details.length)) {
    h3(`${ch.label}: details`);
    bullets(ch.details.map((d) => d.message));
  }

  // ---------------------------------------------------------------- 5. tracing
  h2('5. Historical dependency tracing');
  p(`${run.counts.records} accepted test record(s) traced: ${run.counts.included} exposed and confirmed, ${run.counts.flagged} exposed and flagged for investigation, ${run.counts.excluded} excluded.`);
  table(
    ['Test', 'Sample', 'Batch', 'Test date', 'Lot', 'Status', 'Reason'],
    results.map((r) => [r.testId, r.sampleId, r.batchId ?? '-', r.testDate, r.standardLot, r.trace.status, r.trace.reasons.map((x) => x.message).join(' ')]),
    { 6: { cellWidth: 70 } },
  );

  // ---------------------------------------------------------------- 6. methods
  h2('6. Calculation method and version');
  if (!run.methodSnapshots.length) p('No method version was applied in this run.');
  for (const m of run.methodSnapshots) {
    h3(`${m.methodId} v${m.version} - ${m.methodName}`);
    kv([
      ['Source document', m.sourceDocument],
      ['Effective', `${m.effectiveFrom}${m.effectiveTo ? ` to ${m.effectiveTo}` : ' onwards'}`],
      ['Registry status at run', m.status === 'approved' ? 'Approved' : m.status],
      ['Equation', `result [${m.resultUnit}] = ${m.equation}`],
      ['Coverage factor (k)', fmt(m.coverageFactor)],
      ['Rounding', describeRounding(m.rounding)],
    ]);
    table(
      ['Variable', 'Role', 'Unit', 'Approved value', 'Standard uncertainty'],
      m.variables.map((v) => [
        v.name,
        VARIABLE_KIND_LABELS[v.kind],
        v.unit,
        v.kind === 'constant' ? fmt(v.value) : '-',
        v.kind === 'input' || v.kind === 'constant'
          ? v.uncertaintyType === 'relative'
            ? `${fmt(v.uncertaintyValue)} % (relative)`
            : `${fmt(v.uncertaintyValue)} ${v.unit}`
          : v.kind === 'potency'
            ? 'From the correction certificate'
            : 'Exact (value used originally)',
      ]),
    );
  }

  const exposed = results.filter((r) => r.trace.status !== 'excluded');
  if (run.mode === 'quantitative') {
    // -------------------------------------------------------------- 7. results
    h2('7. Original and corrected laboratory results');
    p('Original results are shown as reported and are never modified. The recalculated original verifies that the method version and inputs reproduce the reported value before a corrected value is generated.');
    table(
      ['Test', 'Sample', 'Batch', 'Reported', 'Recalculated original', 'Provenance', 'Corrected', 'Method'],
      exposed.map((r) => [
        r.testId,
        r.sampleId,
        r.batchId ?? '-',
        `${fmt(r.reported)} ${r.resultUnit}`,
        r.calc ? `${r.calc.recalculatedOriginalText} ${r.resultUnit}` : '-',
        r.calc ? (r.calc.provenanceMatch ? 'Reproduced' : 'Not reproduced') : '-',
        r.calc?.correctedText ? `${r.calc.correctedText} ${r.resultUnit}` : 'Not generated',
        r.methodLabel ?? '-',
      ]),
    );

    // -------------------------------------------------------------- 8. uncertainty
    h2('8. Uncertainty analysis');
    p(`Uncertainty is propagated through the approved equation using first-order (GUM) propagation with exact sensitivity coefficients. The corrected potency uncertainty is U = ${displayValue(ev?.expandedUncertainty, c.expandedUncertainty)} ${potencyUnit} (k = ${displayValue(ev?.coverageFactor, c.coverageFactor)}). Shared components (reference-standard potency and approved method constants) are treated as fully correlated between results; per-record inputs are treated as independent between records.`);
    if (run.correlation) p(run.correlation.statement);
    table(
      ['Test', 'Corrected', 'u(c)', 'k', 'U', 'Corrected interval', 'Shared share of variance', 'Largest component'],
      exposed
        .filter((r) => r.calc?.uncertainty)
        .map((r) => {
          const u = r.calc!.uncertainty!;
          const top = [...u.components].sort((x, z) => z.percent - x.percent)[0];
          return [
            r.testId,
            `${r.calc!.correctedText} ${r.resultUnit}`,
            fmt(u.combined, 3),
            fmt(u.coverageFactor),
            fmt(u.expanded, 3),
            `${u.lowerText} to ${u.upperText} ${r.resultUnit}`,
            `${fmt(u.sharedPercent, 3)} %`,
            top ? `${top.name} (${fmt(top.percent, 3)} %)` : '-',
          ];
        }),
    );

    // -------------------------------------------------------------- 9. specification
    h2('9. Specification comparison');
    table(
      ['Test', 'Corrected interval', 'Specification', 'Version', 'Classification', 'Statement'],
      exposed
        .filter((r) => r.classification)
        .map((r) => [
          r.testId,
          `${r.calc!.uncertainty!.lowerText} to ${r.calc!.uncertainty!.upperText}`,
          r.spec ? specText(r.spec, r.resultUnit) : '-',
          r.spec?.version ?? '-',
          CLASSIFICATION_LABELS[r.classification!],
          `${r.classificationReason ?? ''}${r.conclusionMayChange ? ' The original conclusion may change.' : ''}`,
        ]),
      { 5: { cellWidth: 62 } },
    );

    // -------------------------------------------------------------- 10. prioritisation + retest
    h2('10. Prioritisation and retest recommendation');
    table(
      ['Rank', 'Priority', 'Test', 'Sample', 'Batch', 'Reason'],
      [...exposed]
        .sort((x, z) => (x.priority?.rank ?? 0) - (z.priority?.rank ?? 0))
        .map((r) => [r.priority?.rank ?? '-', r.priority?.tierLabel ?? '-', r.testId, r.sampleId, r.batchId ?? '-', (r.priority?.reasons ?? []).join(' ')]),
      { 5: { cellWidth: 92 } },
    );
    h3('Minimum discriminating retest set');
    p(run.retestSummary);
    table(
      ['Sample', 'Test', 'Batch', 'Rule', 'Reason'],
      run.retestSet.map((s) => [s.sampleId, s.testId, s.batchId ?? '-', s.rule, s.reason]),
      { 4: { cellWidth: 100 } },
    );
    h3('Retest rules applied');
    bullets(RETEST_RULES.map((r) => `${r.id} ${r.title}: ${r.text}`));

    // -------------------------------------------------------------- 11. exceptions
    h2('11. Exceptions');
    table(
      ['Test', 'Exception', 'Detail'],
      exposed.flatMap((r) => r.exceptions.map((e) => [r.testId, e.code, e.message])),
      { 2: { cellWidth: 120 } },
    );
  } else {
    h2('7. Risk / Investigation Mode');
    p(run.risk?.statement ?? '');
    h3('Evidence available');
    bullets(run.risk?.evidenceAvailable.length ? run.risk.evidenceAvailable : ['None.']);
    h3('Evidence missing or insufficient');
    bullets(run.risk?.evidenceMissing.length ? run.risk.evidenceMissing : ['None.']);
    h3('Affected records ranked for QA-led investigation');
    table(
      ['Rank', 'Test', 'Sample', 'Batch', 'Reported', 'Specification', 'Batch status', 'Assessment and evidence gaps'],
      [...exposed]
        .sort((x, z) => (x.risk?.rank ?? 0) - (z.risk?.rank ?? 0))
        .map((r) => [
          r.risk?.rank ?? '-',
          r.testId,
          r.sampleId,
          r.batchId ?? '-',
          `${fmt(r.reported)} ${r.resultUnit}`,
          r.spec ? specText(r.spec, r.resultUnit) : 'Unavailable',
          r.batchStatus ?? '-',
          [r.risk?.reasonText ?? '', ...(r.risk?.gaps ?? [])].join(' '),
        ]),
      { 7: { cellWidth: 70 } },
    );
    h2('8. Exceptions');
    table(
      ['Test', 'Exception', 'Detail'],
      exposed.flatMap((r) => r.trace.reasons.filter((x) => x.code !== 'EXPOSED').map((x) => [r.testId, x.code, x.message])),
      { 2: { cellWidth: 120 } },
    );
  }

  // ---------------------------------------------------------------- review + approval
  h2(`${run.mode === 'quantitative' ? '12' : '9'}. Review comments and history`);
  table(
    ['Time', 'User', 'Role', 'Action', 'Comment'],
    model.review.map((e) => [
      formatDateTime(e.timestamp),
      e.userName,
      ROLE_LABELS[e.userRole],
      `${REVIEW_ACTION_LABELS[e.action]}${e.correctionRequested && e.action === 'comment' ? ' (correction requested)' : ''}`,
      `${e.testId ? `[${e.testId}] ` : ''}${e.comment}`,
    ]),
    { 4: { cellWidth: 80 } },
  );
  h2(`${run.mode === 'quantitative' ? '13' : '10'}. Approval`);
  if (a.status === 'signed_off') {
    kv([
      ['Signed off by', a.signedOffByName ?? '-'],
      ['Signed off at', formatDateTime(a.signedOffAt)],
      ['Submitted by', `${a.submittedByName ?? '-'} (${formatDateTime(a.submittedAt)})`],
      ['Review cycle', String(a.reviewCycle)],
    ]);
    p(`Signature meaning: ${a.signOffStatement ?? ''}`);
  } else {
    p(`Not approved. Status at generation: ${STATUS_LABELS[a.status]}.`);
  }

  // ---------------------------------------------------------------- header / footer
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(29, 61, 98);
    doc.text('AMIE | Retrospective impact assessment evidence package', M, 12);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 100, 115);
    doc.text(safe(`${a.id} | ${STATUS_LABELS[a.status]}`), PAGE_W - M, 12, { align: 'right' });
    doc.setDrawColor(200, 210, 222);
    doc.line(M, 14, PAGE_W - M, 14);
    doc.setFontSize(6.8);
    doc.text(safe(`Run ${run.id} | Input hash ${run.inputHash.slice(0, 16)}... | Content checksum ${meta.contentChecksum.slice(0, 16)}...`), M, PAGE_H - 8);
    doc.text(`Page ${i} of ${pages}`, PAGE_W - M, PAGE_H - 8, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
