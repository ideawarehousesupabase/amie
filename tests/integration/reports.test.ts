import { describe, expect, it } from 'vitest';
import { setRepo } from '../../src/data';
import type { Repo } from '../../src/data/repo';
import { loadFile } from '../../src/services/files';
import { listMethods } from '../../src/services/methodRegistry';
import { addManualRecord, listRecords, quarantineRecord } from '../../src/services/records';
import { buildReportModel, generateReport } from '../../src/services/reports';
import { approveAssessment, submitForReview } from '../../src/services/review';
import { buildEngineInput, computeInputHash, runAssessment } from '../../src/services/runs';
import { CDS_CSV, PASSWORD, fresh, importText, scenario } from '../helpers/scenario';

const pdfText = async (blob: Blob): Promise<string> => Buffer.from(await blob.arrayBuffer()).toString('latin1');

describe('evidence report', () => {
  it('records column notes on the upload and prints them in the validation findings', async () => {
    const { analyst, assessment } = await scenario();
    const cdsUpload = assessment.uploads.find((u) => u.recordType === 'cds')!;
    expect(cdsUpload.warnings).toEqual([expect.stringMatching(/Column 'analyst' is not a recognised field/)]);
    const model = await buildReportModel(assessment);
    expect(model.uploads[0].warnings).toHaveLength(1);
    const { blob } = await generateReport(analyst, assessment);
    const text = await pdfText(blob);
    expect(text).toContain('Column notes');
    expect(text).toContain("Column 'analyst' is not a recognised field");
  });

  it('contains every section required by the brief (Quantitative Mode)', async () => {
    const { analyst, assessment } = await scenario();
    const text = await pdfText((await generateReport(analyst, assessment)).blob);
    for (const section of [
      '1. Assessment details',
      '2. Imported record summary',
      '3. Data validation findings',
      '4. Data Sufficiency Gate decision',
      '5. Historical dependency tracing',
      '6. Calculation method and version',
      '7. Original and corrected laboratory results',
      '8. Uncertainty analysis',
      '9. Specification comparison',
      '10. Prioritisation and retest recommendation',
      '11. Exceptions',
      '12. Review comments and history',
      '13. Approval',
    ]) {
      expect(text).toContain(section);
    }
    expect(text).toContain('95.9 %');
    expect(text).toContain('PROVENANCE_MISMATCH');
    expect(text).toContain('does not make batch');
  });

  it('prints potency and uncertainty values exactly as entered (precision preserved)', async () => {
    const { analyst, assessment } = await scenario({ form: { originalPotency: '100.0', correctedPotency: '97.50', expandedUncertainty: '0.30' } });
    const text = await pdfText((await generateReport(analyst, assessment)).blob);
    expect(text).toContain('100.0 %');
    expect(text).toContain('97.50 %');
    expect(text).toContain('U = 0.30 %');
  });

  it('describes Risk / Investigation Mode without corrected results', async () => {
    const { analyst, assessment } = await scenario({ form: { approvalStatus: 'pending' } });
    expect(assessment.mode).toBe('risk');
    const text = await pdfText((await generateReport(analyst, assessment)).blob);
    expect(text).toContain('7. Risk / Investigation Mode');
    expect(text).toContain('Evidence missing or insufficient');
    expect(text).not.toContain('7. Original and corrected laboratory results');
  });

  it('gives the same content checksum when regenerated from unchanged stored data', async () => {
    const { analyst, assessment } = await scenario();
    const first = await generateReport(analyst, assessment);
    const second = await generateReport(analyst, await fresh(assessment.id));
    expect(second.ref.contentChecksum).toBe(first.ref.contentChecksum);
    expect(second.ref.reportId).not.toBe(first.ref.reportId);
  });

  it('stores the PDF in Firestore with its reference, or reports the error and still returns the PDF', async () => {
    const { repo, analyst, assessment } = await scenario();
    const stored = await generateReport(analyst, assessment);
    expect(stored.ref).toMatchObject({ fileId: expect.stringMatching(/^file_/), storageError: null });
    expect((await fresh(assessment.id)).reports.map((r) => r.reportId)).toContain(stored.ref.reportId);
    const loaded = await loadFile(stored.ref.fileId!);
    const bytes = new Uint8Array(await loaded.blob.arrayBuffer());
    expect(Buffer.from(bytes.slice(0, 5)).toString('latin1')).toBe('%PDF-');
    expect(bytes).toEqual(new Uint8Array(await stored.blob.arrayBuffer()));
    expect(loaded.file).toMatchObject({ kind: 'pdf', contentType: 'application/pdf', assessmentId: assessment.id, fileName: stored.ref.fileName });

    const failing: Repo = Object.assign(Object.create(Object.getPrototypeOf(repo)), repo, {
      setMany: (col: string, items: { id: string; data: object }[]) =>
        col === 'storedFileChunks' ? Promise.reject(new Error('quota exceeded')) : repo.setMany(col, items),
    });
    setRepo(failing);
    const unstored = await generateReport(analyst, await fresh(assessment.id));
    expect(unstored.ref).toMatchObject({ fileId: null, storageError: 'quota exceeded' });
    expect(unstored.blob.size).toBeGreaterThan(1000);
    setRepo(repo);
  });

  it('prints approval details and the signature meaning after sign-off, and lists manual quarantines', async () => {
    const { analyst, reviewer, assessment } = await scenario();
    const manual = await addManualRecord(
      analyst,
      assessment,
      'lims',
      { fields: { sample_id: 'S-999', batch_id: 'B-999', product: 'P', spec_version: 'V', spec_low: '98', spec_high: '102', spec_unit: '%' }, variables: {} },
      await listRecords(assessment.id),
    );
    await quarantineRecord(analyst, assessment, manual, 'Entered in error (test)');
    await runAssessment(analyst, await fresh(assessment.id), await listRecords(assessment.id), await listMethods());
    await generateReport(analyst, await fresh(assessment.id));
    const a = await fresh(assessment.id);
    await submitForReview(analyst, a, 'ok', await computeInputHash(buildEngineInput(a, await listRecords(a.id), await listMethods())));
    await approveAssessment(reviewer, await fresh(a.id), PASSWORD, '');
    const text = await pdfText((await generateReport(analyst, await fresh(a.id))).blob);
    expect(text).toContain('Signed off by');
    expect(text).toContain(reviewer.name);
    expect(text).toContain('Signature meaning: I have reviewed');
    expect(text).toContain('Manual entry');
    // PDF text strings escape parentheses: "(test)" is stored as "\(test\)".
    expect(text).toContain('Quarantined by analyst: Entered in error \\(test\\)');
  });

  it('can only be generated by the analyst who prepared the assessment, after a run', async () => {
    const { reviewer, analyst, assessment } = await scenario({ run: false });
    await expect(generateReport(reviewer, assessment)).rejects.toThrow(/Analyst/);
    await expect(generateReport(analyst, assessment)).rejects.toThrow(/Run the assessment/);
    expect(CDS_CSV).toContain('analyst');
    await importText(analyst, assessment.id, 'cds', 'test_id\nX', 'bad.csv').catch(() => undefined);
  });
});
