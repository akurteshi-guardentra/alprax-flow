import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('@/hooks/useTransferImpact', () => ({ useTransferImpact: () => ({ message: 'Transfer impact measurements are unavailable.' }) }));
import { SecurityDashboard } from '@/components/SecurityDashboard';
afterEach(cleanup);

it('marks the dashboard as lacking verified data rather than asserting protection', () => {
  render(<SecurityDashboard />);
  expect(screen.getByText('Status unavailable')).toBeInTheDocument();
  expect(screen.getByText('Verified security measurements are not available in this dashboard.')).toBeInTheDocument();
  expect(screen.getByText('No verified data')).toBeInTheDocument();
  for (const claim of ['Protected', 'AI Enhanced', 'Quantum-Resistant', 'AI-Powered', 'Active', '94%', '27']) {
    expect(screen.queryByText(claim, { exact: true })).not.toBeInTheDocument();
  }
});

it('keeps security metric labels but provides no fabricated values or current scan date', () => {
  render(<SecurityDashboard />);
  for (const label of ['Security Score', 'Threats Prevented', 'Monitoring Status', 'Encryption', 'Last Security Scan', 'Transfer Protection', 'Fraud Prevention']) {
    const section = screen.getByText(label).parentElement;
    expect(section).toHaveTextContent('Not available');
  }
  expect(screen.queryByText(new Date().toLocaleDateString())).not.toBeInTheDocument();
});

it('preserves the separate unavailable transfer-impact summary', () => {
  render(<SecurityDashboard />);
  expect(screen.getByText('Transaction Impact Summary')).toBeInTheDocument();
  expect(screen.getByText('Transfer impact measurements are unavailable.')).toBeInTheDocument();
});
