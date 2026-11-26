import { webcrypto } from 'node:crypto';
import { afterEach, vi } from 'vitest';

// Unit and UI tests never contact Firebase (they use the in-memory LocalRepo).
// Provide placeholder configuration so the app's configuration check passes
// even when no .env file is present (e.g. on a CI machine).
const FIREBASE_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;
if (import.meta.env.MODE !== 'live') {
  for (const key of FIREBASE_KEYS) {
    if (!import.meta.env[key]) vi.stubEnv(key, `test-${key.toLowerCase()}`);
  }
}

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

if (typeof window !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });
  if (!window.crypto?.subtle) Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
  if (!URL.createObjectURL) URL.createObjectURL = () => 'blob:amie-test';
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => undefined;
  if (!Blob.prototype.text) {
    Blob.prototype.text = function text(this: Blob): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    };
  }
}
