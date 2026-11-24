/**
 * Persistence interface used by the services. The production implementation
 * is Firebase (Firestore + Storage). An in-memory implementation exists only
 * for automated tests and the `npm run dev:local` test mode.
 */

export type EqFilter = [field: string, value: unknown];

export interface StoredFile {
  path: string;
  url: string;
}

export interface Repo {
  readonly kind: 'firebase' | 'local';
  get<T>(collection: string, id: string): Promise<T | null>;
  /** Create or replace a document. */
  set(collection: string, id: string, data: object): Promise<void>;
  /** Create a new document; `serverTime` adds an authoritative server timestamp. */
  insert(collection: string, id: string, data: object, opts?: { serverTime?: boolean }): Promise<void>;
  /** Shallow update of top-level fields. */
  update(collection: string, id: string, patch: object): Promise<void>;
  /** Create only when the id is free (transactional). Returns false if it exists. */
  createIfAbsent(collection: string, id: string, data: object): Promise<boolean>;
  whereEq<T>(collection: string, filters: EqFilter[]): Promise<T[]>;
  all<T>(collection: string): Promise<T[]>;
  recent<T>(collection: string, orderField: string, max: number): Promise<T[]>;
  setMany(collection: string, items: { id: string; data: object }[]): Promise<void>;
  /** Append an item to an array field and apply `extra` top-level fields. */
  appendToArray(collection: string, id: string, field: string, item: object, extra?: object): Promise<void>;
  putFile(path: string, data: Blob, contentType: string): Promise<StoredFile>;
}

export class PersistenceError extends Error {}

/** Strip undefined values and class instances so documents are plain data. */
export function plain<T>(data: T): T {
  return JSON.parse(JSON.stringify(data)) as T;
}
