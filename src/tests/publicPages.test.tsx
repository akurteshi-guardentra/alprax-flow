import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { showLanguage } from '@/lib/language';
import DeleteAccount from '@/pages/DeleteAccount';
import Help from '@/pages/Help';
import Privacy from '@/pages/Privacy';

const Where = () => { const { pathname, search } = useLocation(); return <p>{`at ${pathname}${search}`}</p>; };
const open = (path: string) => render(
  <MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/privacy" element={<Privacy />} /><Route path="/delete-account" element={<DeleteAccount />} /><Route path="/help" element={<Help />} />
    <Route path="*" element={<Where />} />
  </Routes></MemoryRouter>);
afterEach(async () => { cleanup(); auth.user = null; vi.unstubAllEnvs(); await showLanguage('en'); });

describe('pages the app stores link to', () => {
  it('says what is kept without signing in, and leads to closing an account', () => {
    open('/help');
    fireEvent.click(screen.getByRole('button', { name: /Your privacy/ }));
    expect(screen.getByRole('heading', { name: 'What we keep' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'How to close your account' }));
    expect(screen.getByRole('heading', { name: 'Close your Alprax account' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('at /login?next=%2Fprofile%2Fdata')).toBeInTheDocument();
  });
  it('goes straight to the account of someone who is signed in', () => {
    auth.user = { id: 'a' };
    open('/delete-account');
    fireEvent.click(screen.getByRole('button', { name: 'Your data and account' }));
    expect(screen.getByText('at /profile/data')).toBeInTheDocument();
  });
  it('goes back to the welcome page for someone who came from a link', () => {
    open('/privacy');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('at /welcome')).toBeInTheDocument();
  });
  it('shows the support address only when there is one', async () => {
    open('/delete-account');
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    vi.stubEnv('VITE_SUPPORT_EMAIL', 'help@example.test');
    await showLanguage('de');
    open('/delete-account');
    expect(screen.getByRole('link', { name: 'help@example.test' })).toHaveAttribute('href', 'mailto:help@example.test');
  });
});
