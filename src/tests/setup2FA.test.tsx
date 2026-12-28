import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  list: vi.fn(), enroll: vi.fn(), verify: vi.fn(), unenroll: vi.fn(), refresh: vi.fn(), invoke: vi.fn(), error: vi.fn(), success: vi.fn(),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  functions: { invoke: m.invoke },
  auth: { refreshSession: m.refresh, mfa: { listFactors: m.list, enroll: m.enroll, challengeAndVerify: m.verify, unenroll: m.unenroll } },
} }));
vi.mock('sonner', () => ({ toast: { error: m.error, success: m.success } }));
import Setup2FA from '@/pages/Setup2FA';
import { TwoFactorForm } from '@/components/auth/TwoFactorForm';

const app = { id: 'app', status: 'verified', factor_type: 'totp' };
const factors = (...all: (typeof app)[]) => ({ data: { all, totp: all.filter(factor => factor.status === 'verified') }, error: null });
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const type = async (value: string) => fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value } });
beforeEach(() => {
  vi.resetAllMocks();
  m.list.mockResolvedValue(factors());
  m.invoke.mockResolvedValue({ data: { code: '7K3M-9QXT-W2BD-5HNR-C8VA' }, error: null });
  m.enroll.mockResolvedValue({ data: { id: 'app', totp: { uri: 'otpauth://totp/Alprax:me?secret=ABC234', secret: 'ABC234' } }, error: null });
  m.verify.mockResolvedValue({ error: null }); m.unenroll.mockResolvedValue({ error: null }); m.refresh.mockResolvedValue({ error: null });
});
afterEach(cleanup);
const mount = () => render(<MemoryRouter><Setup2FA /></MemoryRouter>);

it('gives the recovery code first, then adds the app, and is on only after a right code', async () => {
  m.list.mockResolvedValueOnce(factors()).mockResolvedValue(factors({ ...app, id: 'unfinished', status: 'unverified' }));
  m.verify.mockResolvedValueOnce({ error: { code: 'mfa_verification_failed' } });
  mount();
  await press('Set it up');
  expect(await screen.findByText('7K3M-9QXT-W2BD-5HNR-C8VA')).toBeInTheDocument();
  expect(m.enroll).not.toHaveBeenCalled();
  await press("I've written it down");
  expect(await screen.findByRole('img', { name: 'Code for your sign-in app' })).toBeInTheDocument();
  expect(m.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: 'unfinished' });
  expect(screen.getByText('ABC234')).toBeInTheDocument();
  await press('Continue');
  await type('000000'); await press('Turn on sign-in codes');
  await waitFor(() => expect(m.error).toHaveBeenCalledOnce());
  expect(screen.queryByRole('heading', { name: 'Sign-in codes are on' })).toBeNull();
  await type('123456'); await press('Turn on sign-in codes');
  expect(await screen.findByRole('heading', { name: 'Sign-in codes are on' })).toBeInTheDocument();
  expect(m.verify).toHaveBeenLastCalledWith({ factorId: 'app', code: '123456' });
});
it('adds no app when there is no recovery code', async () => {
  m.invoke.mockResolvedValue({ data: null, error: new Error('down') });
  mount();
  await press('Set it up');
  await waitFor(() => expect(m.error).toHaveBeenCalledOnce());
  expect(screen.getByRole('button', { name: 'Set it up' })).toBeEnabled();
  expect(m.enroll).not.toHaveBeenCalled();
});
it('turns off only with a right code, and can replace the recovery code without touching the app', async () => {
  m.list.mockResolvedValue(factors(app));
  m.verify.mockResolvedValueOnce({ error: { code: 'mfa_verification_failed' } });
  mount();
  await press('Get a new recovery code'); await press("I've written it down");
  expect(m.enroll).not.toHaveBeenCalled();
  await press('Turn off sign-in codes');
  await type('000000'); await press('Turn off');
  await waitFor(() => expect(m.error).toHaveBeenCalledOnce());
  expect(m.unenroll).not.toHaveBeenCalled();
  await type('123456'); await press('Turn off');
  expect(await screen.findByRole('button', { name: 'Set it up' })).toBeInTheDocument();
  expect(m.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: 'app' });
  expect(m.refresh).toHaveBeenCalledOnce();
});
it('never guesses whether codes are on when it cannot find out', async () => {
  m.list.mockResolvedValueOnce({ data: null, error: new Error('offline') });
  mount();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  await press('Try again');
  expect(await screen.findByRole('button', { name: 'Set it up' })).toBeInTheDocument();
});
it('offers the recovery code on the code screen', () => {
  const change = vi.fn();
  render(<TwoFactorForm twoFactorCode="" setTwoFactorCode={change} isLoading={false} onSubmit={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: "I don't have my app anymore" }));
  fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: '7k3m-9qxt' } });
  expect(change).toHaveBeenLastCalledWith('7k3m-9qxt');
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
});
