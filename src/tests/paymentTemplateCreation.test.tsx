import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ add: vi.fn(), success: vi.fn(), error: vi.fn(),
  recipients: [{ id: 'owned-recipient', user_id: 'A', recipient_name: 'Saved recipient' }], loading: false, failure: null as Error | null }));
vi.mock('@/hooks/useTransferTemplates', () => ({ useTransferTemplates: () => ({ templates: [], isLoading: false, addTemplate: m.add, deleteTemplate: vi.fn(), isAdding: false, isDeleting: false }) }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => ({ recipients: m.recipients, isLoading: m.loading, recipientsError: m.failure }) }));
vi.mock('sonner', () => ({ toast: { success: m.success, error: m.error } }));
vi.mock('@/components/ui/select', () => ({
  Select: ({ children, value, onValueChange }: { children: ReactNode; value: string; onValueChange: (value: string) => void }) => <select aria-label="Frequency" value={value} onChange={event => onValueChange(event.target.value)}>{children}</select>,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => <option value={value}>{children}</option>,
  SelectTrigger: () => null, SelectValue: () => null,
}));
import { PaymentTemplates } from '@/components/payment-hub/PaymentTemplates';
const page = () => <PaymentTemplates onUseTemplate={vi.fn()} />;
function open() { fireEvent.click(screen.getByRole('button', { name: /^Create$/ })); }
function fill() {
  fireEvent.change(screen.getByLabelText('Template Name'), { target: { value: 'Monthly rent' } });
  fireEvent.change(screen.getByLabelText('Recipient'), { target: { value: 'owned-recipient' } });
  fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '25.50' } });
}
beforeEach(() => { vi.resetAllMocks(); m.recipients = [{ id: 'owned-recipient', user_id: 'A', recipient_name: 'Saved recipient' }]; m.loading = false; m.failure = null; });
afterEach(cleanup);

it('sends an owned recipient ID and remains open while saving without duplicate submissions', () => {
  render(page()); open(); fill();
  fireEvent.click(screen.getByRole('button', { name: 'Create Template' }));
  expect(m.add).toHaveBeenCalledTimes(1);
  expect(m.add.mock.calls[0][0]).toMatchObject({ recipient_id: 'owned-recipient', amount: 25.5, name: 'Monthly rent', frequency: 'monthly' });
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Creating...' }));
  expect(m.add).toHaveBeenCalledTimes(1); expect(m.success).not.toHaveBeenCalled();
});

it('preserves fields on failure and closes/resets only after success', () => {
  render(page()); open(); fill(); fireEvent.click(screen.getByRole('button', { name: 'Create Template' }));
  act(() => m.add.mock.calls[0][1].onError(new Error('failed')));
  expect(screen.getByLabelText('Template Name')).toHaveValue('Monthly rent');
  expect(screen.getByLabelText('Amount')).toHaveValue(25.5);
  expect(screen.getByLabelText('Recipient')).toHaveValue('owned-recipient');
  fireEvent.click(screen.getByRole('button', { name: 'Create Template' }));
  act(() => m.add.mock.calls[1][1].onSuccess());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  open(); expect(screen.getByLabelText('Template Name')).toHaveValue('');
  expect(screen.getByLabelText('Recipient')).toHaveValue('');
  expect(m.success).not.toHaveBeenCalled();
});

it.each(['empty', 'loading', 'error'])('disables submission for %s recipients and shows the reason', state => {
  m.recipients = []; m.loading = state === 'loading'; m.failure = state === 'error' ? new Error('offline') : null;
  render(page()); open();
  expect(screen.getByRole('button', { name: 'Create Template' })).toBeDisabled();
  expect(screen.getByText(state === 'loading' ? 'Loading saved recipients...' : state === 'error' ? 'Saved recipients could not be loaded. Please try again.' : 'Add a saved recipient before creating a template.')).toBeInTheDocument();
  expect(m.add).not.toHaveBeenCalled();
});

it.each(['0', '-1', 'Infinity'])('rejects invalid amount %s', amount => {
  render(page()); open(); fill(); fireEvent.change(screen.getByLabelText('Amount'), { target: { value: amount } });
  fireEvent.click(screen.getByRole('button', { name: 'Create Template' }));
  expect(m.add).not.toHaveBeenCalled(); expect(m.error).toHaveBeenCalled();
});

it('rejects a selection no longer present in the owned list', () => {
  const view = render(page()); open(); fill();
  m.recipients = [{ id: 'B-recipient', user_id: 'B', recipient_name: 'Other owner recipient' }]; view.rerender(page());
  expect(screen.getByRole('button', { name: 'Create Template' })).toBeDisabled();
  expect(m.add).not.toHaveBeenCalled();
});

it('ignores a late completion after unmount', () => {
  const view = render(page()); open(); fill(); fireEvent.click(screen.getByRole('button', { name: 'Create Template' }));
  const callback = m.add.mock.calls[0][1].onSuccess;
  view.unmount(); render(page()); open(); fill();
  act(() => callback());
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.getByLabelText('Template Name')).toHaveValue('Monthly rent');
  expect(m.success).not.toHaveBeenCalled();
});


it.each(['once', 'quarterly'])('submits the supported %s frequency with a valid optional date', frequency => {
  render(page()); open(); fill();
  fireEvent.change(screen.getByLabelText('Frequency'), { target: { value: frequency } });
  const next = new Date(); next.setMonth(next.getMonth() + 3);
  fireEvent.click(screen.getByRole('button', { name: 'Create Template' }));
  const payload = m.add.mock.calls[0][0];
  expect(payload.frequency).toBe(frequency);
  if (frequency === 'once') expect(payload).not.toHaveProperty('next_transfer_date');
  else expect(payload.next_transfer_date).toBe(next.toISOString().split('T')[0]);
});
