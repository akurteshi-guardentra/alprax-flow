import { type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ send: vi.fn(), abstractSend: vi.fn(), fund: vi.fn(), queue: vi.fn(), success: vi.fn(), error: vi.fn(), handlers: [] as Array<() => void> }));
vi.mock('@/lib/stellar/payment', () => ({ sendPayment: m.send }));
vi.mock('@/services/payment/AbstractPaymentService', () => ({ AbstractPaymentService: { sendPayment: m.abstractSend } }));
vi.mock('@/services/TransactionQueueService', () => ({ TransactionQueueService: { queueTransaction: m.queue } }));
vi.mock('@/hooks/useUserAccount', () => ({ useUserAccount: () => ({ currency: 'EUR', account: { currency: 'EUR', balance: 100 } }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => ({ recipientsError: null, isLoading: false, recipients: [
  { id: 'saved', user_id: 'owner', recipient_name: 'Saved recipient', country: 'Kosovo' },
  { id: 'foreign', user_id: 'someone-else', recipient_name: 'Foreign recipient', country: 'Kosovo' },
] }) }));
vi.mock('@/components/app/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/app/ui')>();
  return { ...actual, AppButton: (props: Parameters<typeof actual.AppButton>[0]) => {
    if (props.disabled && props.onClick) m.handlers.push(props.onClick as unknown as () => void);
    return <actual.AppButton {...props} />;
  } };
});
vi.mock('@/components/app/SlideToSend', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/app/SlideToSend')>();
  return { SlideToSend: (props: Parameters<typeof actual.SlideToSend>[0]) => {
    if (props.disabled) m.handlers.push(props.onSend);
    return <actual.SlideToSend {...props} />;
  } };
});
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

it('walks through SendMoney to a disabled send, shows no made-up costs and guards the handler', () => {
  render(<SendMoney />, { wrapper });
  expect(screen.queryByText('Foreign recipient')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Saved recipient/ }));
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Amount in euros'), { target: { value: '12,50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByRole('status')).toHaveTextContent('Sending is not available yet');
  expect(screen.getByText('Not set yet')).toBeInTheDocument();
  const send = screen.getByRole('button', { name: 'Send €12.50' });
  expect(send).toBeDisabled();
  // Invoke captured disabled handlers directly to test the guard independently of HTML.
  m.error.mockClear();
  act(() => m.handlers.forEach(handler => handler()));
  expect(m.error).toHaveBeenCalledWith('Sending is not available yet. Nothing was sent.');
  expect(screen.getByRole('button', { name: 'Send €12.50' })).toBeDisabled();
  noEffects();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByLabelText('Amount in euros')).toHaveValue('12.50');
});

it('stops at the amount step when the amount is over the balance', () => {
  render(<SendMoney />, { wrapper });
  fireEvent.click(screen.getByRole('button', { name: /Saved recipient/ }));
  fireEvent.change(screen.getByLabelText('Amount in euros'), { target: { value: '100.01' } });
  expect(screen.getByRole('alert')).toHaveTextContent("That's more than the €100.00 you have");
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
});

it('uses only a saved person of this owner when one is passed in', () => {
  const open = (id: string) => render(<MemoryRouter initialEntries={[{ pathname: '/send-money', state: { selectedContact: { id, recipient_name: 'Injected name' } } }]}><SendMoney /></MemoryRouter>);
  open('foreign');
  expect(screen.getByText('Who is it for?')).toBeInTheDocument();
  cleanup();
  open('saved');
  expect(screen.getByLabelText('Amount in euros')).toBeInTheDocument();
  expect(screen.getByText('To Saved in Kosovo')).toBeInTheDocument();
  expect(screen.queryByText(/Injected/)).not.toBeInTheDocument();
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
