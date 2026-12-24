import { type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ send: vi.fn(), abstractSend: vi.fn(), fund: vi.fn(), queue: vi.fn(), success: vi.fn(), error: vi.fn(), handlers: [] as Array<() => void> }));
vi.mock('@/lib/stellar/payment', () => ({ sendPayment: m.send }));
vi.mock('@/services/payment/AbstractPaymentService', () => ({ AbstractPaymentService: { sendPayment: m.abstractSend } }));
vi.mock('@/services/TransactionQueueService', () => ({ TransactionQueueService: { queueTransaction: m.queue } }));
vi.mock('@/hooks/useUserAccount', () => ({ useUserAccount: () => ({ currency: 'EUR' }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ balance: [{ balance: '0', asset: 'XLM' }], isFunding: false, fundAccount: m.fund, publicKey: 'fake' }) }));
vi.mock('@/hooks/useRealTimeExchangeRates', () => ({ useRealTimeExchangeRates: () => ({ rates: { EUR: 1 }, isLoading: false }) }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: m.success, error: m.error, loading: vi.fn(), dismiss: vi.fn() } }));
vi.mock('@/components/transaction/SimplifiedRecipientFinder', () => ({ SimplifiedRecipientFinder: ({ onSelectRecipient }: { onSelectRecipient: (value: unknown) => void }) => <button onClick={() => onSelectRecipient({ id: 'saved', recipient_name: 'Saved recipient', country: 'US' })}>Select saved recipient</button> }));
vi.mock('@/components/contacts/ContactPicker', () => ({ ContactPicker: () => <div>Contacts</div> }));
vi.mock('@/components/CountrySelector', () => ({ CountrySelector: () => <div>Countries</div> }));
vi.mock('@/components/payment-hub/PaymentTemplates', () => ({ PaymentTemplates: () => <div>Saved templates available</div> }));
vi.mock('@/components/ui/button', () => ({ Button: ({ children, onClick, disabled, ...props }: { children?: ReactNode; onClick?: () => void; disabled?: boolean; className?: string; variant?: string; size?: string }) => {
  if (disabled && onClick) m.handlers.push(onClick);
  return <button {...props} disabled={disabled} onClick={onClick}>{children}</button>;
} }));
import SendMoney from '@/pages/SendMoney';
import { FiatPaymentForm } from '@/components/remittance/FiatPaymentForm';
import { PaymentWizard } from '@/components/payment-hub/PaymentWizard';
import { ProcessingStep } from '@/components/payment-hub/ProcessingStep';
import ModernPayments from '@/pages/ModernPayments';
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
beforeEach(() => { vi.clearAllMocks(); m.handlers = []; });
afterEach(() => { cleanup(); vi.useRealTimers(); });
function noEffects() { expect(m.send).not.toHaveBeenCalled(); expect(m.abstractSend).not.toHaveBeenCalled(); expect(m.fund).not.toHaveBeenCalled(); expect(m.queue).not.toHaveBeenCalled(); expect(m.success).not.toHaveBeenCalled(); }

it('shows unavailable immediately on SendMoney, preserves entered details and guards the handler', () => {
  render(<SendMoney />, { wrapper });
  expect(screen.getByRole('status')).toHaveTextContent('Sending is temporarily unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Select saved recipient' }));
  fireEvent.change(screen.getByLabelText('Amount (EUR)'), { target: { value: '12.50' } });
  fireEvent.change(screen.getByLabelText('Memo (Optional)'), { target: { value: 'Keep this note' } });
  expect(screen.getByRole('button', { name: 'Sending unavailable' })).toBeDisabled();
  // Invoke captured disabled handlers directly to test the guard independently of HTML.
  act(() => m.handlers.forEach(handler => handler()));
  expect(screen.getByLabelText('Amount (EUR)')).toHaveValue(12.5);
  expect(screen.getByLabelText('Memo (Optional)')).toHaveValue('Keep this note');
  expect(screen.getByText('Saved recipient')).toBeInTheDocument();
  noEffects();
});

it('contains Quick Pay review and its embedded top-up while preserving input', () => {
  render(<FiatPaymentForm />, { wrapper });
  expect(screen.getByRole('status')).toHaveTextContent('Sending is temporarily unavailable');
  const amount = screen.getByPlaceholderText('0.00');
  fireEvent.change(amount, { target: { value: '25' } });
  expect(screen.getByRole('button', { name: 'Sending unavailable' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Add Money' })).toBeDisabled();
  act(() => m.handlers.forEach(handler => handler()));
  expect(amount).toHaveValue(25);
  expect(screen.queryByText('Confirm Transfer')).not.toBeInTheDocument();
  noEffects();
});

it('does not mount simulated processing or complete the guided wizard', () => {
  vi.useFakeTimers(); const complete = vi.fn();
  render(<PaymentWizard onComplete={complete} />);
  expect(screen.getByRole('status')).toHaveTextContent('Sending is temporarily unavailable');
  expect(screen.getByRole('button', { name: 'Sending unavailable' })).toBeDisabled();
  act(() => { vi.advanceTimersByTime(10000); });
  expect(complete).not.toHaveBeenCalled(); expect(screen.queryByText('Payment Successful!')).not.toBeInTheDocument();
  noEffects();
});

it('never advances ProcessingStep or manufactures a transaction after timer advancement', () => {
  vi.useFakeTimers(); const next = vi.fn(); const processing = vi.fn();
  render(<ProcessingStep data={{ action: 'fund' }} onNext={next} onBack={vi.fn()} isProcessing={true} setIsProcessing={processing} />);
  act(() => { vi.advanceTimersByTime(10000); });
  expect(next).not.toHaveBeenCalled(); expect(processing).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('No payment completion has been verified');
  expect(screen.queryByText('Funds Added!')).not.toBeInTheDocument(); noEffects();
});

it('keeps templates available and the Guided tab unavailable on the mounted payments page', () => {
  render(<ModernPayments />, { wrapper });
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Guided' }), { button: 0, ctrlKey: false });
  expect(screen.getByText('Guided payments unavailable')).toBeInTheDocument();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Templates' }), { button: 0, ctrlKey: false });
  expect(screen.getByText('Saved templates available')).toBeInTheDocument();
  noEffects();
});
