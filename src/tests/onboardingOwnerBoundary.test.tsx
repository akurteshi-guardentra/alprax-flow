import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: { id: 'A' } as { id: string } | null,
  loading: false,
  completions: [] as Array<() => void>,
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => state }));
vi.mock('@/components/onboarding/OnboardingFlow', () => ({ OnboardingFlow: ({ onComplete }: { onComplete: () => void }) => {
  state.completions.push(onComplete);
  return <button onClick={onComplete}>Complete onboarding</button>;
} }));
vi.mock('@/components/dashboard/DashboardHeader', () => ({ DashboardHeader: () => <p>Account dashboard</p> }));
vi.mock('@/components/dashboard/BalanceCard', () => ({ BalanceCard: () => null }));
vi.mock('@/components/dashboard/QuickActionsGrid', () => ({ QuickActionsGrid: () => null }));
vi.mock('@/components/transaction/EnhancedTransactionList', () => ({ EnhancedTransactionList: () => null }));
vi.mock('@/components/ui/back-button', () => ({ BackButton: () => null }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Live client must not load in this view test'); });
import Dashboard from '@/pages/Dashboard';

beforeEach(() => {
  state.user = { id: 'A' }; state.loading = false; state.completions = [];
  localStorage.clear();
  vi.mocked(window.matchMedia).mockImplementation(query => ({
    matches: false, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: () => false,
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('does not adopt the global legacy flag as completion for an account', () => {
  localStorage.setItem('onboarding_completed', 'true');
  render(<Dashboard />);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});

it('stores completion only for the current owner and restores it for that owner', () => {
  const view = render(<Dashboard />);
  fireEvent.click(screen.getByRole('button', { name: 'Complete onboarding' }));
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBe('true');
  expect(localStorage.getItem('onboarding_completed')).toBeNull();
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
  state.user = { id: 'B' }; view.rerender(<Dashboard />);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
  expect(localStorage.getItem('alprax:onboarding_completed:B')).toBeNull();
  state.user = { id: 'A' }; view.rerender(<Dashboard />);
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
});

it('rejects a retained completion callback after owner changes, including A-to-B-to-A', () => {
  const view = render(<Dashboard />); const oldCompletion = state.completions[0];
  state.user = { id: 'B' }; view.rerender(<Dashboard />);
  act(oldCompletion);
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBeNull();
  expect(localStorage.getItem('alprax:onboarding_completed:B')).toBeNull();
  state.user = { id: 'A' }; view.rerender(<Dashboard />);
  act(oldCompletion);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});

it('does not show or complete onboarding without an authenticated owner', () => {
  state.user = null; const view = render(<Dashboard />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading your account');
  expect(state.completions).toHaveLength(0);
  state.user = { id: 'A' }; state.loading = true; view.rerender(<Dashboard />);
  expect(state.completions).toHaveLength(0);
  state.loading = false; view.rerender(<Dashboard />);
  const callback = state.completions[0]; view.unmount(); act(callback);
  expect(localStorage.getItem('alprax:onboarding_completed:A')).toBeNull();
});

it.each(['false', '1', 'malformed'])('does not accept an invalid completion value %s', value => {
  localStorage.setItem('alprax:onboarding_completed:A', value);
  render(<Dashboard />);
  expect(screen.getByRole('button', { name: 'Complete onboarding' })).toBeInTheDocument();
});

it('continues in memory if storage is unavailable', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('unavailable'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('unavailable'); });
  render(<Dashboard />);
  fireEvent.click(screen.getByRole('button', { name: 'Complete onboarding' }));
  expect(screen.getByText('Account dashboard')).toBeInTheDocument();
});
