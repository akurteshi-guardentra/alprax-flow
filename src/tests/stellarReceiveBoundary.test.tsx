import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { payLinkEuros, payLinkHandle } from '@/lib/pay-link';

const mocks = vi.hoisted(() => ({
  user: { email: 'ana@example.invalid', user_metadata: { first_name: 'Ana', last_name: 'Test' } } as { email: string; user_metadata: Record<string, string> } | null,
  publicKey: 'public-address' as string | undefined, unavailable: false, copy: vi.fn(),
  username: null as string | null | undefined, failed: false,
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: mocks.publicKey, isLoading: false, accountsUnavailable: mocks.unavailable }) }));
vi.mock('@/hooks/useUsername', () => ({ useUsername: () => ({ username: mocks.username, failed: mocks.failed }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import ReceiveMoney from '@/pages/ReceiveMoney';

const account = (email: string) => ({ email, user_metadata: {} });
const view = () => <MemoryRouter><ReceiveMoney /></MemoryRouter>;
const link = () => screen.getByRole('img', { name: 'Your code' }).getAttribute('data-link') ?? '';
beforeEach(() => {
  mocks.user = { email: 'ana@example.invalid', user_metadata: { first_name: 'Ana', last_name: 'Test' } };
  mocks.publicKey = 'public-address'; mocks.unavailable = false; mocks.username = null; mocks.failed = false; mocks.copy.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', () => { throw Error('Network forbidden'); });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.copy } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

it('encodes a link to this person, keeps the email out of server requests and labels test money', () => {
  const { container } = render(view());
  const url = new URL(link());
  expect(url.pathname + url.search).toBe('/send-money');
  expect(payLinkHandle(url.hash)).toBe('ana@example.invalid');
  expect(screen.getByText(/Test money only for now/)).toBeInTheDocument();
  expect(container.innerHTML).not.toContain('public-address');
  expect(container.textContent).not.toMatch(/stellar|xlm|crypto|wallet/i);
});
it('shows only the current account after a switch, and nothing after sign-out', () => {
  const rendered = render(view());
  mocks.user = account('bea@example.invalid'); rendered.rerender(view());
  expect(payLinkHandle(new URL(link()).hash)).toBe('bea@example.invalid');
  expect(screen.queryByText('ana@example.invalid')).not.toBeInTheDocument();
  mocks.user = null; mocks.publicKey = undefined; rendered.rerender(view());
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});
it('shows no code when the account is not set up or cannot be loaded', () => {
  mocks.publicKey = undefined;
  const rendered = render(view());
  expect(screen.getByText(/isn't ready to get money yet/)).toBeInTheDocument();
  mocks.unavailable = true; rendered.rerender(view());
  expect(screen.getByRole('alert')).toHaveTextContent("We can't show your code right now");
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});
it('copies the email and the link', async () => {
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Copy my email' }));
  await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('ana@example.invalid'));
  fireEvent.click(screen.getByRole('button', { name: 'Share my link' }));
  await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith(link()));
});
it('shares the username instead of the email once there is one', async () => {
  mocks.username = 'ana.test';
  const { container } = render(view());
  expect(payLinkHandle(new URL(link()).hash)).toBe('@ana.test');
  expect(container.innerHTML).not.toContain('ana@example.invalid');
  fireEvent.click(screen.getByRole('button', { name: 'Copy my username' }));
  await waitFor(() => expect(mocks.copy).toHaveBeenCalledWith('@ana.test'));
});
it('waits to know the username before it shows the email', () => {
  mocks.username = undefined;
  const rendered = render(view());
  expect(rendered.container.innerHTML).not.toContain('ana@example.invalid');
  mocks.failed = true; rendered.rerender(view());
  expect(payLinkHandle(new URL(link()).hash)).toBe('ana@example.invalid');
});
it('asks for a set amount only while that is switched on', () => {
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Set an amount' }));
  expect(screen.getByRole('button', { name: 'Show my code' })).toBeDisabled();
  const field = screen.getByLabelText('Amount in euros');
  fireEvent.change(field, { target: { value: '12,50' } });
  fireEvent.change(field, { target: { value: '12.505' } });
  expect(field).toHaveValue('12.50');
  fireEvent.click(screen.getByRole('button', { name: 'Show my code' }));
  expect(payLinkEuros(new URL(link()).hash)).toBe('12.50');
  expect(payLinkHandle(new URL(link()).hash)).toBe('ana@example.invalid');
  expect(screen.getByRole('status')).toHaveTextContent('Asks for €12.50');
  fireEvent.click(screen.getByRole('button', { name: 'No set amount' }));
  expect(link()).not.toContain('eur=');
});
it.each(['', '0', '0.00', '-5', '1e5', '12.505', '99999999', 'abc', '5&to=x'])('ignores an amount in a link that is not usable: %s', amount => {
  expect(payLinkEuros(`#to=ana&eur=${encodeURIComponent(amount)}`)).toBe('');
});
