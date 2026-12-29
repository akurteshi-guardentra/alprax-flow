import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

const mocks = vi.hoisted(() => ({ user: { id: 'A' } as { id: string } | null, answers: {} as Record<string, unknown>, rpc: vi.fn(), error: vi.fn(), success: vi.fn(), go: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user, loading: false }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('react-router-dom', async original => ({ ...await original<typeof import('react-router-dom')>(), useNavigate: () => mocks.go }));
import Notifications from '@/pages/Notifications';
import WriteToUs from '@/pages/WriteToUs';
import YourData from '@/pages/YourData';

const AT = '2026-12-27T10:00:00.123456+00:00';
const show = (page: ReactElement) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>);
};
const calls = (name: string) => mocks.rpc.mock.calls.filter(call => call[0] === name).map(call => call[1]);
beforeEach(() => {
  mocks.user = { id: 'A' };
  mocks.answers = { my_notices: { unread: 1, off: ['delivered'], notices: [{ id: '1', kind: 'arrived', person: 'Lena H.', at: AT, new: true }, { id: '2', kind: 'later_kind', person: null, at: AT, new: false }] },
    read_my_notices: null, switch_notice: null, my_help_messages: [], send_help_message: 'sent', my_data: { profile: { full_name: 'Ana' } }, my_account_closing: null, close_my_account: AT };
  mocks.rpc.mockImplementation(async (name: string) => mocks.answers[name] instanceof Error ? { data: null, error: mocks.answers[name] } : { data: mocks.answers[name], error: null });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

it('lists what happened, marks it as read up to the newest one and leaves out kinds it does not know', async () => {
  show(<Notifications />);
  expect(await screen.findByText('Lena H. sent you money')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(3); // One notice and two switches.
  await waitFor(() => expect(calls('read_my_notices')).toEqual([{ p_until: AT }]));
  expect(screen.getByText('New')).toBeInTheDocument();
});
it('switches a notice only once the server kept it', async () => {
  show(<Notifications />);
  const arrives = await screen.findByRole('switch', { name: 'Money arrives' });
  expect(screen.getByRole('switch', { name: 'Money delivered' })).toHaveAttribute('aria-checked', 'false');
  mocks.answers.switch_notice = new Error('private');
  fireEvent.click(arrives);
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("That couldn't be saved. Please try again."));
  expect(arrives).toHaveAttribute('aria-checked', 'true');
  mocks.answers.switch_notice = null;
  fireEvent.click(arrives);
  await waitFor(() => expect(arrives).toHaveAttribute('aria-checked', 'false'));
  expect(calls('switch_notice')).toEqual([{ p_kind: 'arrived', p_on: false }, { p_kind: 'arrived', p_on: false }]);
});
it('sends a message once and keeps the words when that fails', async () => {
  show(<WriteToUs />);
  const field = screen.getByLabelText('Your message'), button = screen.getByRole('button', { name: 'Send message' });
  expect(button).toBeDisabled();
  fireEvent.change(field, { target: { value: 'Where is it?' } });
  mocks.answers.send_help_message = new Error('private');
  fireEvent.click(button);
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Your message wasn't sent. Please try again."));
  expect(field).toHaveValue('Where is it?');
  mocks.answers.send_help_message = 'sent';
  fireEvent.click(button); fireEvent.click(button);
  await waitFor(() => expect(field).toHaveValue(''));
  expect(calls('send_help_message')).toHaveLength(2);
});
it('shows earlier messages with their answers as plain text', async () => {
  mocks.answers.my_help_messages = [{ id: '1', body: '<b>Hi</b>', sent_at: AT, answer: 'Hello!', answered_at: AT }, { id: '2', body: 'Again', sent_at: AT, answer: null, answered_at: null }];
  show(<WriteToUs />);
  fireEvent.click(await screen.findByRole('button', { name: 'Your messages (2)' }));
  expect(await screen.findByText('<b>Hi</b>')).toBeInTheDocument();
  expect(screen.getByText('Hello!')).toBeInTheDocument();
  expect(screen.getAllByText('Not answered yet')).toHaveLength(1);
});
it('asks twice before it closes an account, and can take it back', async () => {
  show(<YourData />);
  fireEvent.click(await screen.findByRole('button', { name: 'Close my account' }));
  expect(calls('close_my_account')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Yes, close it' }));
  expect(await screen.findByText('You asked us to close it')).toBeInTheDocument();
  mocks.answers.close_my_account = null;
  fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }));
  expect(await screen.findByRole('button', { name: 'Close my account' })).toBeInTheDocument();
  expect(calls('close_my_account')).toEqual([{ p_close: true }, { p_close: false }]);
});
it('saves the data as a file, or says that it could not', async () => {
  const made = vi.fn((_: Blob) => 'blob:x');
  Object.assign(URL, { createObjectURL: made, revokeObjectURL: vi.fn() });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  show(<YourData />);
  fireEvent.click(screen.getByRole('button', { name: 'Download' }));
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(made.mock.calls[0][0].size).toBeGreaterThan(10);
  mocks.answers.my_data = new Error('private');
  fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("We couldn't get your data. Please try again."));
  expect(click).toHaveBeenCalledOnce();
});
