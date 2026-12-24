import { StrictMode, type PropsWithChildren } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'A' } as { id: string } | null, loading: false },
  getUser: vi.fn(), from: vi.fn(), read: vi.fn(), recipient: vi.fn(), write: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { auth: { getUser: mocks.getUser }, from: mocks.from } }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
import { useTransferTemplates } from '@/hooks/useTransferTemplates';

type Request = { table: string; operation: string; filters: Record<string, string>; value?: unknown; selection?: string };
let requests: Request[];
let client: QueryClient;
const wrapper = ({ children }: PropsWithChildren) => <StrictMode><QueryClientProvider client={client}>{children}</QueryClientProvider></StrictMode>;
const row = (owner: string) => ({ id: 'template', user_id: owner, name: owner, recipient_id: 'recipient', amount: 1, currency: 'USD', created_at: '2026-01-01', favorite_recipients: { recipient_name: owner, user_id: owner } });
const input = { name: 'Rent', recipient_id: 'recipient', amount: 10, currency: 'USD' };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.resetAllMocks(); requests = [];
  mocks.auth.user = { id: 'A' }; mocks.auth.loading = false;
  mocks.getUser.mockImplementation(async () => ({ data: { user: mocks.auth.user }, error: null }));
  mocks.read.mockImplementation(async (request: Request) => ({ data: [row(request.filters.user_id)], error: null }));
  mocks.recipient.mockImplementation(async (request: Request) => ({ data: { id: request.filters.id, user_id: request.filters.user_id }, error: null }));
  mocks.write.mockImplementation(async (request: Request) => ({ data: row(request.filters.user_id ?? mocks.auth.user?.id ?? ''), error: null }));
  mocks.from.mockImplementation((table: string) => {
    const request: Request = { table, operation: 'read', filters: {} }; requests.push(request);
    const chain = {
      select: vi.fn((selection?: string) => { request.selection = selection; return chain; }),
      eq: vi.fn((key: string, value: string) => { request.filters[key] = value; return chain; }),
      order: vi.fn(() => chain),
      insert: vi.fn((value: unknown) => { request.operation = 'insert'; request.value = value; return chain; }),
      update: vi.fn((value: unknown) => { request.operation = 'update'; request.value = value; return chain; }),
      delete: vi.fn(() => { request.operation = 'delete'; return chain; }),
      returns: () => mocks.read(request),
      maybeSingle: () => mocks.recipient(request),
      single: () => mocks.write(request),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(mocks.write(request)).then(resolve),
    };
    return chain;
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
});
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); });
async function ready() {
  const hook = renderHook(useTransferTemplates, { wrapper });
  await waitFor(() => expect(hook.result.current.templates?.[0].user_id).toBe('A'));
  return hook;
}

it('scopes rows and joined recipients, and hides foreign placeholder data during account switch', async () => {
  client.setDefaultOptions({ queries: { retry: false, placeholderData: previous => previous } });
  const { result, rerender } = await ready();
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>();
  mocks.read.mockReturnValueOnce(pending.promise);
  mocks.auth.user = { id: 'B' }; rerender();
  expect(result.current.templates).toBeUndefined(); expect(result.current.isLoading).toBe(true);
  await act(async () => pending.resolve({ data: [row('B')], error: null }));
  await waitFor(() => expect(result.current.templates?.[0].user_id).toBe('B'));
  expect(requests[0].filters).toEqual({ user_id: 'A', 'favorite_recipients.user_id': 'A' });
  expect(requests[0].selection).toContain('recipient_name, user_id');
});

it('discards late A data after B loads', async () => {
  const pending = deferred<{ data: ReturnType<typeof row>[]; error: null }>();
  mocks.read.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(useTransferTemplates, { wrapper });
  await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(1));
  mocks.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.templates?.[0].user_id).toBe('B'));
  await act(async () => pending.resolve({ data: [row('A')], error: null }));
  expect(result.current.templates?.[0].user_id).toBe('B');
});

it.each(['logout', 'loading'])('hides data and blocks captured actions during %s', async mode => {
  const { result, rerender } = await ready(); const old = result.current;
  if (mode === 'logout') mocks.auth.user = null; else mocks.auth.loading = true;
  rerender(); expect(result.current.templates).toBeUndefined();
  act(() => { old.addTemplate(input); old.updateTemplate({ id: 'template', name: 'new' }); old.deleteTemplate('template'); });
  await act(async () => { await Promise.resolve(); });
  expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
});

it('does not revive an old A handle on A -> B -> A or after unmount', async () => {
  const { result, rerender, unmount } = await ready(); const old = result.current;
  mocks.auth.user = { id: 'B' }; rerender();
  await waitFor(() => expect(result.current.templates?.[0].user_id).toBe('B'));
  mocks.auth.user = { id: 'A' }; rerender();
  await waitFor(() => expect(result.current.templates?.[0].user_id).toBe('A'));
  const callback = vi.fn();
  act(() => old.deleteTemplate('template', { onError: callback, onSettled: callback }));
  await act(async () => { await Promise.resolve(); });
  expect(mocks.write).not.toHaveBeenCalled(); expect(callback).not.toHaveBeenCalled();
  const current = result.current; unmount(); current.addTemplate(input);
  await act(async () => { await Promise.resolve(); });
  expect(mocks.write).not.toHaveBeenCalled();
});

it.each(['mismatch', 'error', 'missing'])('rejects %s auth before database reads and writes', async mode => {
  mocks.getUser.mockResolvedValue({ data: { user: mode === 'missing' ? null : { id: mode === 'mismatch' ? 'B' : 'A' } }, error: mode === 'error' ? new Error('auth') : null });
  const { result } = renderHook(useTransferTemplates, { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  const failed = vi.fn(); act(() => result.current.deleteTemplate('template', { onError: failed }));
  await waitFor(() => expect(failed).toHaveBeenCalled()); expect(mocks.from).not.toHaveBeenCalled();
});

it.each(['template', 'recipient'])('rejects foreign %s rows returned by the query', async kind => {
  const foreign = row('A'); if (kind === 'template') foreign.user_id = 'B'; else foreign.favorite_recipients.user_id = 'B';
  mocks.read.mockResolvedValue({ data: [foreign], error: null });
  const { result } = renderHook(useTransferTemplates, { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false)); expect(result.current.templates).toBeUndefined();
});

it.each(['user_id', 'created_at', 'owner_id'])('rejects forged update field %s before writes', async field => {
  const { result } = await ready(); const failed = vi.fn();
  act(() => result.current.updateTemplate({ id: 'template', [field]: 'B' }, { onError: failed }));
  await waitFor(() => expect(failed).toHaveBeenCalled()); expect(mocks.write).not.toHaveBeenCalled();
});

it.each(['add', 'update'])('rejects foreign recipient on %s before template write', async kind => {
  const { result } = await ready(); mocks.recipient.mockResolvedValue({ data: { id: 'recipient', user_id: 'B' }, error: null }); const failed = vi.fn();
  act(() => {
    if (kind === 'add') result.current.addTemplate(input, { onError: failed });
    else result.current.updateTemplate({ id: 'template', recipient_id: 'recipient' }, { onError: failed });
  });
  await waitFor(() => expect(failed).toHaveBeenCalled()); expect(mocks.write).not.toHaveBeenCalled();
  expect(requests.at(-1)?.filters).toEqual({ id: 'recipient', user_id: 'A' });
});

it('preserves add callback arguments and owner-specific invalidation', async () => {
  const { result } = await ready(); const done = vi.fn(); const settled = vi.fn(); const invalidation = vi.spyOn(client, 'invalidateQueries');
  act(() => result.current.addTemplate(input, { onSuccess: done, onSettled: settled }));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(done.mock.calls[0][1]).toEqual(input); expect(settled.mock.calls[0][2]).toEqual(input);
  expect(requests.find(request => request.operation === 'insert')?.value).toEqual([{ ...input, user_id: 'A' }]);
  expect(invalidation).toHaveBeenCalledWith({ queryKey: ['transfer-templates', 'A'], exact: true });
});

it('filters update and delete by owner and record id', async () => {
  const { result } = await ready(); const updated = vi.fn(); const removed = vi.fn();
  const value = { id: 'template', name: 'Changed' };
  act(() => result.current.updateTemplate(value, { onSuccess: updated }));
  await waitFor(() => expect(updated).toHaveBeenCalled()); expect(updated.mock.calls[0][1]).toEqual(value);
  act(() => result.current.deleteTemplate('template', { onSuccess: removed }));
  await waitFor(() => expect(removed).toHaveBeenCalled()); expect(removed.mock.calls[0][1]).toBe('template');
  expect(requests.filter(request => ['update', 'delete'].includes(request.operation)).map(request => request.filters)).toEqual([{ id: 'template', user_id: 'A' }, { id: 'template', user_id: 'A' }]);
});

it('invalidates the originating cache but suppresses completion options and notices after switching', async () => {
  client.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
  const invalidation = vi.spyOn(client, 'invalidateQueries');
  const { result, rerender } = await ready(); const pending = deferred<{ data: ReturnType<typeof row>; error: null }>();
  mocks.write.mockReturnValueOnce(pending.promise); const done = vi.fn();
  act(() => result.current.updateTemplate({ id: 'template', name: 'Changed' }, { onSuccess: done, onError: done, onSettled: done }));
  await waitFor(() => expect(mocks.write).toHaveBeenCalled());
  mocks.auth.user = { id: 'B' }; rerender(); expect(result.current.isUpdating).toBe(false);
  await act(async () => pending.resolve({ data: row('A'), error: null }));
  expect(invalidation).toHaveBeenCalledWith({ queryKey: ['transfer-templates', 'A'], exact: true });
  expect(client.getQueryState(['transfer-templates', 'A'])?.isInvalidated).toBe(true);
  expect(done).not.toHaveBeenCalled(); expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
});

it('stops an owner change while recipient verification is pending before writing', async () => {
  const { result, rerender } = await ready(); const pending = deferred<{ data: { id: string; user_id: string }; error: null }>();
  mocks.recipient.mockReturnValueOnce(pending.promise);
  act(() => result.current.addTemplate(input)); await waitFor(() => expect(mocks.recipient).toHaveBeenCalled());
  mocks.auth.user = { id: 'B' }; rerender();
  await act(async () => pending.resolve({ data: { id: 'recipient', user_id: 'A' }, error: null }));
  expect(mocks.write).not.toHaveBeenCalled();
});
