import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TransactionDetail } from '@/components/transaction/TransactionDetail';
import { TransactionList } from '@/components/transaction/TransactionList';

vi.mock('@/hooks/useTransactionSubmission', () => ({
  useTransactionSubmission: () => ({ fiatRate: 2, defaultFiat: 'USD' }),
}));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: vi.fn() }));

const transaction = {
  id: 'synthetic-transaction',
  amount: '5',
  transaction_type: 'sent',
  recipient_name: 'Test Recipient',
  created_at: '2026-01-01T12:00:00Z',
  status: 'completed',
  timeline: [],
};

describe('transaction rendering transitions', () => {
  it.each(['pending', 'failed', 'canceled', 'cancelled'])('does not invent a completed timeline event for %s', status => {
    render(<TransactionDetail isOpen onClose={vi.fn()} transaction={{ ...transaction, status, timeline: undefined }} />);
    expect(screen.getByText('Initiated')).toBeInTheDocument();
    expect(screen.queryByText('Completed')).not.toBeInTheDocument();
    if (status === 'failed') expect(screen.getByText('Failed')).toBeInTheDocument();
    if (status.startsWith('cancel')) {
      expect(screen.getByText('Canceled')).toBeInTheDocument();
      expect(screen.queryByText('Processing')).not.toBeInTheDocument();
    }
  });
  it('shows supplied completed status in the fallback timeline', () => {
    render(<TransactionDetail isOpen onClose={vi.fn()} transaction={{ ...transaction, timeline: undefined }} />);
    expect(screen.getByText('Initiated')).toBeInTheDocument();
    expect(screen.getAllByText('Completed')).toHaveLength(2);
  });
  it('provides an accessible description and tolerates an unavailable date', () => {
    render(<TransactionDetail isOpen onClose={vi.fn()} transaction={{ ...transaction, created_at: 'invalid' }} />);
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription('Transaction amount, participants, status and timeline.');
    expect(screen.getByText('Date unavailable')).toBeInTheDocument();
  });
  it('opens details after no selection, updates direction, and clears selection', () => {
    const props = { isOpen: true, onClose: vi.fn() };
    const { rerender } = render(<TransactionDetail {...props} transaction={null} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    rerender(<TransactionDetail {...props} transaction={transaction} />);
    expect(screen.getByText('Payment Sent')).toBeInTheDocument();
    expect(screen.getByText('- 10.00 USD')).toBeInTheDocument();
    rerender(<TransactionDetail {...props} transaction={{ ...transaction, transaction_type: 'received' }} />);
    expect(screen.getByText('Payment Received')).toBeInTheDocument();
    expect(screen.getByText('+ 10.00 USD')).toBeInTheDocument();
    rerender(<TransactionDetail {...props} transaction={null} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('switches grouped to flat and back without changing hook order or dropping rows', () => {
    const props = {
      formatAmount: () => '5 USD', onSelectTransaction: vi.fn(),
      onToggleFavorite: vi.fn(), onDeleteTransaction: vi.fn(),
    };
    const grouped = [{ title: 'Test date', data: [transaction] }];
    const { rerender } = render(<TransactionList {...props} groupedByDate transactions={grouped} />);
    expect(screen.getByText('Test date')).toBeInTheDocument();
    rerender(<TransactionList {...props} groupedByDate={false} transactions={[transaction]} />);
    expect(screen.queryByText('Test date')).not.toBeInTheDocument();
    expect(screen.getByText('Sent to Test Recipient')).toBeInTheDocument();
    rerender(<TransactionList {...props} formatAmount={() => '7 EUR'} groupedByDate={false} transactions={[transaction]} />);
    expect(screen.getByText('7 EUR')).toBeInTheDocument();
    expect(screen.queryByText('5 USD')).not.toBeInTheDocument();
    rerender(<TransactionList {...props} groupedByDate transactions={grouped} />);
    expect(screen.getByText('Test date')).toBeInTheDocument();
    expect(screen.getByText('Sent to Test Recipient')).toBeInTheDocument();
  });
});
