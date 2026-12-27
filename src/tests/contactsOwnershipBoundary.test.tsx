import { StrictMode, type ButtonHTMLAttributes } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteRecipient } from '@/types/favoriteRecipient';
const mocks = vi.hoisted(() => ({ owner: 'A' as string | null, loading: false, recipients: [] as FavoriteRecipient[], busy: false, error: null as Error | null, refetch: vi.fn(), remove: vi.fn(), navigate: vi.fn(), tools: [] as { execute: () => unknown }[], handles: [] as { label: React.ReactNode; run: () => void }[] }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: mocks.owner ? { id: mocks.owner } : null, loading: mocks.loading }) }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => ({ recipients: mocks.recipients, isLoading: mocks.busy, recipientsError: mocks.error, refetchRecipients: mocks.refetch, removeRecipient: mocks.remove, isRemoving: false }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('use-webmcp-tool', () => ({ useWebMCP: (tool: { execute: () => unknown }) => { mocks.tools.push(tool); } }));
vi.mock('@/components/ui/button', () => ({ Button: ({ onClick, children, 'aria-label': label }: ButtonHTMLAttributes<HTMLButtonElement>) => {
  const run = () => onClick?.({} as React.MouseEvent<HTMLButtonElement>); mocks.handles.push({ label: label || children, run });
  return <button aria-label={label} onClick={run}>{children}</button>;
} }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Real client forbidden'); });
vi.mock('@stellar/stellar-sdk', () => { throw new Error('Real SDK forbidden'); });
vi.mock('@/lib/haptics', () => { throw new Error('Device effect forbidden'); });
import Contacts from '@/pages/Contacts';
const recipient = (owner = 'A', name = 'Alice'): FavoriteRecipient => ({ id: 'saved-' + owner, user_id: owner, recipient_name: name, stellar_address: 'saved-address', country: 'AT', currency: 'EUR' });
const view = () => <StrictMode><Contacts /></StrictMode>;
const tool = () => mocks.tools.at(-1)!;
const send = () => mocks.handles.at(-1)!.run;
beforeEach(() => { vi.clearAllMocks(); mocks.owner = 'A'; mocks.loading = false; mocks.busy = false; mocks.error = null; mocks.recipients = [recipient()]; mocks.tools = []; mocks.handles = []; mocks.refetch.mockResolvedValue(undefined); vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); })); });
afterEach(() => { cleanup(); expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals(); });
describe('Contacts owned display and tool boundary', () => {
  it('shows owned saved contacts and only navigates with the selected current row', () => {
    render(view()); expect(tool().execute()).toContain('saved-A: Alice'); fireEvent.click(screen.getByRole('button', { name: 'Send to Alice' })); expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith('/send-money', { state: { selectedContact: mocks.recipients[0] } });
    expect(screen.queryByText('Add samples')).not.toBeInTheDocument(); expect(screen.queryByRole('button', { name: 'Remove Alice' })).not.toBeInTheDocument();
  });
  it('blocks retained tools and navigation across A-B-A', () => {
    const mounted = render(view()); const oldTool = tool(); const oldSend = send(); mocks.owner = 'B'; mocks.recipients = [recipient('B', 'Bob')]; mounted.rerender(view()); expect(screen.queryByText('Alice')).not.toBeInTheDocument(); expect(tool().execute()).toContain('Bob'); expect(() => oldTool.execute()).toThrow(); oldSend();
    mocks.owner = 'A'; mocks.recipients = [recipient()]; mounted.rerender(view()); expect(() => oldTool.execute()).toThrow(); oldSend(); expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it('uses current membership and rejects callbacks after unmount', () => {
    const mounted = render(view()); const oldTool = tool(); const oldSend = send(); mocks.recipients = []; mounted.rerender(view()); oldSend(); expect(mocks.navigate).not.toHaveBeenCalled(); expect(oldTool.execute()).not.toContain('Alice'); mounted.unmount(); expect(() => oldTool.execute()).toThrow(); oldSend(); expect(mocks.navigate).not.toHaveBeenCalled();
  });
  it('distinguishes empty, unavailable and retry without exposing raw errors', () => {
    mocks.recipients = []; const mounted = render(view()); expect(screen.getByText('Nobody saved yet')).toBeInTheDocument(); mocks.error = new Error('private'); mounted.rerender(view()); expect(screen.getByRole('alert')).toHaveTextContent("We can't show your people right now."); expect(() => tool().execute()).toThrow(); expect(screen.queryByText('private')).not.toBeInTheDocument(); fireEvent.click(screen.getByText('Try again')); expect(mocks.refetch).toHaveBeenCalledOnce();
  });
  it('hides foreign rows and loading/logout data from view and tool', () => {
    mocks.recipients = [recipient('B')]; const mounted = render(view()); expect(screen.queryByText('Alice')).not.toBeInTheDocument(); expect(tool().execute()).not.toContain('Alice'); mocks.loading = true; mounted.rerender(view()); expect(screen.getByText('Loading your people…')).toBeInTheDocument(); expect(tool().execute()).not.toContain('Alice'); mocks.loading = false; mocks.owner = null; mounted.rerender(view()); expect(() => tool().execute()).toThrow(); expect(screen.getByRole('alert')).toBeInTheDocument();
  });
  it('rejects retained retry after owner switch', () => {
    mocks.error = new Error('unavailable'); const mounted = render(view()); const retry = send(); mocks.owner = 'B'; mounted.rerender(view()); retry(); expect(mocks.refetch).not.toHaveBeenCalled();
  });
  it('removes a person only after asking to remove someone', () => {
    render(view());
    fireEvent.click(screen.getByRole('button', { name: 'Remove someone' }));
    expect(mocks.remove).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Send to Alice' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Alice' }));
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('saved-A');
    fireEvent.click(screen.getByRole('button', { name: 'Done' })); expect(screen.getByRole('button', { name: 'Send to Alice' })).toBeInTheDocument();
  });
  it('preserves back navigation', () => { render(view()); fireEvent.click(screen.getByRole('button', { name: 'Back' })); expect(mocks.navigate).toHaveBeenCalledWith(-1); });
});
