// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerUser } from '../../src/services/auth';
import { useSession } from '../../src/state/session';
import { currentPath, renderApp, screen, waitFor } from '../helpers/render';
import { PASSWORD, freshRepo } from '../helpers/scenario';

beforeEach(() => {
  freshRepo();
});

describe('authentication screens', () => {
  it('redirects signed-out users to sign-in and back to the page they asked for', async () => {
    await registerUser({ name: 'Ana', email: 'ana@lab.test', password: PASSWORD, confirmPassword: PASSWORD, role: 'analyst' });
    const { user } = renderApp('/methods');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(currentPath()).toBe('/login');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your email address and password.');
    await user.type(screen.getByLabelText('Email address'), 'ana@lab.test');
    await user.type(screen.getByLabelText('Password'), 'wrong-password-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Incorrect email address or password.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Calculation methods' })).toBeInTheDocument();
    expect(currentPath()).toBe('/methods');
  });

  it('validates registration, prevents duplicates and signs the new user in', async () => {
    await registerUser({ name: 'Ana', email: 'ana@lab.test', password: PASSWORD, confirmPassword: PASSWORD, role: 'analyst' });
    const { user } = renderApp('/register');
    await user.click(await screen.findByRole('button', { name: 'Create account' }));
    for (const message of ['Enter your full name.', 'Enter your email address.', 'Select your assigned role.', 'Choose a password.']) {
      expect(screen.getByText(message)).toBeInTheDocument();
    }
    await user.type(screen.getByLabelText(/Full name/), 'Rob Reviewer');
    await user.type(screen.getByLabelText(/Email address/), 'ANA@lab.test');
    await user.selectOptions(screen.getByLabelText(/Assigned role/), 'reviewer');
    await user.type(screen.getByLabelText(/^Password/), PASSWORD);
    await user.type(screen.getByLabelText(/Confirm password/), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('An account with this email address already exists.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Email address/));
    await user.type(screen.getByLabelText(/Email address/), 'rob@lab.test');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('link', { name: /Review queue/ })).toBeInTheDocument();
    expect(screen.getByText('Rob Reviewer')).toBeInTheDocument();
    expect(screen.getByText(/Reviewer \/ Approver · rob@lab.test/)).toBeInTheDocument();
  });

  it('keeps the session after a reload and signs out', async () => {
    const ana = await registerUser({ name: 'Ana', email: 'ana@lab.test', password: PASSWORD, confirmPassword: PASSWORD, role: 'analyst' });
    const first = renderApp('/', ana);
    expect(await screen.findByRole('heading', { name: 'Assessments' })).toBeInTheDocument();
    first.unmount();
    const { user } = renderApp('/');
    expect(await screen.findByRole('button', { name: 'New assessment' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(localStorage.getItem('amie.session')).toBeNull();
  });

  it('sends signed-in users away from the sign-in and registration pages', async () => {
    const ana = await registerUser({ name: 'Ana', email: 'ana@lab.test', password: PASSWORD, confirmPassword: PASSWORD, role: 'analyst' });
    renderApp('/register', ana);
    expect(await screen.findByRole('heading', { name: 'Assessments' })).toBeInTheDocument();
    expect(currentPath()).toBe('/');
  });

  it('shows a clear message when Firebase cannot be reached at start-up', async () => {
    const { setRepo } = await import('../../src/data');
    const { LocalRepo } = await import('../../src/data/localRepo');
    const broken = new LocalRepo();
    broken.get = () => Promise.reject(new Error('Firebase is unreachable while trying to read users.'));
    setRepo(broken);
    localStorage.setItem('amie.session', JSON.stringify({ userId: 'u_x', expiresAt: '2999-01-01T00:00:00.000Z' }));
    renderApp('/');
    expect(await screen.findByText('AMIE could not connect to Firebase')).toBeInTheDocument();
    expect(screen.getByText(/unreachable/)).toBeInTheDocument();
  });

  it('requires the session provider for the session hook', () => {
    const Probe = () => {
      useSession();
      return null;
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() =>
      render(
        <BrowserRouter>
          <Probe />
        </BrowserRouter>,
      ),
    ).toThrow(/inside SessionProvider/);
    vi.restoreAllMocks();
  });
});

describe('configuration check', () => {
  it('shows which Firebase variables are missing instead of the application', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FIREBASE_API_KEY', '');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', '');
    const { default: App } = await import('../../src/App');
    render(
      <BrowserRouter>
        <App />
      </BrowserRouter>,
    );
    expect(screen.getByText('Firebase configuration missing')).toBeInTheDocument();
    expect(screen.getByText('VITE_FIREBASE_API_KEY')).toBeInTheDocument();
    expect(screen.getByText('VITE_FIREBASE_PROJECT_ID')).toBeInTheDocument();
    vi.unstubAllEnvs();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull());
  });
});
