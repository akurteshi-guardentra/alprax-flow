import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/integrations/supabase/client', () => { throw new Error('Auth and table access forbidden'); });
vi.mock('@supabase/supabase-js', () => { throw new Error('Real SDK forbidden'); });
vi.mock('otplib', () => { throw new Error('Secret generation and verification forbidden'); });
vi.mock('qrcode', () => { throw new Error('Enrollment QR generation forbidden'); });
vi.mock('@/components/auth/QRCodeDisplay', () => { throw new Error('Enrollment QR component forbidden'); });
vi.mock('@/components/auth/SetupVerificationForm', () => { throw new Error('Enrollment form forbidden'); });
vi.mock('sonner', () => { throw new Error('Enrollment notices forbidden'); });
import Setup2FA from '@/pages/Setup2FA';
function mount() {
  return render(<StrictMode><MemoryRouter initialEntries={['/settings', '/setup-2fa']} initialIndex={1} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes><Route path="/setup-2fa" element={<Setup2FA />} /><Route path="/settings" element={<h1>Settings fixture</h1>} /></Routes>
  </MemoryRouter></StrictMode>);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
it('shows unavailable enrollment without generating secrets, requesting codes or making calls', () => {
  const { container } = mount();
  expect(screen.getByRole('heading', { name: 'Two-factor setup unavailable' })).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('No enrollment can be started from this screen.');
  const setup = screen.getByRole('button', { name: 'Setup unavailable' });
  expect(setup).toBeDisabled();
  fireEvent.click(setup);
  act(() => vi.advanceTimersByTime(10000));
  expect(container.querySelector('form, input, img, canvas')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByText(/successfully|Secure your account/)).not.toBeInTheDocument();
});
it('returns to the previous settings page without enrollment work', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('heading', { name: 'Settings fixture' })).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
it('leaves no delayed enrollment activity after unmount', () => {
  const view = mount();
  view.unmount();
  act(() => vi.advanceTimersByTime(10000));
  expect(fetch).not.toHaveBeenCalled();
  expect(view.container).toBeEmptyDOMElement();
});
