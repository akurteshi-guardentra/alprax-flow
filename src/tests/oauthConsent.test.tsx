import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc, auth } = vi.hoisted(() => { vi.stubEnv('VITE_ASSISTANTS_SITE', 'https://dev.example'); return { rpc: vi.fn(), auth: { user: null as { id: string; email: string } | null, session: null, loading: false } }; });
vi.mock('@/config/supabase', () => ({ SUPABASE_URL: 'https://project.example' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
import { AuthGuard } from '@/components/auth/AuthGuard';
import { getNextParam } from '@/lib/next-redirect';
import Assistants from '@/pages/Assistants';
import OAuthConsent from '@/pages/OAuthConsent';

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback', challenge = 'c'.repeat(43);
const good = { response_type: 'code', client_id: 'claude', redirect_uri: CLAUDE, code_challenge: challenge, code_challenge_method: 'S256', state: 'a&b=c' };
const leave = vi.fn();
const ask = (change: Record<string, string> = {}) => render(
  <MemoryRouter initialEntries={[`/oauth/consent?${new URLSearchParams({ ...good, ...change })}`]}><OAuthConsent leave={leave} /></MemoryRouter>);
beforeEach(() => { auth.user = { id: 'lena', email: 'lena@example.invalid' }; rpc.mockReset(); leave.mockReset(); });
afterEach(cleanup);

describe('an assistant asks to read', () => {
  it('says who asks, for which account and what it can see, and sends nothing before the answer', () => {
    ask();
    expect(screen.getByRole('heading', { name: 'Let Claude read your Alprax?' })).toBeInTheDocument();
    expect(screen.getByText(/lena@/)).toBeInTheDocument();
    expect(screen.getByText(/Send money, change anything/)).toBeInTheDocument();
    expect(screen.getByText(/goes to Anthropic/)).toBeInTheDocument();
    expect([rpc.mock.calls, leave.mock.calls]).toEqual([[], []]);
  });
  it('sends a signed-out person to sign in first, and keeps the whole request', async () => {
    auth.user = null;
    const Where = () => { const { pathname, search } = useLocation(); return <p>{`${pathname} ${getNextParam(search)}`}</p>; };
    const asked = `/oauth/consent?${new URLSearchParams(good)}`;
    render(<MemoryRouter initialEntries={[`${asked}#private`]}><Routes>
      <Route path="/oauth/consent" element={<AuthGuard><OAuthConsent leave={leave} /></AuthGuard>} /><Route path="/login" element={<Where />} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText(`/login ${asked}`)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('goes back with a code after a yes, and asks only once for two taps', async () => {
    rpc.mockResolvedValue({ data: 'alprax_code_1', error: null });
    ask();
    const yes = screen.getByRole('button', { name: 'Yes, let it read' });
    fireEvent.click(yes); fireEvent.click(yes);
    await waitFor(() => expect(leave).toHaveBeenCalledOnce());
    expect(rpc.mock.calls).toEqual([['approve_assistant', { p_address: CLAUDE, p_challenge: challenge }]]);
    const back = new URL(leave.mock.calls[0][0]);
    expect(back.origin + back.pathname).toBe(CLAUDE);
    expect(Object.fromEntries(back.searchParams)).toEqual({ code: 'alprax_code_1', state: 'a&b=c', iss: 'https://dev.example' });
  });
  it('goes back without a code after a no', () => {
    ask();
    fireEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(Object.fromEntries(new URL(leave.mock.calls[0][0]).searchParams)).toEqual({ error: 'access_denied', state: 'a&b=c', iss: 'https://dev.example' });
    expect(rpc).not.toHaveBeenCalled();
  });
  it('stays here when it fails, and can be tried again', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'secret detail' } }).mockResolvedValueOnce({ data: 'alprax_code_2', error: null });
    ask();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, let it read' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was shared');
    expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, let it read' }));
    await waitFor(() => expect(leave).toHaveBeenCalledOnce());
  });
  it('never sends anyone to an address it does not know', () => {
    ask({ redirect_uri: 'https://evil.example/' });
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing was shared');
    expect(screen.queryByRole('button', { name: /Yes|^No$/ })).not.toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });
});

describe('the list of assistants', () => {
  const list = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Assistants /></MemoryRouter></QueryClientProvider>);
  it('shows the address to paste, and ends a connection', async () => {
    let connected = [{ assistant: 'claude', connected_at: '2026-12-30T10:00:00Z', used_at: null }];
    rpc.mockImplementation(async (name: string) => {
      if (name === 'disconnect_assistant') connected = [];
      return { data: name === 'my_assistants' ? connected : null, error: null };
    });
    list();
    expect(screen.getByText('https://project.example/functions/v1/mcp')).toBeInTheDocument();
    expect(await screen.findByText("Hasn't read anything yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Claude' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Disconnect Claude' })).not.toBeInTheDocument());
    expect(rpc).toHaveBeenCalledWith('disconnect_assistant', { p_assistant: 'claude' });
  });
  it('says so when the list is unknown, instead of showing none', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'x' } });
    list();
    expect(await screen.findByRole('alert')).toHaveTextContent("We can't show this right now");
  });
});
