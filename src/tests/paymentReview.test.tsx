import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: m.rpc } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'reviewer' }, loading: false }) }));
import PaymentReview from '@/pages/PaymentReview';

const alert = { id: 'a1', rule: 'large_payment', state: 'open', hits: 2, first_at: '2026-12-27T10:00:00Z', last_at: '2026-12-27T11:00:00Z', email: 'ana@example.com', name: 'Ana K.', mine: false,
  payments: [{ at: '2026-12-27T11:00:00Z', state: 'confirmed', out: true, cents: 200000, other: 'ben@example.com' }], decisions: [] };
let answers: Record<string, unknown>;
const open = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } })}><MemoryRouter><PaymentReview /></MemoryRouter></QueryClientProvider>);
beforeEach(() => {
  answers = { my_review_access: 'ok', payment_alerts: [alert], decide_payment_alert: null };
  m.rpc.mockReset().mockImplementation(async (name: string) => answers[name] instanceof Error ? { data: null, error: answers[name] } : { data: answers[name], error: null });
});
afterEach(cleanup);
const openAlert = async () => { open(); fireEvent.click(await screen.findByRole('button', { name: /A large payment/ })); };

it('looks like a missing page to everyone else, and asks for nothing more', async () => {
  answers.my_review_access = 'none';
  open();
  expect(await screen.findByText("We can't find this page")).toBeInTheDocument();
  expect(m.rpc).not.toHaveBeenCalledWith('payment_alerts');
});

it('asks a reviewer without a code to set one up', async () => {
  answers.my_review_access = 'code_needed';
  open();
  expect(await screen.findByText('Sign in with a code')).toBeInTheDocument();
  expect(m.rpc).not.toHaveBeenCalledWith('payment_alerts');
});

it('saves a decision only with a reason', async () => {
  await openAlert();
  expect(screen.getByText('To ben@example.com')).toBeInTheDocument();
  expect(screen.getByText('€2,000.00')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Pause their sending' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Why do you decide this?'), { target: { value: ' Asked for papers ' } });
  answers.payment_alerts = [{ ...alert, state: 'paused' }];
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pause their sending' })); });
  expect(m.rpc).toHaveBeenCalledWith('decide_payment_alert', { p_alert: 'a1', p_decision: 'pause', p_note: 'Asked for papers' });
  expect(await screen.findByRole('button', { name: 'Let them send again' })).toBeInTheDocument();
});

it('says when a decision was not saved', async () => {
  answers.decide_payment_alert = new Error('closed');
  await openAlert();
  fireEvent.change(screen.getByLabelText('Why do you decide this?'), { target: { value: 'x' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'This is fine' })); });
  expect(await screen.findByText('Your decision was not saved. Please try again.')).toBeInTheDocument();
});

it('leaves a decision about the reviewer to someone else', async () => {
  answers.payment_alerts = [{ ...alert, mine: true }];
  await openAlert();
  expect(screen.getByText(/someone else must decide/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'This is fine' })).toBeNull();
});
