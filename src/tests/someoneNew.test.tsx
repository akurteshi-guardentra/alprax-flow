import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ invoke: vi.fn(), username: 'my.name' as string | null }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: m.invoke } } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', email: 'me@example.invalid' } }) }));
vi.mock('@/hooks/useUsername', () => ({ useUsername: () => ({ username: m.username }) }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => ({ recipients: [], recipientsError: null, isLoading: false }) }));
vi.mock('@/hooks/useUserAccount', () => ({ useUserAccount: () => ({ currency: 'EUR', account: { currency: 'EUR', balance: 100 } }) }));
import SendMoney from '@/pages/SendMoney';

const friend = 'friend@example.invalid';
const answer = (...rows: object[]) => ({ data: { data: rows }, error: null });
const open = (entry = '/send-money') => render(<MemoryRouter initialEntries={[entry]}><SendMoney /></MemoryRouter>);
const search = async (email = friend) => {
  fireEvent.change(screen.getByLabelText('Their email or @username'), { target: { value: email } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Find them' })); });
};
beforeEach(() => { m.invoke.mockReset(); });
afterEach(cleanup);

it('finds a person, asks for a check, and still ends at a disabled send', async () => {
  m.invoke.mockResolvedValue(answer({ user_id: 'x', email: friend, has_stellar_account: true }));
  open();
  fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search(' Friend@Example.invalid\u200b '); // Copied from a chat app, with a character nobody can see.
  expect(m.invoke).toHaveBeenCalledExactlyOnceWith('find-user-by-email', { body: { query: friend } });
  expect(screen.getByText('Only send to people you know')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: "Yes, that's them" }));
  // Phones and computers each have their own row of amounts; the style sheet shows one.
  fireEvent.click(screen.getAllByRole('button', { name: '€50' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText(friend)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send €50.00' })).toBeDisabled();
  expect(m.invoke).toHaveBeenCalledOnce();
});

it('offers an invitation only when the server says nobody uses the email', async () => {
  m.invoke.mockResolvedValue(answer());
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search();
  expect(screen.getByText("They're not on Alprax yet")).toBeInTheDocument();
  expect(screen.getByText(/Create your account here: http.*\/signup$/)).toBeInTheDocument();
});

it.each([
  ['a server error', { data: null, error: new Error('down') }],
  ['a malformed answer', { data: {}, error: null }],
  ['an answer about someone else', answer({ email: 'other@example.invalid', has_stellar_account: true })],
])('does not claim the person is missing after %s', async (_name, response) => {
  m.invoke.mockResolvedValue(response);
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search();
  expect(screen.getByRole('alert')).toHaveTextContent("We can't search right now");
  expect(screen.queryByText("They're not on Alprax yet")).not.toBeInTheDocument();
});

it('shows the short name and country when the server shares them', async () => {
  m.invoke.mockResolvedValue(answer({ email: friend, display_name: 'Test P.', country: 'XK', has_stellar_account: true }));
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search();
  expect(screen.getByText('Test P.')).toBeInTheDocument();
  expect(screen.getByText('Kosovo')).toBeInTheDocument();
  expect(screen.getByText(friend)).toBeInTheDocument();
});

it('says to wait after too many searches', async () => {
  m.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error('limited'), { context: { status: 429 } }) });
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search();
  expect(screen.getByRole('alert')).toHaveTextContent('Please try again later');
});

it('stops at a person who has not finished setting up', async () => {
  m.invoke.mockResolvedValue(answer({ email: friend, has_stellar_account: false }));
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search();
  expect(screen.getByRole('status')).toHaveTextContent("They can't get money yet");
  expect(screen.queryByRole('button', { name: "Yes, that's them" })).not.toBeInTheDocument();
});

it('rejects your own or an incomplete email or username without searching', async () => {
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search('me@example.invalid'); expect(screen.getByRole('alert')).toHaveTextContent("That's your own email");
  await search('@My.Name'); expect(screen.getByRole('alert')).toHaveTextContent("That's your own username");
  await search('my friend'); expect(screen.getByRole('alert')).toHaveTextContent('Enter their full email or @username');
  expect(m.invoke).not.toHaveBeenCalled();
});

it('ignores a late answer for an email that was changed', async () => {
  let finish!: (value: unknown) => void;
  m.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search();
  fireEvent.change(screen.getByLabelText('Their email or @username'), { target: { value: 'second@example.invalid' } });
  await act(async () => { finish(answer({ email: friend, has_stellar_account: true })); });
  expect(screen.queryByText('Is this the right person?')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Their email or @username')).toHaveValue('second@example.invalid');
});

it('fills in the email from a shared link but waits for the person to search', () => {
  open('/send-money#to=friend%40example.invalid');
  expect(screen.getByLabelText('Their email or @username')).toHaveValue(friend);
  expect(m.invoke).not.toHaveBeenCalled();
});

it.each(['@Arben.K', 'arben.k'])('finds a person by username, typed as %s, without needing their email', async typed => {
  m.invoke.mockResolvedValue(answer({ user_id: 'x', email: null, display_name: 'Arben K.', country: 'XK', has_stellar_account: true }));
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search(typed);
  expect(m.invoke).toHaveBeenCalledExactlyOnceWith('find-user-by-email', { body: { query: '@arben.k' } });
  expect(screen.getByText('@arben.k')).toBeInTheDocument();
  expect(screen.getByText(/Check every letter with them first/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: "Yes, that's them" }));
  fireEvent.click(screen.getAllByRole('button', { name: '€50' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText('Their username')).toBeInTheDocument();
  expect(screen.getByText('@arben.k')).toBeInTheDocument();
});

it('says which username was not found, and does not trust an answer that carries an email', async () => {
  m.invoke.mockResolvedValueOnce(answer()).mockResolvedValueOnce(answer({ email: friend, has_stellar_account: true }));
  open(); fireEvent.click(screen.getByRole('button', { name: /^Send to someone new/ }));
  await search('@arben.kk');
  expect(screen.getByText("We can't find @arben.kk")).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await search('@arben.k');
  expect(screen.getByRole('alert')).toHaveTextContent("We can't search right now");
});

it('fills in a username from a shared link', () => {
  open('/send-money#to=%40arben.k');
  expect(screen.getByLabelText('Their email or @username')).toHaveValue('@arben.k');
});
