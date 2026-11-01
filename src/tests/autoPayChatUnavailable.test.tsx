import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  state: { rules: [] as Array<{ id: string; name: string; type: string; amount: number; currency: string; recipientEmail: string; frequency: string | null; nextTriggerAt: string | null; executionCount: number }>, isLoading: false, error: false, isSaving: false },
  deactivate: vi.fn(), refetch: vi.fn(), navigate: vi.fn(),
}));
vi.mock('@/hooks/useAutoPayRules', () => ({ useAutoPayRules: () => ({ ...mocks.state, deactivateRule: mocks.deactivate, refetchRules: mocks.refetch }) }));
vi.mock('@/contexts/AuthContext', () => { throw new Error('Direct auth forbidden'); });
vi.mock('@/integrations/supabase/client', () => { throw new Error('Direct client forbidden'); });
vi.mock('@supabase/supabase-js', () => { throw new Error('SDK forbidden'); });
vi.mock('@/components/ui/back-button', () => ({ BackButton: ({ to }: { to: string }) => <button onClick={() => mocks.navigate(to)}>Back</button> }));
import AutoPay from '@/pages/AutoPay';
beforeEach(() => {
  vi.clearAllMocks(); mocks.state = { rules: [], isLoading: false, error: false, isSaving: false }; mocks.deactivate.mockResolvedValue(true); mocks.refetch.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Chat/network forbidden'); }));
});
afterEach(() => { cleanup(); expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
const rule = { id: 'owned-rule', name: 'Existing rule', type: 'scheduled', amount: 50, currency: 'USD', recipientEmail: 'contact@example.com', frequency: 'weekly', nextTriggerAt: null, executionCount: 0 };
describe('AutoPay command containment', () => {
  it('shows unavailable commands with no entry field, send action, create-rule examples or chat request', () => {
    render(<AutoPay />); expect(screen.getByText('AutoPay commands unavailable')).toBeTruthy(); expect(screen.getByRole('status').textContent).toContain('currently unavailable');
    expect(screen.queryByRole('textbox')).toBeNull(); expect(screen.queryByRole('button', { name: /send|create/i })).toBeNull(); expect(screen.queryByText(/send \$50|monthly rent payment|AI-powered payment automation/i)).toBeNull();
    expect(mocks.deactivate).not.toHaveBeenCalled(); expect(mocks.refetch).not.toHaveBeenCalled();
  });
  it('keeps existing rule display and forwards only the selected ID to the owned disable hook', () => {
    mocks.state.rules = [rule]; render(<AutoPay />); fireEvent.click(screen.getByRole('button', { name: 'View rules' })); expect(screen.getByText('Existing rule')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Disable rule' })); expect(mocks.deactivate).toHaveBeenCalledWith('owned-rule'); expect(screen.queryByRole('button', { name: /enable|create/i })).toBeNull();
  });
  it('honors a pending disable operation', () => {
    mocks.state.rules = [rule]; mocks.state.isSaving = true; render(<AutoPay />); fireEvent.click(screen.getByRole('button', { name: /Rules \(/ })); expect(screen.getByRole('button', { name: 'Disable rule' })).toBeDisabled();
  });
  it('keeps rules unavailable distinct from empty and supports retry', () => {
    mocks.state.error = true; render(<AutoPay />); fireEvent.click(screen.getByRole('button', { name: 'View rules' })); expect(screen.getByRole('alert')).toHaveTextContent('Rules unavailable'); expect(screen.queryByText('No active rules')).toBeNull(); fireEvent.click(screen.getByRole('button', { name: 'Try again' })); expect(mocks.refetch).toHaveBeenCalledOnce();
  });
  it('does not offer creating rules from the empty state or when switching back to commands', () => {
    render(<AutoPay />); fireEvent.click(screen.getByRole('button', { name: 'View rules' })); expect(screen.getByText('No active rules')).toBeTruthy(); expect(screen.queryByRole('button', { name: /create/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Commands' })); expect(screen.getByText('AutoPay commands unavailable')).toBeTruthy(); expect(mocks.deactivate).not.toHaveBeenCalled();
  });
  it('retains back navigation and loading rules state', () => {
    mocks.state.isLoading = true; render(<AutoPay />); fireEvent.click(screen.getByRole('button', { name: 'Back' })); expect(mocks.navigate).toHaveBeenCalledWith('/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'View rules' })); expect(screen.getByRole('status')).toHaveTextContent('Loading rules...');
  });
});
