import { StrictMode, type ButtonHTMLAttributes } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteRecipient } from '@/types/favoriteRecipient';
const mocks = vi.hoisted(() => ({ owner: 'A' as string | null, loading: false, recipients: [] as FavoriteRecipient[], busy: false, error: null as Error | null, refetch: vi.fn(), select: vi.fn(), handles: [] as (() => void)[] }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: mocks.loading }) }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => ({ recipients: mocks.recipients, isLoading: mocks.busy, recipientsError: mocks.error, refetchRecipients: mocks.refetch }) }));
vi.mock('@/components/ui/button', () => ({ Button: ({ onClick, children }: ButtonHTMLAttributes<HTMLButtonElement>) => {
  const handle = () => onClick?.({} as React.MouseEvent<HTMLButtonElement>);
  mocks.handles.push(handle);
  return <button onClick={handle}>{children}</button>;
} }));
vi.mock('@/services/UserProfileService', () => { throw new Error('Directory service forbidden'); });
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real client forbidden'); });
vi.mock('@stellar/stellar-sdk', () => { throw new Error('Real SDK forbidden'); });
vi.mock('@/lib/haptics', () => { throw new Error('Haptics forbidden'); });
import { SimplifiedRecipientFinder } from '@/components/transaction/SimplifiedRecipientFinder';
const recipient = (owner = 'A', id = 'saved-A', name = 'Alice'): FavoriteRecipient => ({ id, user_id: owner, recipient_name: name, stellar_address: 'saved-address', country: 'AT', currency: 'EUR' });
const view = () => <StrictMode><SimplifiedRecipientFinder onSelectRecipient={mocks.select} /></StrictMode>;
beforeEach(() => { vi.clearAllMocks(); mocks.owner = 'A'; mocks.loading = false; mocks.busy = false; mocks.error = null; mocks.recipients = [recipient()]; mocks.handles = []; mocks.refetch.mockResolvedValue(undefined); vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); })); });
afterEach(() => { cleanup(); expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
describe('saved recipient finder boundary', () => {
  it('selects the actual saved recipient without creating a record', () => {
    render(view()); fireEvent.click(screen.getByRole('button', { name: 'Alice' })); expect(mocks.select).toHaveBeenCalledExactlyOnceWith(mocks.recipients[0]);
    expect(screen.getByText(/Directory search and adding new recipients/)).toBeInTheDocument();
  });
  it('filters locally and distinguishes no matches', () => {
    render(view()); fireEvent.change(screen.getByRole('textbox'), { target: { value: 'missing' } }); expect(screen.getByText('No saved recipients match your search.')).toBeInTheDocument(); expect(mocks.refetch).not.toHaveBeenCalled();
  });
  it('rejects retained handles across A-B-A and resets the filter', () => {
    const mounted = render(view()); const old = mocks.handles.at(-1)!;
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'alice' } });
    mocks.owner = 'B'; mocks.recipients = [recipient('B', 'saved-B', 'Bob')]; mounted.rerender(view()); old(); expect(screen.queryByText('Alice')).not.toBeInTheDocument(); expect(screen.getByRole('textbox')).toHaveValue('');
    mocks.owner = 'A'; mocks.recipients = [recipient()]; mounted.rerender(view()); old(); expect(mocks.select).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button', { name: 'Alice' })); expect(mocks.select).toHaveBeenCalledOnce();
  });
  it('rejects removed recipients and callbacks retained after unmount', () => {
    const mounted = render(view()); const old = mocks.handles.at(-1)!; mocks.recipients = []; mounted.rerender(view()); old(); expect(mocks.select).not.toHaveBeenCalled(); mounted.unmount(); old(); expect(mocks.select).not.toHaveBeenCalled();
  });
  it('hides foreign rows and distinguishes empty from error', () => {
    mocks.recipients = [recipient('B')]; const mounted = render(view()); expect(screen.getByText('No saved recipients.')).toBeInTheDocument(); mocks.error = new Error('private'); mounted.rerender(view()); expect(screen.getByRole('alert')).toHaveTextContent('Saved recipients are unavailable.'); expect(screen.queryByText('private')).not.toBeInTheDocument(); fireEvent.click(screen.getByText('Retry')); expect(mocks.refetch).toHaveBeenCalledOnce();
  });
  it('hides rows while loading or logged out and rejects retained selection', () => {
    const mounted = render(view()); const old = mocks.handles.at(-1)!; mocks.loading = true; mounted.rerender(view()); old(); expect(screen.getByRole('status')).toHaveTextContent('Loading'); expect(screen.queryByText('Alice')).not.toBeInTheDocument(); mocks.loading = false; mocks.owner = null; mounted.rerender(view()); old(); expect(screen.getByRole('status')).toHaveTextContent('Sign in'); expect(mocks.select).not.toHaveBeenCalled();
  });
  it('does not reuse a stale retry after owner replacement', () => {
    mocks.error = new Error('unavailable'); const mounted = render(view()); const retry = mocks.handles.at(-1)!; mocks.owner = 'B'; mounted.rerender(view()); retry(); expect(mocks.refetch).not.toHaveBeenCalled();
  });
});
