import { FirebaseRepo } from './firebaseRepo';
import { LocalRepo } from './localRepo';
import type { Repo } from './repo';

let current: Repo | null = null;

/** True only in the `npm run dev:local` test mode; always false in production builds. */
export const LOCAL_TEST_MODE = import.meta.env.DEV && import.meta.env.MODE === 'localtest';

export function getRepo(): Repo {
  if (!current) current = LOCAL_TEST_MODE ? new LocalRepo('amie.localtest.db') : new FirebaseRepo();
  return current;
}

/** Test hook: replace the repository (e.g. with an in-memory LocalRepo). */
export function setRepo(repo: Repo): void {
  current = repo;
}

export * from './repo';
