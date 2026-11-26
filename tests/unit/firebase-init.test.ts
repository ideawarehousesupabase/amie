import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({ name: 'app' })) }));
vi.mock('firebase/firestore', () => ({ initializeFirestore: vi.fn(() => ({ name: 'db' })) }));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({ name: 'storage' })) }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('Firebase initialisation', () => {
  it('initialises the app once from the .env configuration, ignoring undefined fields', async () => {
    const { initializeApp } = await import('firebase/app');
    const { initializeFirestore } = await import('firebase/firestore');
    const { getStorage } = await import('firebase/storage');
    const { getFirebase, firebaseConfig } = await import('../../src/lib/firebase');
    const first = getFirebase();
    const second = getFirebase();
    expect(second).toBe(first);
    expect(first).toEqual({ app: { name: 'app' }, db: { name: 'db' }, storage: { name: 'storage' } });
    expect(initializeApp).toHaveBeenCalledTimes(1);
    expect(initializeApp).toHaveBeenCalledWith(firebaseConfig);
    expect(initializeFirestore).toHaveBeenCalledWith({ name: 'app' }, { ignoreUndefinedProperties: true });
    expect(getStorage).toHaveBeenCalledWith({ name: 'app' });
  });

  it('uses the in-browser store only in the local test mode', async () => {
    vi.stubEnv('MODE', 'localtest');
    const data = await import('../../src/data');
    expect(data.LOCAL_TEST_MODE).toBe(true);
    expect(data.getRepo().kind).toBe('local');
  });

  it('uses Firebase in every other mode', async () => {
    vi.stubEnv('MODE', 'production');
    const data = await import('../../src/data');
    expect(data.LOCAL_TEST_MODE).toBe(false);
    expect(data.getRepo().kind).toBe('firebase');
  });
});
