import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { user: null as { id: string } | null, session: null, loading: false },
  signIn: vi.fn(), signUp: vi.fn(), resend: vi.fn(), getUser: vi.fn(), from: vi.fn(),
  success: vi.fn(), error: vi.fn(), info: vi.fn(),
}));
vi.mock('@supabase/supabase-js', () => { throw new Error('Real client forbidden'); });
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  auth: { signInWithPassword: mocks.signIn, signUp: mocks.signUp, resend: mocks.resend, getUser: mocks.getUser }, from: mocks.from,
} }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error, info: mocks.info } }));
import { AuthGuard } from '@/components/auth/AuthGuard';
import { keptPayLink } from '@/lib/pay-link';
import Login from '@/pages/Login';
import Signup from '@/pages/Signup';
import { AbstractAccountService } from '@/services/account/AbstractAccountService';

const Where = () => { const { pathname, search, hash } = useLocation(); return <output>{pathname + search + hash}</output>; };
const app = (start: string) => (
  <MemoryRouter initialEntries={[start]}><Where /><Routes>
    <Route path="/login" element={<p>Login</p>} />
    <Route path="*" element={<AuthGuard><p>Private</p></AuthGuard>} />
  </Routes></MemoryRouter>
);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { vi.clearAllMocks(); mocks.auth.user = null; sessionStorage.clear(); mocks.resend.mockResolvedValue({ error: null }); });
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });

it('keeps a payment link while its reader signs in, without writing it into the address', () => {
  render(app('/send-money#to=%40arta&eur=12.5'));
  expect(screen.getByRole('status')).toHaveTextContent('/login?next=%2Fsend-money');
  expect(screen.getByRole('status').textContent).not.toContain('arta');
  expect(keptPayLink()).toBe('#to=%40arta&eur=12.5');
});

it('never keeps what a sign-in link carries, and says when the link is too old', () => {
  render(app('/send-money#access_token=secret'));
  expect(keptPayLink()).toBe('');
  cleanup();
  render(app('/dashboard#error=access_denied&error_code=otp_expired'));
  expect(mocks.info).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('already used or is too old'), expect.anything());
});

it('does not lead the next person to the page someone signed out on', () => {
  mocks.auth.user = { id: 'A' };
  const view = render(app('/profile'));
  expect(screen.getByText('Private')).toBeInTheDocument();
  mocks.auth.user = null;
  view.rerender(app('/profile'));
  expect(screen.getByRole('status').textContent).toBe('/login');
});

it('leads on from its own address while the browser already shows the next page', () => {
  mocks.auth.user = { id: 'A' };
  window.history.replaceState(null, '', '/send-money');
  render(<MemoryRouter initialEntries={['/login?next=%2Fsend-money']}><Where /><Routes>
    <Route path="/login" element={<AuthGuard requireAuth={false}><p>Login</p></AuthGuard>} /><Route path="*" element={null} />
  </Routes></MemoryRouter>);
  expect(screen.getByRole('status').textContent).toBe('/send-money');
});

const signInPage = () => render(<MemoryRouter initialEntries={['/login']}><Where /><Routes><Route path="/login" element={<Login />} /><Route path="*" element={null} /></Routes></MemoryRouter>);
const signIn = async () => {
  type('Email', 'arta@example.invalid'); type('Password', 'synthetic-password');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })); });
};

it('goes to the page the person wanted, although the address has changed by the time they are in', async () => {
  window.history.replaceState(null, '', '/login?next=%2Fhistory');
  mocks.signIn.mockImplementation(async () => {
    window.history.replaceState(null, '', '/history'); // The guard was quicker.
    return { data: { user: { id: 'A' }, session: { user: { id: 'A' }, access_token: 'x' } }, error: null };
  });
  signInPage();
  await signIn();
  expect(screen.getAllByRole('status')[0].textContent).toBe('/history');
});

it('offers a new link when the email is not confirmed yet', async () => {
  mocks.signIn.mockResolvedValue({ data: { user: null, session: null }, error: Object.assign(new Error('Email not confirmed'), { code: 'email_not_confirmed' }) });
  signInPage();
  await signIn();
  expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send it again' })); });
  expect(mocks.resend).toHaveBeenCalledWith({ type: 'signup', email: 'arta@example.invalid', options: { emailRedirectTo: expect.stringMatching(/\/dashboard$/) } });
  fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
  expect(screen.getByLabelText('Email')).toHaveValue('arta@example.invalid');
});

it('says where the link went after signing up', async () => {
  mocks.signUp.mockResolvedValue({ data: { user: { id: 'A' }, session: null }, error: null });
  render(<MemoryRouter><Signup /></MemoryRouter>);
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  type('Country', 'XK'); next();
  type('First name', 'Arta'); type('Last name', 'Krasniqi'); next();
  type('Email', 'arta@example.invalid'); next();
  type('Password', 'synthetic-password');
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Check your email' })).toBeInTheDocument());
  expect(screen.getByText('arta@example.invalid')).toBeInTheDocument();
});

type Fill = { fillProfile(id: string, profile: { full_name: string | null; country: string | null }, token: string): Promise<void> };
const fill = (profile: { full_name: string | null; country: string | null }) => (AbstractAccountService as unknown as Fill).fillProfile('A', profile, 'token');
it('copies the name and country from sign-up to an empty profile, and never over what is there', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'A', user_metadata: { first_name: ' Arta', last_name: 'Krasniqi', country: 'XK' } } } });
  const update = vi.fn(() => ({ eq: () => ({ setHeader: async () => ({ error: null }) }) }));
  mocks.from.mockReturnValue({ update });
  await fill({ full_name: null, country: null });
  expect(update).toHaveBeenLastCalledWith({ full_name: 'Arta Krasniqi', country: 'XK' });
  await fill({ full_name: 'Arta K.', country: null });
  expect(update).toHaveBeenLastCalledWith({ country: 'XK' });
  update.mockClear();
  await fill({ full_name: 'Arta K.', country: 'DE' });
  expect(update).not.toHaveBeenCalled();
});
