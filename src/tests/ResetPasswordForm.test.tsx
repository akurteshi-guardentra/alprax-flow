import { StrictMode, type HTMLAttributes } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real auth client forbidden in form tests'); });
vi.mock('@/contexts/AuthContext', () => { throw new Error('Auth context forbidden in form tests'); });
vi.mock('sonner', () => ({ toast: mocks }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children, className }: HTMLAttributes<HTMLDivElement>) => <div className={className}>{children}</div> } }));
import { ResetPasswordForm } from '@/components/auth/ResetPasswordForm';

const strong = 'StrongPassword123!';
const failure = 'Unable to reset your password. Open a fresh reset link and try again.';
function deferred() {
  let resolve!: (value: boolean) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<boolean>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function mount(capability?: (password: string) => Promise<boolean>) {
  return render(<StrictMode><ResetPasswordForm onSubmitPassword={capability} /></StrictMode>);
}
function fill(password = strong, confirmation = password) {
  fireEvent.change(screen.getByLabelText('New Password'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: confirmation } });
}
function submit() {
  const form = screen.getByLabelText('New Password').closest('form');
  if (!form) throw new Error('Missing reset form');
  fireEvent.submit(form);
}
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('ResetPasswordForm capability boundary', () => {
  it('renders with submission disabled when no capability was supplied', () => {
    mount();
    expect(screen.getByText('Enter your new password below')).toBeInTheDocument();
    fill();
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeDisabled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it.each([
    ['pass', 'At least 10 characters'],
    ['abcdefgh1', 'At least 10 characters'],
    ['abcdefghijk', 'Password is weak'],
    ['abcdefghi1', 'Password is good'],
    ['Password123', 'Password is strong'],
  ])('asks for the length first, then shows the strength score for %s', (password, label) => {
    mount(vi.fn());
    fill(password);
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryAllByText(/^Password is|^At least/)).toHaveLength(1);
  });

  it('shows mismatch and matching feedback and toggles both input types', () => {
    mount(vi.fn());
    fill(strong, 'different');
    expect(screen.getByText("Passwords don't match")).toBeInTheDocument();
    fill();
    expect(screen.getByText('Passwords match')).toBeInTheDocument();
    const toggles = screen.getAllByRole('button').filter(button => button.getAttribute('type') === 'button' && /show/i.test(button.getAttribute('aria-label') ?? button.textContent ?? ''));
    expect(toggles).toHaveLength(2);
    toggles.forEach(toggle => fireEvent.click(toggle));
    expect(screen.getByLabelText('New Password')).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Confirm Password')).toHaveAttribute('type', 'text');
    toggles.forEach(toggle => fireEvent.click(toggle));
    expect(screen.getByLabelText('New Password')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Confirm Password')).toHaveAttribute('type', 'password');
  });

  it.each([
    [strong, 'different', "Passwords don't match"],
    ['weak', 'weak', 'Please use a stronger password'],
  ])('rejects invalid input before invoking capability', (password, confirmation, message) => {
    const capability = vi.fn<() => Promise<boolean>>();
    mount(capability);
    fill(password, confirmation);
    submit();
    expect(mocks.error).toHaveBeenCalledWith(message);
    expect(capability).not.toHaveBeenCalled();
  });

  it('passes the password once, stays pending, then shows success only on true', async () => {
    const pending = deferred();
    const capability = vi.fn().mockReturnValue(pending.promise);
    mount(capability);
    fill();
    submit();
    submit();
    expect(capability).toHaveBeenCalledExactlyOnceWith(strong);
    expect(screen.getByRole('button', { name: 'Resetting...' })).toBeDisabled();
    expect(screen.queryByText('Password reset successful!')).not.toBeInTheDocument();
    await act(async () => pending.resolve(true));
    expect(screen.getByText('Password reset successful!')).toBeInTheDocument();
    expect(screen.queryByLabelText('New Password')).not.toBeInTheDocument();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it.each(['false', 'reject'] as const)('retains inputs and permits retry after %s capability result', async outcome => {
    const capability = vi.fn<() => Promise<boolean>>();
    if (outcome === 'false') capability.mockResolvedValueOnce(false);
    else capability.mockRejectedValueOnce(new Error('private backend detail'));
    capability.mockResolvedValueOnce(true);
    mount(capability);
    fill();
    submit();
    await waitFor(() => expect(mocks.error).toHaveBeenCalledExactlyOnceWith(failure));
    expect(screen.getByLabelText('New Password')).toHaveValue(strong);
    expect(screen.getByLabelText('Confirm Password')).toHaveValue(strong);
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeEnabled();
    expect(screen.queryByText('Password reset successful!')).not.toBeInTheDocument();
    submit();
    await screen.findByText('Password reset successful!');
    expect(capability).toHaveBeenCalledTimes(2);
  });

  it.each(['true', 'false', 'reject'] as const)('ignores late %s settlement after unmount', async outcome => {
    const pending = deferred();
    const capability = vi.fn().mockReturnValue(pending.promise);
    const view = mount(capability);
    fill();
    submit();
    view.unmount();
    await act(async () => {
      if (outcome === 'reject') pending.reject(null);
      else pending.resolve(outcome === 'true');
    });
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
    expect(view.container).toBeEmptyDOMElement();
  });
});
