import { deleteDoc, doc } from 'firebase/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setRepo } from '../../src/data';
import { FirebaseRepo } from '../../src/data/firebaseRepo';
import { getFirebase } from '../../src/lib/firebase';
import { loadFile, saveFile } from '../../src/services/files';
import type { SessionUser } from '../../src/services/types';

/**
 * Opt-in smoke test against the Firebase project configured in .env
 * (`npm run test:live`). It exercises every repository operation the app uses,
 * on the app's own Firestore collections (Firestore only, no Firebase Storage),
 * with clearly marked probe documents (no accounts, credentials or personal
 * data), then deletes them. Probe documents are shaped so the app never lists
 * them even if cleanup fails.
 */
const LIVE = import.meta.env.MODE === 'live';
const PROBE = `amie-live-probe-${Date.now().toString(36)}`;
const created: { col: string; id: string }[] = [];
const probeUser: SessionUser = { id: 'u_live_probe', name: 'Live probe', email: 'probe@amie.test', role: 'analyst' };

describe.skipIf(!LIVE)('live Firebase project (Firestore only)', () => {
  const repo = new FirebaseRepo();
  const track = (col: string, id: string) => created.push({ col, id });

  beforeAll(() => setRepo(repo));

  afterAll(async () => {
    const { db } = getFirebase();
    const failures: string[] = [];
    for (const c of created) await deleteDoc(doc(db, c.col, c.id)).catch((e: Error) => failures.push(`${c.col}/${c.id}: ${e.message}`));
    if (failures.length) console.warn(`Probe cleanup incomplete (rules may forbid deletes):\n${failures.join('\n')}`);
  });

  it('creates documents transactionally and updates them (assessments)', async () => {
    track('assessments', PROBE);
    expect(await repo.createIfAbsent('assessments', PROBE, { id: PROBE, probe: true, uploads: [] })).toBe(true);
    expect(await repo.createIfAbsent('assessments', PROBE, { id: PROBE })).toBe(false);
    await repo.update('assessments', PROBE, { status: 'probe' });
    await repo.appendToArray('assessments', PROBE, 'uploads', { fileName: 'probe.csv' }, { updatedAt: 'now' });
    expect(await repo.get('assessments', PROBE)).toMatchObject({ status: 'probe', uploads: [{ fileName: 'probe.csv' }], updatedAt: 'now' });
  });

  it('appends audit and review entries with a server timestamp', async () => {
    for (const col of ['auditLogs', 'reviewHistory']) {
      track(col, PROBE);
      await repo.insert(col, PROBE, { id: PROBE, probe: true }, { serverTime: true });
      const saved = await repo.get<{ serverTime: string }>(col, PROBE);
      expect(saved?.serverTime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });

  it('writes in batches and queries by equality and order (records, results, methods)', async () => {
    const items = [1, 2, 3].map((i) => ({ id: `${PROBE}-${i}`, data: { id: `${PROBE}-${i}`, runId: PROBE, timestamp: `2000-01-0${i}`, n: i } }));
    for (const col of ['importedRecords', 'calculationResults']) {
      items.forEach((i) => track(col, i.id));
      await repo.setMany(col, items);
      expect((await repo.whereEq<{ n: number }>(col, [['runId', PROBE]])).map((d) => d.n).sort()).toEqual([1, 2, 3]);
    }
    track('calculationMethods', PROBE);
    await repo.set('calculationMethods', PROBE, { probe: true });
    expect(await repo.get('calculationMethods', PROBE)).toEqual({ probe: true });
    expect((await repo.recent('auditLogs', 'timestamp', 1)).length).toBeLessThanOrEqual(1);
  });

  it('stores CSV and PDF files in Firestore and reads them back verified', async () => {
    const csv = 'test_id,result\nT-1,98.4\n'.repeat(20000);
    const pdf = new Uint8Array(400_000).map((_, i) => (i * 7) % 256);
    for (const [kind, contentType, content] of [
      ['csv', 'text/csv', csv],
      ['pdf', 'application/pdf', pdf],
    ] as const) {
      const file = await saveFile(probeUser, { assessmentId: PROBE, kind, fileName: `probe.${kind}`, contentType, content });
      track('storedFiles', file.id);
      for (let i = 0; i < file.chunkCount; i++) track('storedFileChunks', `${file.id}__${String(i).padStart(4, '0')}`);
      expect(file.chunkCount).toBeGreaterThan(1);
      const { blob } = await loadFile(file.id);
      if (kind === 'csv') expect(await blob.text()).toBe(csv);
      else expect(new Uint8Array(await blob.arrayBuffer())).toEqual(pdf);
    }
  });
});
