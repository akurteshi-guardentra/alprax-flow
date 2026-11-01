import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn(), from: vi.fn(), sdk: vi.fn(), fetch: vi.fn(), upload: vi.fn(), form: vi.fn(), refresh: vi.fn(), cancel: vi.fn(), navigate: vi.fn(), status: 'not_submitted' }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getSession: mocks.getSession, getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('onfido-sdk-ui', () => ({ default: mocks.sdk, Onfido: { init: mocks.sdk } }));
vi.mock('@/hooks/useKYC', () => ({ useKYC: () => ({ status: mocks.status, documents: [], isLoading: false, error: null, uploadDocument: mocks.upload, refreshKYCStatus: mocks.refresh, cancelVerification: mocks.cancel }) }));
vi.mock('@/components/kyc/KYCVerificationForm', () => ({ default: mocks.form }));
vi.mock('@/components/kyc/KYCStatus', () => ({ default: () => <div>Existing verification status</div> }));
vi.mock('@/components/kyc/AdminKYCVerification', () => ({ default: () => <div>Admin view</div> }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('framer-motion', () => ({ motion: { div: ({children}: {children: React.ReactNode}) => <div>{children}</div> } }));
import OnfidoKYC from '@/components/kyc/OnfidoKYC';
import KYC from '@/pages/KYC';
beforeEach(() => { vi.clearAllMocks(); mocks.status = 'not_submitted'; vi.stubGlobal('fetch', mocks.fetch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function expectNoCollection() {
  expect(mocks.getSession).not.toHaveBeenCalled(); expect(mocks.getUser).not.toHaveBeenCalled(); expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.sdk).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.upload).not.toHaveBeenCalled(); expect(mocks.form).not.toHaveBeenCalled();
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
  it('Basic tab explains unavailability before mounting any upload form', () => {
    render(<StrictMode><KYC /></StrictMode>);
    expect(screen.getByRole('heading', { name: 'Document upload unavailable' })).toBeTruthy();
    expect(screen.getByText('Existing verification status')).toBeTruthy(); expectNoCollection();
  });
  it('switching verification tabs never requests a token or collects files', async () => {
    render(<StrictMode><KYC /></StrictMode>);
    fireEvent.click(screen.getByRole('button', { name: 'Pro Verification' }));
    expect(screen.getByRole('heading', { name: 'Pro verification unavailable' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Basic Upload' }));
    expect(screen.getByRole('heading', { name: 'Document upload unavailable' })).toBeTruthy();
    await act(async () => { await Promise.resolve(); }); expect(mocks.refresh).not.toHaveBeenCalled(); expectNoCollection();
    expect(screen.queryByText(/ONFIDO_API_TOKEN|instant checks/)).toBeNull();
  });
  it('preserves verified status and dashboard navigation', () => {
    mocks.status = 'verified'; render(<KYC />);
    expect(screen.getByText('KYC Verification Complete')).toBeTruthy(); fireEvent.click(screen.getByRole('button', { name: 'Return to Dashboard' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/dashboard'); expectNoCollection();
  });
  it('preserves pending status without opening a collection flow', () => {
    mocks.status = 'pending'; render(<KYC />);
    expect(screen.getByText('Verification In Progress')).toBeTruthy(); expectNoCollection();
  });
});
