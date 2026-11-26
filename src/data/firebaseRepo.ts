import {
  Timestamp,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { getFirebase } from '../lib/firebase';
import { PersistenceError, plain, type EqFilter, type Repo, type StoredFile } from './repo';

const TIMEOUT_MS = 25000;
const BATCH_SIZE = 400;

function fromFirestore(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(fromFirestore);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = fromFirestore(v);
    return out;
  }
  return value;
}

function friendly(error: unknown, action: string): PersistenceError {
  const code = (error as { code?: string })?.code ?? '';
  const msg = (error as { message?: string })?.message ?? String(error);
  if (code.includes('permission-denied') || code.includes('unauthorized')) {
    return new PersistenceError(`Firebase refused to ${action} (permission denied). Check the Firestore/Storage security rules for this project.`);
  }
  if (code.includes('unavailable')) return new PersistenceError(`Firebase is unreachable while trying to ${action}. Check your internet connection.`);
  if (code.includes('invalid-api-key') || /API key not valid/i.test(msg)) {
    return new PersistenceError('The Firebase API key in .env is not valid.');
  }
  const status = (error as { status_?: number; status?: number })?.status_ ?? (error as { status?: number })?.status;
  if (code.startsWith('storage/') && status === 404 && code !== 'storage/object-not-found') {
    return new PersistenceError('Firebase Storage is not enabled for this project (bucket not found). Enable Storage in the Firebase console.');
  }
  if (code.includes('storage/') && /bucket/i.test(msg)) {
    return new PersistenceError(`Firebase Storage is not available for this project (${msg}).`);
  }
  return new PersistenceError(`Could not ${action}: ${msg}`);
}

async function guarded<T>(action: string, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new PersistenceError(`Firebase did not respond while trying to ${action}. Check your connection and try again.`)),
      TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([run(), timeout]);
  } catch (e) {
    if (e instanceof PersistenceError) throw e;
    throw friendly(e, action);
  } finally {
    clearTimeout(timer);
  }
}

export class FirebaseRepo implements Repo {
  readonly kind = 'firebase' as const;

  private get db() {
    return getFirebase().db;
  }

  get<T>(col: string, id: string): Promise<T | null> {
    return guarded(`read ${col}`, async () => {
      const snap = await getDoc(doc(this.db, col, id));
      return snap.exists() ? (fromFirestore(snap.data()) as T) : null;
    });
  }

  set(col: string, id: string, data: object): Promise<void> {
    return guarded(`save to ${col}`, () => setDoc(doc(this.db, col, id), plain(data)));
  }

  insert(col: string, id: string, data: object, opts?: { serverTime?: boolean }): Promise<void> {
    const payload: Record<string, unknown> = plain(data) as Record<string, unknown>;
    if (opts?.serverTime) payload.serverTime = serverTimestamp();
    return guarded(`save to ${col}`, () => setDoc(doc(this.db, col, id), payload));
  }

  update(col: string, id: string, patch: object): Promise<void> {
    return guarded(`update ${col}`, () => updateDoc(doc(this.db, col, id), plain(patch) as Record<string, unknown>));
  }

  createIfAbsent(col: string, id: string, data: object): Promise<boolean> {
    return guarded(`create in ${col}`, () =>
      runTransaction(this.db, async (tx) => {
        const target = doc(this.db, col, id);
        const snap = await tx.get(target);
        if (snap.exists()) return false;
        tx.set(target, plain(data));
        return true;
      }),
    );
  }

  whereEq<T>(col: string, filters: EqFilter[]): Promise<T[]> {
    return guarded(`read ${col}`, async () => {
      const q = query(collection(this.db, col), ...filters.map(([f, v]) => where(f, '==', v)));
      const snap = await getDocs(q);
      return snap.docs.map((d) => fromFirestore(d.data()) as T);
    });
  }

  all<T>(col: string): Promise<T[]> {
    return guarded(`read ${col}`, async () => {
      const snap = await getDocs(collection(this.db, col));
      return snap.docs.map((d) => fromFirestore(d.data()) as T);
    });
  }

  recent<T>(col: string, orderField: string, max: number): Promise<T[]> {
    return guarded(`read ${col}`, async () => {
      const snap = await getDocs(query(collection(this.db, col), orderBy(orderField, 'desc'), limit(max)));
      return snap.docs.map((d) => fromFirestore(d.data()) as T);
    });
  }

  /** Batched writes; the response timeout applies to each batch, so large imports are not cut off. */
  async setMany(col: string, items: { id: string; data: object }[]): Promise<void> {
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const chunk = items.slice(i, i + BATCH_SIZE);
      await guarded(`save to ${col}`, () => {
        const batch = writeBatch(this.db);
        for (const item of chunk) batch.set(doc(this.db, col, item.id), plain(item.data));
        return batch.commit();
      });
    }
  }

  appendToArray(col: string, id: string, field: string, item: object, extra?: object): Promise<void> {
    return guarded(`update ${col}`, () =>
      updateDoc(doc(this.db, col, id), { [field]: arrayUnion(plain(item)), ...(extra ? plain(extra) : {}) }),
    );
  }

  putFile(path: string, data: Blob, contentType: string): Promise<StoredFile> {
    return guarded('upload the file to Firebase Storage', async () => {
      const target = ref(getFirebase().storage, path);
      await uploadBytes(target, data, { contentType });
      return { path, url: await getDownloadURL(target) };
    });
  }
}
