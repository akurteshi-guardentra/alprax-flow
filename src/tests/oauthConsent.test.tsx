import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OAuthConsent from '@/pages/OAuthConsent';

const auth = vi.hoisted(() => ({ getSession: vi.fn(), oauth: {
  getAuthorizationDetails: vi.fn(), approveAuthorization: vi.fn(), denyAuthorization: vi.fn(),
} }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth } }));
vi.mock('@/components/layout/UnifiedLayout', () => ({ UnifiedLayout: ({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) => <main><h1>{title}</h1><p>{subtitle}</p>{children}</main> }));
const session = { data: { session: { user: { id: 'synthetic' } } }, error: null };
const details = { authorization_id: 'one', client: { name: 'Test Client' }, scope: 'openid' };
function Page() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate('/consent?authorization_id=two')}>Next request</button><OAuthConsent /></>;
}
function mount(path = '/consent?authorization_id=one') {
  return render(<MemoryRouter initialEntries={[path]}><Page /></MemoryRouter>);
}
beforeEach(() => {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  auth.getSession.mockReset().mockResolvedValue(session);
  auth.oauth.getAuthorizationDetails.mockReset().mockImplementation(id => Promise.resolve({ data: { ...details, authorization_id: id }, error: null }));
  auth.oauth.approveAuthorization.mockReset();
  auth.oauth.denyAuthorization.mockReset();
});

describe('OAuth consent lifecycle', () => {
  it('rejects a missing authorization ID without fetching a session', async () => {
    mount('/consent');
    expect(await screen.findByRole('heading', { name: 'Authorization error' })).toBeInTheDocument();
    expect(auth.getSession).not.toHaveBeenCalled();
  });
  it('handles a failed session lookup', async () => {
    auth.getSession.mockRejectedValue(new Error('Session unavailable'));
    mount();
    expect(await screen.findByRole('heading', { name: 'Authorization error' })).toBeInTheDocument();
    expect(auth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
  });
  it('does not load the request before the sign-in code was entered', async () => {
    const user = { id: 'synthetic', factors: [{ id: 'f', status: 'verified', factor_type: 'totp' }] };
    auth.getSession.mockResolvedValue({ data: { session: { access_token: `h.${btoa('{"aal":"aal1"}')}.s`, user } }, error: null });
    mount();
    await act(async () => { await Promise.resolve(); });
    expect(auth.getSession).toHaveBeenCalled();
    expect(auth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
  });
  it('ignores a session lookup after unmount', async () => {
    let resolve!: (value: typeof session) => void;
    auth.getSession.mockReturnValue(new Promise(done => { resolve = done; }));
    const { unmount } = mount();
    unmount();
    await act(async () => { resolve(session); });
    expect(auth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
  });
  it('ignores stale details after switching authorization requests', async () => {
    let reject!: (error: Error) => void;
    auth.oauth.getAuthorizationDetails.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    mount();
    await waitFor(() => expect(auth.oauth.getAuthorizationDetails).toHaveBeenCalledWith('one'));
    fireEvent.click(screen.getByText('Next request'));
    expect(await screen.findByText('Allow Test Client to act as you?')).toBeInTheDocument();
    await act(async () => { reject(new Error('Stale failure')); });
    expect(screen.queryByRole('heading', { name: 'Authorization error' })).not.toBeInTheDocument();
  });
  it.each(['Approve', 'Deny'])('handles %s without SDK auto-navigation and reports missing redirects', async label => {
    const method = label === 'Approve' ? auth.oauth.approveAuthorization : auth.oauth.denyAuthorization;
    method.mockResolvedValue({ data: null, error: null });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(method).toHaveBeenCalledWith('one', { skipBrowserRedirect: true }));
    expect(await screen.findByRole('heading', { name: 'Authorization error' })).toBeInTheDocument();
  });
  it.each(['resolve', 'reject'])('ignores a stale decision %s after changing requests', async outcome => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    auth.oauth.approveAuthorization.mockReturnValue(new Promise((done, fail) => { resolve = done; reject = fail; }));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByText('Next request'));
    await waitFor(() => expect(auth.oauth.getAuthorizationDetails).toHaveBeenCalledWith('two'));
    await act(async () => {
      if (outcome === 'resolve') resolve({ data: { redirect_url: window.location.href + '#stale' }, error: null });
      else reject(new Error('Stale decision'));
    });
    expect(screen.queryByRole('heading', { name: 'Authorization error' })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Approve' })).not.toBeDisabled();
    expect(window.location.hash).toBe('');
  });
  it.each(['Approve', 'Deny'])('follows the current %s redirect once', async label => {
    const method = label === 'Approve' ? auth.oauth.approveAuthorization : auth.oauth.denyAuthorization;
    method.mockResolvedValue({ data: { redirect_url: window.location.href + '#current' }, error: null });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(window.location.hash).toBe('#current'));
    expect(method).toHaveBeenCalledTimes(1);
  });
  it('does not approve details belonging to another authorization ID', async () => {
    auth.oauth.getAuthorizationDetails.mockResolvedValue({ data: { ...details, authorization_id: 'other' }, error: null });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(auth.oauth.approveAuthorization).not.toHaveBeenCalled();
  });
});
