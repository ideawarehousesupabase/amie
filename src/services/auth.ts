import { getRepo } from '../data';
import { AppError, fromBase64, nowIso, sha256Hex, toBase64 } from '../lib/util';
import { logAudit } from './audit';
import { COLLECTIONS, type Role, type SessionUser, type UserDoc } from './types';

/**
 * Custom Firestore-backed accounts (no Firebase Authentication, as specified).
 * Passwords are never stored: a PBKDF2-SHA256 hash with a random per-user salt
 * is kept in the `users` collection and verified in the browser at sign-in.
 */

export const PBKDF2_ITERATIONS = 600_000;
const SESSION_KEY = 'amie.session';
const SESSION_HOURS = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/** Deterministic document id per email, so duplicate registrations collide transactionally. */
export async function userIdForEmail(email: string): Promise<string> {
  return `u_${(await sha256Hex(normalizeEmail(email))).slice(0, 32)}`;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<{ hash: string; salt: string; iterations: number }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { hash: await derive(password, salt, iterations), salt: toBase64(salt), iterations };
}

export async function verifyPassword(password: string, user: Pick<UserDoc, 'passwordHash' | 'passwordSalt' | 'passwordIterations'>): Promise<boolean> {
  const candidate = await derive(password, fromBase64(user.passwordSalt), user.passwordIterations);
  if (candidate.length !== user.passwordHash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) diff |= candidate.charCodeAt(i) ^ user.passwordHash.charCodeAt(i);
  return diff === 0;
}

export interface RegistrationInput {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  role: Role | '';
}

export function validateRegistration(input: RegistrationInput): Partial<Record<keyof RegistrationInput, string>> {
  const errors: Partial<Record<keyof RegistrationInput, string>> = {};
  if (!input.name.trim()) errors.name = 'Enter your full name.';
  else if (input.name.trim().length > 80) errors.name = 'Name must be 80 characters or fewer.';
  if (!input.email.trim()) errors.email = 'Enter your email address.';
  else if (!EMAIL_RE.test(input.email.trim())) errors.email = 'Enter a valid email address, e.g. name@lab.co.uk.';
  if (!input.password) errors.password = 'Choose a password.';
  else if (input.password.length < 8) errors.password = 'Password must be at least 8 characters.';
  else if (!/[A-Za-z]/.test(input.password) || !/\d/.test(input.password)) {
    errors.password = 'Password must contain at least one letter and one number.';
  }
  if (input.confirmPassword !== input.password) errors.confirmPassword = 'Passwords do not match.';
  if (input.role !== 'analyst' && input.role !== 'reviewer') errors.role = 'Select your assigned role.';
  return errors;
}

const toSession = (u: UserDoc): SessionUser => ({ id: u.id, name: u.name, email: u.email, role: u.role });

export async function registerUser(input: RegistrationInput): Promise<SessionUser> {
  const errors = validateRegistration(input);
  if (Object.keys(errors).length) throw new AppError(Object.values(errors)[0]);
  const email = normalizeEmail(input.email);
  const id = await userIdForEmail(email);
  const repo = getRepo();
  if (await repo.get<UserDoc>(COLLECTIONS.users, id)) throw new AppError('An account with this email address already exists.');
  const pw = await hashPassword(input.password);
  const doc: UserDoc = {
    id,
    app: 'amie',
    name: input.name.trim(),
    email,
    role: input.role as Role,
    passwordHash: pw.hash,
    passwordSalt: pw.salt,
    passwordIterations: pw.iterations,
    passwordAlgorithm: 'PBKDF2-SHA256',
    createdAt: nowIso(),
  };
  const created = await repo.createIfAbsent(COLLECTIONS.users, id, doc);
  if (!created) throw new AppError('An account with this email address already exists.');
  const user = toSession(doc);
  await logAudit(user, 'user.registered', `${user.name} registered as ${user.role}`, { entityType: 'user', entityId: id });
  return user;
}

export async function loginUser(email: string, password: string): Promise<SessionUser> {
  if (!email.trim() || !password) throw new AppError('Enter your email address and password.');
  const id = await userIdForEmail(email);
  const doc = await getRepo().get<UserDoc>(COLLECTIONS.users, id);
  const valid = !!doc && doc.app === 'amie' && !!doc.passwordHash && (await verifyPassword(password, doc));
  if (!doc || !valid) {
    await logAudit(null, 'user.login_failed', `Failed sign-in for ${normalizeEmail(email)}`, {
      entityType: 'user',
      entityId: id,
      details: { email: normalizeEmail(email) },
    });
    throw new AppError('Incorrect email address or password.');
  }
  const user = toSession(doc);
  await logAudit(user, 'user.login', `${user.name} signed in`, { entityType: 'user', entityId: id });
  return user;
}

/** Re-verify the signed-in user's password (electronic signature). */
export async function confirmPassword(user: SessionUser, password: string): Promise<boolean> {
  const doc = await getRepo().get<UserDoc>(COLLECTIONS.users, user.id);
  return !!doc && (await verifyPassword(password, doc));
}

interface StoredSession {
  userId: string;
  expiresAt: string;
}

export function saveSession(user: SessionUser): void {
  const session: StoredSession = { userId: user.id, expiresAt: new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString() };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

export async function restoreSession(): Promise<SessionUser | null> {
  let stored: StoredSession | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as StoredSession | null;
  } catch {
    stored = null;
  }
  if (!stored || !stored.userId || new Date(stored.expiresAt).getTime() < Date.now()) {
    clearSession();
    return null;
  }
  const doc = await getRepo().get<UserDoc>(COLLECTIONS.users, stored.userId);
  if (!doc) {
    clearSession();
    return null;
  }
  return toSession(doc);
}

export async function logoutUser(user: SessionUser): Promise<void> {
  clearSession();
  await logAudit(user, 'user.logout', `${user.name} signed out`, { entityType: 'user', entityId: user.id }).catch(() => undefined);
}
