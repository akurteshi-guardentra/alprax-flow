import { act, cleanup, fireEvent, render as renderNow, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: { id: 'A' } as { id: string } | null,
  loading: false,
  completions: [] as Array<() => void>,
  ready: (_id: string): Promise<boolean> => Promise.resolve(false),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => state }));
vi.mock('@/components/onboarding/OnboardingFlow', () => ({ OnboardingFlow: ({ onComplete }: { onComplete: () => void }) => {
  state.completions.push(onComplete);
  return <button onClick={onComplete}>Complete onboarding</button>;
} }));
vi.mock('@/components/app/HomeScreen', () => ({ HomeScreen: () => <p>Account dashboard</p> }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Live client must not load in this view test'); });
vi.mock('@/services/account/AbstractAccountService', () => ({ AbstractAccountService: { isReady: (id: string) => state.ready(id) } }));
import Dashboard from '@/pages/Dashboard';

const ready = vi.fn<(id: string) => Promise<boolean>>();
/** Renders, then lets the "is it set up?" question be answered. */
const settle = () => act(async () => {});
const render = async (ui: Parameters<typeof renderNow>[0]) => { const view = renderNow(ui); await settle(); return view; };

beforeEach(() => {
  state.user = { id: 'A' }; state.loading = false; state.completions = [];
  ready.mockReset().mockResolvedValue(false); state.ready = ready;
  localStorage.clear();
  vi.mocked(window.matchMedia).mockImplementation(query => ({
    matches: false, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: () => false,
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('does not adopt the global legacy flag as completion for an account', async () => {
  localStorage.setItem('onboarding_completed', 'true');
  await render(<Dashboard />);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});

it('stores completion only for the current owner and restores it for that owner', async () => {
  const view = await render(<Dashboard />);
  fireEvent.click(screen.getByRole('button', { name: 'Complete onboarding' }));
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBe('true');
  expect(localStorage.getItem('onboarding_completed')).toBeNull();
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
  state.user = { id: 'B' }; view.rerender(<Dashboard />); await settle();
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
  expect(localStorage.getItem('alprax:onboarding_completed:B')).toBeNull();
  state.user = { id: 'A' }; view.rerender(<Dashboard />); await settle();
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
});

it('rejects a retained completion callback after owner changes, including A-to-B-to-A', async () => {
  const view = await render(<Dashboard />); const oldCompletion = state.completions[0];
  state.user = { id: 'B' }; view.rerender(<Dashboard />); await settle();
  act(oldCompletion);
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBeNull();
  expect(localStorage.getItem('alprax:onboarding_completed:B')).toBeNull();
  state.user = { id: 'A' }; view.rerender(<Dashboard />); await settle();
  act(oldCompletion);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});

it('does not show or complete onboarding without an authenticated owner', async () => {
  state.user = null; const view = await render(<Dashboard />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading your account');
  expect(state.completions).toHaveLength(0);
  state.user = { id: 'A' }; state.loading = true; view.rerender(<Dashboard />); await settle();
  expect(state.completions).toHaveLength(0);
  state.loading = false; view.rerender(<Dashboard />); await settle();
  const callback = state.completions[0]; view.unmount(); act(callback);
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBeNull();
});

it.each(['false', '1', 'malformed'])('does not accept an invalid completion value %s', async value => {
  localStorage.setItem('alprax:onboarding_completed:A', value);
  await render(<Dashboard />);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});

it('continues in memory if storage is unavailable', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('unavailable'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('unavailable'); });
  await render(<Dashboard />);
  fireEvent.click(screen.getByRole('button', { name: 'Complete onboarding' }));
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
});

it('goes straight to Home on a new phone when the account is already set up', async () => {
  ready.mockResolvedValue(true);
  await render(<Dashboard />);
  expect(ready).toHaveBeenCalledExactlyOnceWith('A');
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
  expect(state.completions).toHaveLength(0);
});

it('leaves it to Home to say what is wrong when the account cannot be checked', async () => {
  ready.mockRejectedValue(new Error('offline'));
  await render(<Dashboard />);
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBeNull();
});

it('ignores the answer for an account that is no longer signed in', async () => {
  let answer!: (ready: boolean) => void;
  ready.mockReturnValueOnce(new Promise<boolean>(resolve => { answer = resolve; }));
  const view = renderNow(<Dashboard />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading your account');
  state.user = { id: 'B' }; view.rerender(<Dashboard />); await settle();
  await act(async () => answer(true));
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});
