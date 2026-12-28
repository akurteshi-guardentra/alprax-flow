import { StrictMode, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ reset: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { resetPasswordForEmail: mocks.reset } } }));
vi.mock('@supabase/supabase-js', () => { throw new Error('SDK forbidden'); });
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('framer-motion', () => ({ motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> }, AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</> }));
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm';
function deferred() {
  let resolve!: (value: { error: Error | null }) => void;
  const promise = new Promise<{ error: Error | null }>(done => { resolve = done; });
  return { promise, resolve };
}
function submit() {
  const input = screen.getByPlaceholderText('Enter your email');
  fireEvent.change(input, { target: { value: 'fixture@example.invalid' } });
  const form = input.closest('form'); if (!form) throw new Error('Missing form');
  fireEvent.submit(form); return { input, form };
}
beforeEach(() => { vi.resetAllMocks(); mocks.reset.mockResolvedValue({ error: null }); });
describe('isolated reset request lifecycle', () => {
  it('returns without sending', () => {
    const back = vi.fn(); render(<ForgotPasswordForm onBackToLogin={back} />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(back).toHaveBeenCalledTimes(1); expect(mocks.reset).not.toHaveBeenCalled();
  });
  it('coalesces form events and attributes success to the captured address', async () => {
    const request = deferred(); mocks.reset.mockReturnValue(request.promise);
    render(<StrictMode><ForgotPasswordForm onBackToLogin={vi.fn()} /></StrictMode>);
    const { input, form } = submit(); fireEvent.submit(form); fireEvent.submit(form);
    expect(mocks.reset).toHaveBeenCalledTimes(1);
    expect(mocks.reset).toHaveBeenCalledWith('fixture@example.invalid', { redirectTo: expect.stringMatching(/\/reset-password$/) });
    expect(input).toBeDisabled(); expect(screen.getByRole('button', { name: 'Sending...' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'different@example.invalid' } });
    await act(async () => request.resolve({ error: null }));
    expect(screen.getByText('fixture@example.invalid')).toBeInTheDocument(); expect(mocks.success).toHaveBeenCalledTimes(1);
  });
  it.each(['returned', 'rejected'])('sanitizes %s errors and permits retry', async mode => {
    if (mode === 'returned') mocks.reset.mockResolvedValueOnce({ error: new Error('private detail') });
    else mocks.reset.mockRejectedValueOnce(new Error('private detail'));
    render(<ForgotPasswordForm onBackToLogin={vi.fn()} />); const { form } = submit();
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('Failed to send password reset email'));
    expect(mocks.success).not.toHaveBeenCalled(); fireEvent.submit(form);
    await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument());
    expect(mocks.reset).toHaveBeenCalledTimes(2);
  });
  it.each(['back', 'unmount'])('suppresses late success after %s', async exit => {
    const request = deferred(); mocks.reset.mockReturnValue(request.promise);
    const view = render(<ForgotPasswordForm onBackToLogin={vi.fn()} />); submit();
    if (exit === 'back') fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' })); else view.unmount();
    await act(async () => request.resolve({ error: null }));
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
    expect(screen.queryByText('Check your email')).not.toBeInTheDocument();
  });
  it('suppresses late failure after leaving', async () => {
    const request = deferred(); mocks.reset.mockReturnValue(request.promise);
    render(<ForgotPasswordForm onBackToLogin={vi.fn()} />); submit();
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    await act(async () => request.resolve({ error: new Error('private failure') })); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('prevents overlapping resends and permits retry after failure', async () => {
    render(<ForgotPasswordForm onBackToLogin={vi.fn()} />); submit();
    await waitFor(() => expect(screen.getByText('Check your email')).toBeInTheDocument());
    const request = deferred(); mocks.reset.mockReturnValueOnce(request.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Send it again' }));
    const sending = screen.getByRole('button', { name: 'Sending...' }); expect(sending).toBeDisabled(); fireEvent.click(sending);
    expect(mocks.reset).toHaveBeenCalledTimes(2);
    await act(async () => request.resolve({ error: new Error('failure') }));
    fireEvent.click(screen.getByRole('button', { name: 'Send it again' }));
    await waitFor(() => expect(mocks.reset).toHaveBeenCalledTimes(3));
    expect(mocks.reset.mock.calls.every(([email]) => email === 'fixture@example.invalid')).toBe(true);
  });
});
