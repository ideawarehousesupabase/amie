import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PBKDF2_ITERATIONS,
  clearSession,
  confirmPassword,
  hashPassword,
  loginUser,
  logoutUser,
  normalizeEmail,
  registerUser,
  restoreSession,
  saveSession,
  userIdForEmail,
  validateRegistration,
  type RegistrationInput,
} from '../../src/services/auth';
import { listRecentAudit } from '../../src/services/audit';
import { freshRepo, PASSWORD } from '../helpers/scenario';

const valid = (over: Partial<RegistrationInput> = {}): RegistrationInput => ({
  name: 'Ada Analyst',
  email: 'Ada@Lab.test',
  password: PASSWORD,
  confirmPassword: PASSWORD,
  role: 'analyst',
  ...over,
});

const memoryStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    store,
  };
};

let storage: ReturnType<typeof memoryStorage>;
beforeEach(() => {
  freshRepo();
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
});
afterEach(() => vi.unstubAllGlobals());

describe('registration validation', () => {
  it.each([
    [{ name: ' ' }, 'name', 'Enter your full name.'],
    [{ name: 'x'.repeat(81) }, 'name', 'Name must be 80 characters or fewer.'],
    [{ email: '' }, 'email', 'Enter your email address.'],
    [{ email: 'not-an-email' }, 'email', 'Enter a valid email address, e.g. name@lab.co.uk.'],
    [{ password: '', confirmPassword: '' }, 'password', 'Choose a password.'],
    [{ password: 'Ab1', confirmPassword: 'Ab1' }, 'password', 'Password must be at least 8 characters.'],
    [{ password: 'abcdefgh', confirmPassword: 'abcdefgh' }, 'password', 'Password must contain at least one letter and one number.'],
    [{ confirmPassword: 'different1' }, 'confirmPassword', 'Passwords do not match.'],
    [{ role: '' as const }, 'role', 'Select your assigned role.'],
  ])('%o -> %s error', (over, field, message) => {
    expect(validateRegistration(valid(over))[field as keyof RegistrationInput]).toBe(message);
  });

  it('accepts a complete registration', () => {
    expect(validateRegistration(valid())).toEqual({});
  });
});

describe('accounts in the Firestore users collection', () => {
  it('stores a salted PBKDF2 hash, never the password, under a deterministic id', async () => {
    const user = await registerUser(valid());
    expect(user).toMatchObject({ name: 'Ada Analyst', email: 'ada@lab.test', role: 'analyst' });
    expect(user.id).toBe(await userIdForEmail(' ADA@lab.test '));
    const { getRepo } = await import('../../src/data');
    const doc = await getRepo().get<Record<string, unknown>>('users', user.id);
    expect(doc).toMatchObject({ app: 'amie', passwordAlgorithm: 'PBKDF2-SHA256', passwordIterations: PBKDF2_ITERATIONS });
    expect(JSON.stringify(doc)).not.toContain(PASSWORD);
    expect(String(doc!.passwordSalt)).toHaveLength(24);
  });

  it('rejects invalid input and duplicate emails (case and spacing ignored)', async () => {
    await expect(registerUser(valid({ email: 'bad' }))).rejects.toThrow('Enter a valid email address');
    await registerUser(valid());
    await expect(registerUser(valid({ email: '  ADA@LAB.TEST ', role: 'reviewer' }))).rejects.toThrow(/already exists/);
  });

  it('signs in with the correct password only, without revealing which part was wrong', async () => {
    const user = await registerUser(valid());
    expect(await loginUser('ada@lab.test', PASSWORD)).toEqual(user);
    await expect(loginUser('ada@lab.test', 'wrong-pass1')).rejects.toThrow('Incorrect email address or password.');
    await expect(loginUser('nobody@lab.test', PASSWORD)).rejects.toThrow('Incorrect email address or password.');
    await expect(loginUser(' ', '')).rejects.toThrow('Enter your email address and password.');
    const actions = (await listRecentAudit(20)).map((e) => e.action);
    expect(actions.filter((a) => a === 'user.login_failed')).toHaveLength(2);
    expect(actions).toContain('user.login');
    expect(actions).toContain('user.registered');
  });

  it('hashes with a random salt and verifies passwords', async () => {
    const { verifyPassword } = await import('../../src/services/auth');
    const a = await hashPassword('secret-1', 1000);
    const b = await hashPassword('secret-1', 1000);
    expect(a.hash).not.toBe(b.hash);
    const stored = { passwordHash: a.hash, passwordSalt: a.salt, passwordIterations: a.iterations };
    expect(await verifyPassword('secret-1', stored)).toBe(true);
    expect(await verifyPassword('secret-2', stored)).toBe(false);
    expect(await verifyPassword('secret-1', { ...stored, passwordHash: 'short' })).toBe(false);
  });

  it('re-verifies the password for electronic signatures', async () => {
    const user = await registerUser(valid());
    expect(await confirmPassword(user, PASSWORD)).toBe(true);
    expect(await confirmPassword(user, 'nope-1234')).toBe(false);
    expect(await confirmPassword({ ...user, id: 'u_missing' }, PASSWORD)).toBe(false);
  });

  it('normalises emails', () => {
    expect(normalizeEmail('  A@B.C ')).toBe('a@b.c');
  });
});

describe('sessions', () => {
  it('survives a reload and ends on logout (audited)', async () => {
    const user = await registerUser(valid());
    saveSession(user);
    expect(await restoreSession()).toEqual(user);
    await logoutUser(user);
    expect(storage.store.size).toBe(0);
    expect(await restoreSession()).toBeNull();
    expect((await listRecentAudit(5)).map((e) => e.action)).toContain('user.logout');
  });

  it('clears expired, malformed or orphaned sessions', async () => {
    const user = await registerUser(valid());
    storage.setItem('amie.session', JSON.stringify({ userId: user.id, expiresAt: '2000-01-01T00:00:00.000Z' }));
    expect(await restoreSession()).toBeNull();
    expect(storage.store.has('amie.session')).toBe(false);
    storage.setItem('amie.session', '{oops');
    expect(await restoreSession()).toBeNull();
    storage.setItem('amie.session', JSON.stringify({ userId: 'u_deleted', expiresAt: '2999-01-01T00:00:00.000Z' }));
    expect(await restoreSession()).toBeNull();
    clearSession();
    expect(storage.store.size).toBe(0);
  });
});
