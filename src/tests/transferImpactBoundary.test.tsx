import { cleanup, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ from: vi.fn(), transactions: vi.fn(), query: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: m.from } }));
vi.mock('@/hooks/useTransactions', () => ({ useTransactions: m.transactions }));
vi.mock('@tanstack/react-query', () => ({ useQuery: m.query }));
vi.mock('@/components/welcome/PricingFAQ', () => ({ PricingFAQ: () => null }));
vi.mock('@/components/welcome/FeatureComparisonTable', () => ({ FeatureComparisonTable: () => null }));
vi.mock('@/components/welcome/CustomerTestimonials', () => ({ CustomerTestimonials: () => null }));
vi.mock('sonner', () => ({ toast: { info: vi.fn() } }));
import { useTransferImpact } from '@/hooks/useTransferImpact';
import { useOptimizedTransferImpact } from '@/hooks/useOptimizedTransferImpact';
import { TransferImpact } from '@/components/financial/TransferImpact';
import { SecurityDashboard } from '@/components/SecurityDashboard';
import { PricingTiers } from '@/components/welcome/PricingTiers';
const message = 'Fee, time and carbon savings are unavailable until verified measurements are available.';
beforeEach(() => {
  vi.clearAllMocks();
  m.query.mockReturnValue({ data: [], isLoading: false });
  m.transactions.mockReturnValue({ transactions: [{ user_id: 'A', type: 'expense', amount: 1000 }] });
});
afterEach(cleanup);

it.each([useTransferImpact, useOptimizedTransferImpact])('returns unavailable instead of synthetic zero or savings from expense rows', hook => {
  const { result, rerender } = renderHook(hook);
  expect(result.current).toMatchObject({ status: 'unavailable', stats: null, impactMetrics: [], isLoading: false, message });
  m.transactions.mockReturnValue({ transactions: [{ user_id: 'B', type: 'expense', amount: 999999 }] });
  rerender();
  expect(result.current).toMatchObject({ status: 'unavailable', stats: null, impactMetrics: [], message });
  expect(m.transactions).not.toHaveBeenCalled(); expect(m.query).not.toHaveBeenCalled(); expect(m.from).not.toHaveBeenCalled();
});

it('does not read unverified impact rows even if a prior query has values', () => {
  m.query.mockReturnValue({ data: [{ id: 'private-A', fees_saved: 400, traditional_fee_estimate: 0 }], isLoading: false });
  const { result } = renderHook(useTransferImpact);
  expect(result.current.impactMetrics).toEqual([]);
  expect(result.current.stats).toBeNull(); expect(m.query).not.toHaveBeenCalled();
});

it('renders an honest unavailable transfer-impact view without comparative claims', () => {
  const { container } = render(<TransferImpact />);
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/\$|kg|hours|cheaper|Recent Transfers/);
  expect(m.from).not.toHaveBeenCalled();
});

it('replaces the security view impact summary without changing unrelated security sections', () => {
  render(<SecurityDashboard />);
  const summary = screen.getByText('Transaction Impact Summary').parentElement;
  if (!summary) throw new Error('Missing impact section');
  expect(within(summary).getByText(message)).toBeInTheDocument();
  expect(summary.textContent).not.toMatch(/\$|kg|minutes|AI Optimization/);
  expect(m.from).not.toHaveBeenCalled();
});

it('replaces pricing impact totals while preserving the pricing query', () => {
  render(<PricingTiers />);
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(screen.queryByText('Total Fees Saved')).not.toBeInTheDocument();
  expect(screen.queryByText('Time Saved')).not.toBeInTheDocument();
  expect(screen.queryByText('Carbon Footprint')).not.toBeInTheDocument();
  expect(m.query).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['feature-tiers'] }));
  expect(m.from).not.toHaveBeenCalled();
});
