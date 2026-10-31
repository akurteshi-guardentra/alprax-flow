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
