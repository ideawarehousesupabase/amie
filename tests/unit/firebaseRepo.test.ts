import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/firebase', () => ({ getFirebase: () => ({ db: { name: 'db' }, storage: { name: 'storage' } }) }));

vi.mock('firebase/firestore', () => {
  class Timestamp {
    constructor(private readonly ms: number) {}
    toDate() {
      return new Date(this.ms);
    }
  }
  return {
    Timestamp,
    arrayUnion: vi.fn((item: unknown) => ({ arrayUnion: item })),
    collection: vi.fn((_db: unknown, col: string) => ({ col })),
    doc: vi.fn((_db: unknown, col: string, id: string) => ({ path: `${col}/${id}` })),
    getDoc: vi.fn(),
    getDocs: vi.fn(),
    limit: vi.fn((n: number) => ({ limit: n })),
    orderBy: vi.fn((f: string, d: string) => ({ orderBy: f, d })),
    query: vi.fn((...parts: unknown[]) => ({ parts })),
    runTransaction: vi.fn(),
    serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
    setDoc: vi.fn(),
    updateDoc: vi.fn(),
    where: vi.fn((f: string, op: string, v: unknown) => ({ where: [f, op, v] })),
    writeBatch: vi.fn(),
  };
});

vi.mock('firebase/storage', () => ({
  ref: vi.fn((_s: unknown, path: string) => ({ path })),
  uploadBytes: vi.fn(),
  getDownloadURL: vi.fn(),
}));

const firestore = await import('firebase/firestore');
const storage = await import('firebase/storage');
const { FirebaseRepo } = await import('../../src/data/firebaseRepo');
const { PersistenceError } = await import('../../src/data/repo');

const snap = (data: unknown) => ({ exists: () => data !== null, data: () => data });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

describe('FirebaseRepo', () => {
  it('converts Firestore Timestamps to ISO strings at any depth', async () => {
    const T = firestore.Timestamp as unknown as new (ms: number) => unknown;
    vi.mocked(firestore.getDoc).mockResolvedValue(snap({ a: 1, t: new T(0), nested: { t: new T(1000) }, list: [new T(2000)] }) as never);
    expect(await new FirebaseRepo().get('c', 'id')).toEqual({
      a: 1,
      t: '1970-01-01T00:00:00.000Z',
      nested: { t: '1970-01-01T00:00:01.000Z' },
      list: ['1970-01-01T00:00:02.000Z'],
    });
  });

  it('returns null for a missing document', async () => {
    vi.mocked(firestore.getDoc).mockResolvedValue(snap(null) as never);
    expect(await new FirebaseRepo().get('c', 'x')).toBeNull();
  });

  it('adds an authoritative server timestamp on insert and strips undefined values', async () => {
    vi.mocked(firestore.setDoc).mockResolvedValue(undefined as never);
    await new FirebaseRepo().insert('auditLogs', 'a1', { x: 1, y: undefined }, { serverTime: true });
    expect(firestore.setDoc).toHaveBeenCalledWith({ path: 'auditLogs/a1' }, { x: 1, serverTime: 'SERVER_TIMESTAMP' });
  });

  it('creates a document only when the id is free (transaction)', async () => {
    for (const exists of [false, true]) {
      const set = vi.fn();
      vi.mocked(firestore.runTransaction).mockImplementation(async (_db, fn) =>
        (fn as (tx: unknown) => Promise<boolean>)({ get: async () => ({ exists: () => exists }), set }),
      );
      expect(await new FirebaseRepo().createIfAbsent('users', 'u1', { a: 1 })).toBe(!exists);
      expect(set).toHaveBeenCalledTimes(exists ? 0 : 1);
    }
  });

  it('queries with equality filters, lists and orders', async () => {
    vi.mocked(firestore.getDocs).mockResolvedValue({ docs: [{ data: () => ({ id: 'a' }) }, { data: () => ({ id: 'b' }) }] } as never);
    const repo = new FirebaseRepo();
    expect(await repo.whereEq('records', [['assessmentId', 'A1'], ['status', 'accepted']])).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(firestore.where).toHaveBeenCalledWith('assessmentId', '==', 'A1');
    expect(firestore.where).toHaveBeenCalledWith('status', '==', 'accepted');
    expect(await repo.all('x')).toHaveLength(2);
    await repo.recent('auditLogs', 'timestamp', 50);
    expect(firestore.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
    expect(firestore.limit).toHaveBeenCalledWith(50);
  });

  it('writes in batches of at most 400 documents', async () => {
    const batches: number[] = [];
    vi.mocked(firestore.writeBatch).mockImplementation(() => {
      let n = 0;
      return { set: () => n++, commit: async () => void batches.push(n) } as never;
    });
    await new FirebaseRepo().setMany('c', Array.from({ length: 900 }, (_, i) => ({ id: `d${i}`, data: { i } })));
    expect(batches).toEqual([400, 400, 100]);
  });

  it('does not time out a large write whose batches each complete in time', async () => {
    vi.useFakeTimers();
    vi.mocked(firestore.writeBatch).mockImplementation(
      () => ({ set: vi.fn(), commit: () => new Promise((resolve) => setTimeout(resolve, 15000)) }) as never,
    );
    const outcome = new FirebaseRepo()
      .setMany('c', Array.from({ length: 900 }, (_, i) => ({ id: `d${i}`, data: { i } })))
      .then(
        () => 'saved',
        (e: Error) => e.message,
      );
    await vi.advanceTimersByTimeAsync(46000);
    expect(await outcome).toBe('saved');
  });

  it('reports a clear error when Firebase does not respond', async () => {
    vi.useFakeTimers();
    vi.mocked(firestore.getDoc).mockReturnValue(new Promise(() => undefined) as never);
    const outcome = new FirebaseRepo().get('c', 'x').catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(26000);
    const error = await outcome;
    expect(error).toBeInstanceOf(PersistenceError);
    expect((error as Error).message).toMatch(/did not respond/);
  });

  it.each([
    [{ code: 'permission-denied', message: 'Missing or insufficient permissions.' }, /permission denied/],
    [{ code: 'storage/unauthorized', message: 'User does not have permission.' }, /permission denied/],
    [{ code: 'unavailable', message: 'offline' }, /unreachable/],
    [{ code: 'invalid-argument', message: 'API key not valid. Please pass a valid API key.' }, /API key in \.env is not valid/],
    [{ code: 'storage/unknown', message: 'bucket does not exist' }, /Storage is not available/],
    [
      { code: 'storage/unknown', status_: 404, message: 'Firebase Storage: An unknown error occurred, please check the error payload for server response.' },
      /Firebase Storage is not enabled for this project \(bucket not found\)\. Enable Storage in the Firebase console\./,
    ],
    [{ message: 'boom' }, /Could not save to c: boom/],
  ])('maps Firebase error %o to a readable message', async (err, expected) => {
    vi.mocked(firestore.setDoc).mockRejectedValue(err as never);
    await expect(new FirebaseRepo().set('c', 'x', {})).rejects.toThrow(expected);
  });

  it('updates fields and appends to arrays', async () => {
    vi.mocked(firestore.updateDoc).mockResolvedValue(undefined as never);
    const repo = new FirebaseRepo();
    await repo.update('assessments', 'A1', { status: 'draft', skip: undefined });
    expect(firestore.updateDoc).toHaveBeenLastCalledWith({ path: 'assessments/A1' }, { status: 'draft' });
    await repo.appendToArray('assessments', 'A1', 'uploads', { f: 1 }, { updatedAt: 't' });
    expect(firestore.updateDoc).toHaveBeenLastCalledWith({ path: 'assessments/A1' }, { uploads: { arrayUnion: { f: 1 } }, updatedAt: 't' });
  });

  it('uploads files to Storage with their content type and returns the download URL', async () => {
    vi.mocked(storage.uploadBytes).mockResolvedValue({} as never);
    vi.mocked(storage.getDownloadURL).mockResolvedValue('https://files.test/x.csv');
    const blob = new Blob(['a,b']);
    expect(await new FirebaseRepo().putFile('amie/x.csv', blob, 'text/csv')).toEqual({ path: 'amie/x.csv', url: 'https://files.test/x.csv' });
    expect(storage.uploadBytes).toHaveBeenCalledWith({ path: 'amie/x.csv' }, blob, { contentType: 'text/csv' });
  });
});
