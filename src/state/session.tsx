import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { loginUser, logoutUser, registerUser, restoreSession, saveSession, type RegistrationInput } from '../services/auth';
import type { SessionUser } from '../services/types';
import { errorMessage } from '../lib/util';

interface SessionContextValue {
  user: SessionUser | null;
  ready: boolean;
  startupError: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (input: RegistrationInput) => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [startupError, setStartupError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch((e) => {
        if (!cancelled) setStartupError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const u = await loginUser(email, password);
    saveSession(u);
    setUser(u);
  }, []);

  const register = useCallback(async (input: RegistrationInput) => {
    const u = await registerUser(input);
    saveSession(u);
    setUser(u);
  }, []);

  const logout = useCallback(async () => {
    if (user) await logoutUser(user);
    setUser(null);
  }, [user]);

  const value = useMemo(() => ({ user, ready, startupError, login, register, logout }), [user, ready, startupError, login, register, logout]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

/** Signed-in user (only use below the authentication guard). */
export function useUser(): SessionUser {
  const { user } = useSession();
  if (!user) throw new Error('No signed-in user');
  return user;
}
