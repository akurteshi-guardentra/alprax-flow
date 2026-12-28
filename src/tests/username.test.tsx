import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ rpc: vi.fn(), user: { id: 'A' }, kept: { A: null, B: null } as Record<string, string | null> }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: m.rpc } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: m.user, loading: false }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import Username from '@/pages/Username';
import { cleanUsername, isUsername } from '@/lib/username';

const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let reply: (name: string, save: boolean) => string | Error;
let client: QueryClient;
const view = () => <QueryClientProvider client={client}><MemoryRouter><Username /></MemoryRouter></QueryClientProvider>;
const open = async () => { const rendered = render(view()); await flush(10); return rendered; };
const type = async (value: string) => { fireEvent.change(screen.getByLabelText('Choose a username'), { target: { value } }); await flush(500); };
const save = () => screen.getByRole('button', { name: 'Save username' });
const asked = () => m.rpc.mock.calls.filter(([name]) => name === 'choose_username').map(([, args]) => args);

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient();
  m.user = { id: 'A' }; m.kept = { A: null, B: null };
  reply = (_name, keep) => keep ? 'saved' : 'free';
  m.rpc.mockReset().mockImplementation(async (fn: string, args: { p_name: string; p_save: boolean }) => {
    if (fn === 'my_username') return { data: m.kept[m.user.id], error: null };
    const data = reply(args.p_name, args.p_save);
    if (data instanceof Error) return { data: null, error: data };
    if (data === 'saved') m.kept[m.user.id] = args.p_name;
    return { data, error: null };
  });
});
afterEach(() => { cleanup(); client.clear(); vi.useRealTimers(); });

it('checks a name once typing stops, saves it and then shows it as fixed', async () => {
  await open();
  expect(save()).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Choose a username'), { target: { value: 'Lena' } });
  await flush(100);
  await type('@Lena.Huber');
  expect(asked()).toEqual([{ p_name: 'lena.huber', p_save: false }]);
  expect(screen.getByText('@lena.huber is free')).toBeInTheDocument();
  fireEvent.click(save()); await flush(10);
  expect(asked().at(-1)).toEqual({ p_name: 'lena.huber', p_save: true });
  expect(screen.getByText('@lena.huber')).toBeInTheDocument();
  expect(screen.queryByLabelText('Choose a username')).toBeNull();
});
it.each([['taken', /Someone already has @lena/], ['reserved', /can't be used/], ['too_many', /try again later/]])('does not save when the answer is %s', async (answer, words) => {
  reply = () => answer;
  await open(); await type('lena');
  expect(screen.getByRole('status')).toHaveTextContent(words);
  expect(save()).toBeDisabled();
});
it('says so when someone else was faster', async () => {
  reply = (_name, keep) => keep ? 'taken' : 'free';
  await open(); await type('lena'); fireEvent.click(save()); await flush(10);
  expect(screen.getByRole('status')).toHaveTextContent('Someone already has @lena');
  expect(m.kept.A).toBeNull();
});
it('never calls a name free when the check failed', async () => {
  reply = () => new Error('down');
  await open(); await type('lena');
  expect(screen.getByRole('status')).toHaveTextContent("We can't check this right now");
  reply = () => 'something new';
  await type('lena.h');
  expect(screen.getByRole('status')).toHaveTextContent("We can't check this right now");
});
it('does not ask about names that break the rules', async () => {
  await open(); await type('le'); await type('1lena'); await type('le..na');
  expect(screen.getByRole('status')).toHaveTextContent('Start with a letter');
  expect(asked()).toEqual([]);
});
it('never shows the last person’s username after a switch', async () => {
  m.kept = { A: 'lena.huber', B: null };
  const rendered = await open();
  expect(screen.getByText('@lena.huber')).toBeInTheDocument();
  m.user = { id: 'B' }; rendered.rerender(view());
  expect(screen.queryByText('@lena.huber')).toBeNull();
});
it('knows the same rules as the database', () => {
  for (const name of ['lena', 'lena.huber', 'l_e.n4', 'a'.repeat(20)]) expect(isUsername(name)).toBe(true);
  for (const name of ['', 'ab', 'a'.repeat(21), '1lena', '.lena', 'lena.', 'le..na', 'le na', 'lëna', 'lena-h', 'lena\n']) expect(isUsername(name)).toBe(false);
  expect(cleanUsername(' @Lena ')).toBe('lena');
});
