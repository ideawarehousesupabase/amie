import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_TEST_MODE, getRepo, setRepo } from '../../src/data';
import { FirebaseRepo } from '../../src/data/firebaseRepo';
import { LocalRepo } from '../../src/data/localRepo';
import { plain } from '../../src/data/repo';
import { AppError, errorMessage, formatDate, formatDateTime, fromBase64, randomCode, sha256Hex, toBase64, uuid } from '../../src/lib/util';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('lib/util', () => {
  it('hashes with SHA-256 (known vector)', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(new Uint8Array([97, 98, 99]))).toBe(await sha256Hex('abc'));
  });

  it('round-trips base64 and generates ids', () => {
    const bytes = new Uint8Array([0, 1, 127, 128, 255]);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    expect(uuid()).toMatch(/^[0-9a-f-]{32,36}$/);
    expect(randomCode(12)).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
  });

  it('falls back to random bytes when randomUUID is unavailable', () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    expect(uuid()).toMatch(/^[0-9a-f]{32}$/);
    Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
  });

  it('formats dates and errors', () => {
    expect(formatDate('2025-03-14T10:22:00.000Z')).toBe(formatDateTime('2025-03-14T10:22:00.000Z'));
    expect(formatDate('2025-03-14')).toBe('14 Mar 2025');
    expect(formatDate(null)).toBe('-');
    expect(formatDateTime('not a date')).toBe('not a date');
    expect(formatDateTime('')).toBe('-');
    expect(formatDateTime('2025-03-14T10:22:00.000Z')).toMatch(/2025/);
    expect(errorMessage(new AppError('x'))).toBe('x');
    expect(errorMessage('plain')).toBe('plain');
  });
});

describe('Firebase configuration (lib/firebase)', () => {
  it('reads every value from VITE_FIREBASE_* environment variables', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'key-1');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'project-1');
    vi.stubEnv('VITE_FIREBASE_STORAGE_BUCKET', 'bucket-1');
    const mod = await import('../../src/lib/firebase');
    expect(mod.firebaseConfig).toMatchObject({ apiKey: 'key-1', projectId: 'project-1', storageBucket: 'bucket-1' });
    expect(mod.missingFirebaseEnv).toEqual([]);
  });

  it('lists missing variables and refuses to initialise', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '');
    const mod = await import('../../src/lib/firebase');
    expect(mod.missingFirebaseEnv).toEqual(['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_APP_ID']);
    expect(() => mod.getFirebase()).toThrow(/Missing: VITE_FIREBASE_API_KEY, VITE_FIREBASE_APP_ID/);
  });

  it('has no Firebase values hard-coded in the source', async () => {
    const { readFileSync, readdirSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else files.push(p);
      }
    };
    walk('src');
    const source = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(source).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(source).not.toMatch(/firebaseapp\.com|firebasestorage\.app|appspot\.com/);
  });
});

describe('data layer', () => {
  it('uses Firebase by default and allows a test repository to be injected', () => {
    expect(LOCAL_TEST_MODE).toBe(false);
    const local = new LocalRepo();
    setRepo(local);
    expect(getRepo()).toBe(local);
    expect(new FirebaseRepo().kind).toBe('firebase');
  });

  it('plain() strips undefined values and class instances', () => {
    expect(plain({ a: 1, b: undefined, d: new Date(0), n: NaN })).toEqual({ a: 1, d: '1970-01-01T00:00:00.000Z', n: null });
  });

  it('LocalRepo implements the repository contract', async () => {
    const repo = new LocalRepo();
    await repo.set('c', '1', { id: '1', v: 1, t: '2025-01-02' });
    await repo.insert('c', '2', { id: '2', v: 2, t: '2025-01-03' }, { serverTime: true });
    expect((await repo.get<Record<string, unknown>>('c', '2'))?.serverTime).toMatch(/^\d{4}-/);
    expect(await repo.get('c', 'missing')).toBeNull();
    await repo.update('c', '1', { v: 10 });
    expect(await repo.get('c', '1')).toMatchObject({ v: 10, t: '2025-01-02' });
    await expect(repo.update('c', 'missing', {})).rejects.toThrow(/No document/);
    expect(await repo.createIfAbsent('c', '1', {})).toBe(false);
    expect(await repo.createIfAbsent('c', '3', { id: '3', v: 2 })).toBe(true);
    expect((await repo.whereEq<{ id: string }>('c', [['v', 2]])).map((d) => d.id).sort()).toEqual(['2', '3']);
    expect(await repo.all('c')).toHaveLength(3);
    expect((await repo.recent<{ id: string }>('c', 't', 1)).map((d) => d.id)).toEqual(['2']);
    await repo.setMany('c', [{ id: '4', data: { id: '4' } }]);
    await repo.appendToArray('c', '4', 'list', { a: 1 }, { flag: true });
    await repo.appendToArray('c', '4', 'list', { a: 2 });
    expect(await repo.get('c', '4')).toEqual({ id: '4', list: [{ a: 1 }, { a: 2 }], flag: true });
    await expect(repo.appendToArray('c', 'none', 'list', {})).rejects.toThrow(/No document/);
    expect(await repo.putFile('amie/x.csv', new Blob(['a']), 'text/csv')).toEqual({ path: 'amie/x.csv', url: 'local-file://amie/x.csv' });
  });

  it('returns copies, so callers cannot mutate stored documents', async () => {
    const repo = new LocalRepo();
    const doc = { id: '1', nested: { v: 1 } };
    await repo.set('c', '1', doc);
    doc.nested.v = 99;
    const read = await repo.get<typeof doc>('c', '1');
    read!.nested.v = 42;
    expect((await repo.get<typeof doc>('c', '1'))!.nested.v).toBe(1);
  });

  it('persists to and restores from localStorage when a key is given', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    const a = new LocalRepo('amie.test.db');
    await a.set('assessments', 'A1', { id: 'A1' });
    const b = new LocalRepo('amie.test.db');
    expect(await b.get('assessments', 'A1')).toEqual({ id: 'A1' });
    store.set('broken', '{not json');
    expect(await new LocalRepo('broken').all('assessments')).toEqual([]);
    vi.unstubAllGlobals();
  });
});
