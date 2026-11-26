import { deleteDoc, doc } from 'firebase/firestore';
import { deleteObject, ref } from 'firebase/storage';
import { afterAll, describe, expect, it } from 'vitest';
import { FirebaseRepo } from '../../src/data/firebaseRepo';
import { getFirebase } from '../../src/lib/firebase';

/**
 * Opt-in smoke test against the Firebase project configured in .env
 * (`npm run test:live`). It exercises every repository operation the app uses
 * on the app's own collections and Storage paths, using clearly marked probe
 * documents (no accounts, no credentials, no personal data), then deletes them.
 * Probe documents are shaped so the app never lists them even if cleanup fails.
 */
const LIVE = import.meta.env.MODE === 'live';
const PROBE = `amie-live-probe-${Date.now().toString(36)}`;
const created: { col: string; id: string }[] = [];
const files: string[] = [];

describe.skipIf(!LIVE)('live Firebase project', () => {
  const repo = new FirebaseRepo();
  const track = (col: string, id: string) => created.push({ col, id });

  afterAll(async () => {
    const { db, storage } = getFirebase();
    const failures: string[] = [];
    for (const c of created) await deleteDoc(doc(db, c.col, c.id)).catch((e: Error) => failures.push(`${c.col}/${c.id}: ${e.message}`));
    for (const f of files) await deleteObject(ref(storage, f)).catch((e: Error) => failures.push(`${f}: ${e.message}`));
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

  it('stores CSV and PDF files in Storage and returns download URLs', async () => {
    for (const [name, type, body] of [
      ['probe.csv', 'text/csv', 'a,b\n1,2\n'],
      ['probe.pdf', 'application/pdf', '%PDF-1.3 probe'],
    ] as const) {
      const path = `amie/assessments/${PROBE}/${name.endsWith('.csv') ? 'uploads' : 'reports'}/${name}`;
      files.push(path);
      const stored = await repo.putFile(path, new Blob([body], { type }), type);
      expect(stored.url).toMatch(/^https:\/\//);
      expect(await (await fetch(stored.url)).text()).toBe(body);
    }
  });
});
