import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), assign: vi.fn(), user: { id: 'A' } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: m.rpc, functions: { invoke: m.invoke } } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: m.user, loading: false }) }));
import KYC from '@/pages/KYC';

const real = window.location;
let client: QueryClient;
const flush = (ms = 10) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const answer = (state: string | null, problems: string[] = []) => ({ data: state && { state, problems }, error: null });
const open = async (state: string | null, address = '/kyc', problems: string[] = []) => {
  m.rpc.mockResolvedValue(answer(state, problems));
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[address]}><KYC /></MemoryRouter></QueryClientProvider>);
  await flush();
};
const press = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await flush(); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_ENABLE_TEST_ID_CHECK', 'true');
  client = new QueryClient();
  m.rpc.mockReset(); m.invoke.mockReset(); m.assign.mockReset();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...real, assign: m.assign } });
});
afterEach(() => {
  cleanup(); client.clear(); vi.useRealTimers(); vi.unstubAllEnvs();
  Object.defineProperty(window, 'location', { configurable: true, value: real });
});

it('warns against real documents and opens the provider page', async () => {
  m.invoke.mockResolvedValue({ data: { url: 'https://verify.didit.me/session/abc' }, error: null });
  await open(null);
  expect(screen.getByText(/Don't use your real ID/)).toBeInTheDocument();
  await press('Start');
  expect(m.invoke).toHaveBeenCalledWith('identity-check/start', { body: {} });
  expect(m.assign).toHaveBeenCalledWith('https://verify.didit.me/session/abc');
});
it.each([
  [{ data: { url: 'https://didit.me.evil.example/' }, error: null }],
  [{ data: null, error: new Error('down') }],
])('stays here when the check cannot be opened', async reply => {
  m.invoke.mockResolvedValue(reply);
  await open(null); await press('Start');
  expect(screen.getByRole('alert')).toHaveTextContent("couldn't be opened");
  expect(m.assign).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled();
});
it('says so when the provider is not set up', async () => {
  m.invoke.mockResolvedValue({ data: { closed: true }, error: null });
  await open(null); await press('Start');
  expect(screen.getByRole('status')).toHaveTextContent("ID checks aren't open yet");
  expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
});
it.each([
  ['approved', /real ID hasn't been checked/, 'Test again'],
  ['checking', /don't need to do anything/, 'Go to Home'],
  ['declined', /If it still doesn't work, contact us/, 'Try again'],
  ['closed', null, 'Start'],
  ['started', null, 'Continue'],
])('shows the %s state', async (state, words, button) => {
  await open(state);
  if (words) expect(screen.getByRole('status')).toHaveTextContent(words);
  expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
});
it('waits for the real result on return and never believes the address', async () => {
  await open('started', '/kyc?verificationSessionId=x&status=Approved');
  expect(screen.getByText('Waiting for the result')).toBeInTheDocument();
  m.rpc.mockResolvedValue(answer('approved'));
  await flush(3100);
  expect(screen.getByRole('heading', { name: 'Test check passed' })).toBeInTheDocument();
});
it('stops waiting after a minute and lets the person continue', async () => {
  await open('started', '/kyc?verificationSessionId=x');
  await flush(61_000);
  expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  const asked = m.rpc.mock.calls.length;
  await flush(30_000);
  expect(m.rpc.mock.calls.length).toBe(asked);
});
it('does not show a state it could not read', async () => {
  await open('verified'); await flush(5000);
  expect(screen.getByRole('status')).toHaveTextContent("can't show your ID check");
});
it('says which part failed', async () => {
  await open('declined', '/kyc', ['address', 'lists']);
  expect(screen.getByText(/recent bill or bank statement/)).toBeInTheDocument();
  expect(screen.queryByText(/dark table/)).toBeNull();
});
