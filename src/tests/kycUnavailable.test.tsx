import { StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn(), from: vi.fn(), sdk: vi.fn(), fetch: vi.fn(), rpc: vi.fn(), invoke: vi.fn(), form: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession: mocks.getSession, getUser: mocks.getUser }, from: mocks.from, rpc: mocks.rpc, functions: { invoke: mocks.invoke } } }));
vi.mock('onfido-sdk-ui', () => ({ default: mocks.sdk, Onfido: { init: mocks.sdk } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'A' }, loading: false }) }));
vi.mock('@/components/kyc/KYCVerificationForm', () => ({ default: mocks.form }));
vi.mock('framer-motion', () => ({ motion: { div: ({children}: {children: React.ReactNode}) => <div>{children}</div> } }));
import OnfidoKYC from '@/components/kyc/OnfidoKYC';
import KYC from '@/pages/KYC';
beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('fetch', mocks.fetch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function expectNoCollection() {
  expect(mocks.getSession).not.toHaveBeenCalled(); expect(mocks.getUser).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.sdk).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.rpc).not.toHaveBeenCalled(); expect(mocks.invoke).not.toHaveBeenCalled(); expect(mocks.form).not.toHaveBeenCalled();
  expect(document.querySelector('input[type="file"]')).toBeNull(); expect(document.querySelector('video')).toBeNull();
}
describe('verification unavailable boundary', () => {
  it('direct Pro entrypoint is inert across StrictMode rerender and unmount', async () => {
    const completed = vi.fn(); const nextCompleted = vi.fn();
    const view = render(<StrictMode><OnfidoKYC onCompleted={completed} /></StrictMode>);
    expect(screen.getByRole('heading', { name: 'Pro verification unavailable' })).toBeTruthy();
    view.rerender(<StrictMode><OnfidoKYC onCompleted={nextCompleted} /></StrictMode>);
    await act(async () => { await Promise.resolve(); }); view.unmount();
    expect(completed).not.toHaveBeenCalled(); expect(nextCompleted).not.toHaveBeenCalled(); expectNoCollection();
  });
  it('explains that ID checks are closed without offering any upload', async () => {
    render(<StrictMode><QueryClientProvider client={new QueryClient()}><MemoryRouter><KYC /></MemoryRouter></QueryClientProvider></StrictMode>);
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Have your ID ready' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Nothing is collected here.');
    await act(async () => { await Promise.resolve(); }); expectNoCollection();
    expect(screen.queryByText(/ONFIDO_API_TOKEN|instant checks/)).toBeNull();
  });
});
