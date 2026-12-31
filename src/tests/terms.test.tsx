import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ agreed: [] as string[] | Error, saves: true, rpc: vi.fn(), terms: { TERMS: null as unknown } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'A' }, loading: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: m.rpc } }));
vi.mock('@/lib/terms', () => ({ get TERMS() { return m.terms.TERMS; } }));
import { AuthGuard } from '@/components/auth/AuthGuard';
import Terms from '@/pages/Terms';

const VERSION = '2027-01-20';
const show = (path = '/dashboard') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/terms" element={<Terms />} />
    <Route path="*" element={<AuthGuard><p>Private page</p></AuthGuard>} />
  </Routes></MemoryRouter></QueryClientProvider>);
const box = () => screen.findByRole('checkbox', { name: 'I am 18 or older and agree to the terms.' });

beforeEach(() => {
  m.terms.TERMS = { version: VERSION, parts: [['What we keep', 'Money sent']] };
  m.agreed = []; m.saves = true;
  m.rpc.mockImplementation(async (name: string) => name === 'agree_to_terms' ? { data: null, error: m.saves ? null : new Error('no') }
    : m.agreed instanceof Error ? { data: null, error: m.agreed } : { data: m.agreed, error: null });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('asks nobody while there are no approved terms', () => {
  m.terms.TERMS = null;
  show();
  expect(screen.getByText('Private page')).toBeInTheDocument();
  expect(m.rpc).not.toHaveBeenCalled();
});
it('opens the app only after the box is ticked and the server kept it', async () => {
  show();
  const tick = await box(), go = screen.getByRole('button', { name: 'Continue' });
  expect(tick).not.toBeChecked();
  expect(go).toBeDisabled();
  expect(screen.queryByText('Private page')).toBeNull();
  fireEvent.click(tick);
  m.saves = false;
  fireEvent.click(go);
  await waitFor(() => expect(go).toBeEnabled());
  expect(screen.queryByText('Private page')).toBeNull();
  m.saves = true;
  fireEvent.click(go);
  expect(await screen.findByText('Private page')).toBeInTheDocument();
  expect(m.rpc).toHaveBeenLastCalledWith('agree_to_terms', { p_version: VERSION });
});
it('asks once for each version', async () => {
  m.agreed = [VERSION];
  show();
  expect(await screen.findByText('Private page')).toBeInTheDocument();
  cleanup();
  m.agreed = ['2026-12-01'];
  show();
  expect(await box()).toBeInTheDocument();
});
it('stays closed when the answer is missing, and can try again', async () => {
  m.agreed = new Error('offline');
  show();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Private page')).toBeNull();
  m.agreed = [VERSION];
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Private page')).toBeInTheDocument();
});
it('lets people get their data, leave or write to us without agreeing', () => {
  for (const path of ['/profile/data', '/help/write']) {
    show(path);
    expect(screen.getByText('Private page')).toBeInTheDocument();
    cleanup();
  }
});
it('shows the terms from the question', async () => {
  show();
  await box();
  fireEvent.click(screen.getByRole('button', { name: 'Read the terms' }));
  expect(screen.getByRole('heading', { name: 'Our terms' })).toBeInTheDocument();
  expect(screen.getByText('Money sent')).toBeInTheDocument();
});
