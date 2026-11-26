import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';
import { expect } from 'vitest';
import App from '../../src/App';
import { saveSession } from '../../src/services/auth';
import type { SessionUser } from '../../src/services/types';

/** Render the real application at `path` (signed in as `as`, if given). */
export function renderApp(path: string, as?: SessionUser) {
  if (as) saveSession(as);
  window.history.pushState({}, '', path);
  const user = userEvent.setup();
  const utils = render(
    <BrowserRouter>
      <App />
    </BrowserRouter>,
  );
  return { user, ...utils };
}

export const toast = async (text: string | RegExp) =>
  waitFor(() => {
    const stack = document.querySelector('.toast-stack') as HTMLElement;
    expect(within(stack).getByText(text)).toBeInTheDocument();
  });

export const currentPath = () => window.location.pathname + window.location.search;

export { screen, waitFor, within };
