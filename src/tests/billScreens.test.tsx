import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const A = 'GDTQP4UKVLPZ65XT2FATWJ75ZHL5Q4CLWY7ULARHZHOQACEPBCHNT5ZF';
const ALPRAX = vi.hoisted(() => 'GA5HNDTHIIY4TCAZ5FX77L7JOJFNZ5HPZKWE7C4BOHBNIEWQT2C7WZ23');
const HASH = 'ab'.repeat(32), BACK = 'cd'.repeat(32);
const m = vi.hoisted(() => ({ rpc: vi.fn(), pay: vi.fn(), lookUp: vi.fn(), check: vi.fn(async (): Promise<unknown> => null), advance: vi.fn(), bills: {} as Record<string, unknown> }));
vi.mock('@/lib/native/app-lock', () => ({ confirmOnDevice: async () => true }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, loading: false }) }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: A }) }));
vi.mock('@/services/stellar/euro-config', () => ({ eurosEnabled: true, euroIssuer: ALPRAX }));
vi.mock('@/services/stellar/euro-client', () => ({ browserEuros: () => ({ pay: m.pay, lookUpBill: m.lookUp, advanceBill: m.advance, check: m.check,
  readAccount: async (id: string) => (id === ALPRAX ? null : { euros: 100_0000000n }), limits: async () => ({ block: null, paymentCents: 50000, dayCents: 100000, leftCents: 100000 }) }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: m.rpc } }));
import { BillCountries } from '@/components/bills/BillCountries';
import { BillsOnHome } from '@/components/bills/BillsOnHome';
import { TransferList } from '@/components/app/TransferList';
import BillReceipt from '@/pages/BillReceipt';
import Bills from '@/pages/Bills';
import PayBill from '@/pages/PayBill';
import type { TransferRow } from '@/lib/transfer-display';

const POWER = 'xk-test-electricity';
const here = { countries: [{ code: 'XK', home: true, shown: true, ask: false }], companies: [{ id: POWER, country: 'XK', kind: 'electricity' }, { id: 'xk-new', country: 'XK', kind: 'space-travel' }], saved: [] as object[], payments: [] as object[] };
const abroad = (country: object) => ({ countries: [{ code: 'XK', home: false, shown: false, ask: false, ...country }], companies: [], saved: [], payments: [] });
const payment = (values: object) => ({ id: 'one', company: POWER, kind: 'electricity', country: 'XK', code: 'DPR12345', name: null, holder: 'Arta B.', period: '2026-11', cents: 4210, state: 'confirmed', at: '2026-12-30T10:00:00Z', hash: HASH, receipt: 'TEST-1', refund_hash: null, ...values });
const show = (path: string, home: React.ReactNode = null) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/" element={home} />
    <Route path="/bills" element={<Bills />} />
    <Route path="/bills/pay/:company" element={<PayBill />} />
    <Route path="/bills/:id" element={<BillReceipt />} />
  </Routes></MemoryRouter></QueryClientProvider>);
const settled = () => act(async () => { await new Promise(done => setTimeout(done, 20)); });
const saves = () => m.rpc.mock.calls.filter(([name]) => name !== 'my_bills' && name !== 'my_sending_block');

beforeEach(() => {
  vi.resetAllMocks();
  m.bills = here;
  m.advance.mockResolvedValue('');
  m.rpc.mockImplementation((name: string) => Object.assign(Promise.resolve({ data: name === 'my_bills' ? m.bills : null, error: null }), { abortSignal() { return this; } }));
});
afterEach(cleanup);

it('shows the way in on Home only where there are bills', async () => {
  show('/', <BillsOnHome />);
  expect(await screen.findByRole('link', { name: /Pay a bill/ })).toHaveAttribute('href', '/bills');
  cleanup();
  m.bills = abroad({});
  show('/', <BillsOnHome />); await settled();
  expect(document.body).toHaveTextContent(/^$/);
});

it('asks once about family in a country, and keeps the answer', async () => {
  m.bills = abroad({ ask: true });
  show('/', <BillsOnHome />);
  expect(await screen.findByText('Do you pay bills for family in Kosovo?')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'No, thanks' }));
  await waitFor(() => expect(saves()).toEqual([['set_bill_country', { p_country: 'XK', p_on: false }]]));
});

it('has a switch for a country with family, and none for the one you live in', async () => {
  m.bills = abroad({});
  show('/', <BillCountries />);
  fireEvent.click(await screen.findByRole('switch', { name: 'I also pay bills in Kosovo' }));
  await waitFor(() => expect(saves()).toEqual([['set_bill_country', { p_country: 'XK', p_on: true }]]));
  cleanup();
  m.bills = here;
  show('/', <BillCountries />); await settled();
  expect(screen.queryByRole('switch')).not.toBeInTheDocument();
});

it('looks a bill up, shows whose it is, and pays it with two presses', async () => {
  const bill = { id: 'one', company: POWER, code: 'DPR12345', holder: 'Arta B.', period: '2026-11', due: '2026-12-01', cents: 4210 };
  m.lookUp.mockResolvedValueOnce({ kind: 'refused', reason: 'unknown' }).mockResolvedValue({ kind: 'found', bill });
  m.pay.mockResolvedValue({ kind: 'arrived', hash: HASH });
  show(`/bills/pay/${POWER}`);
  // What could be somebody's real number stays on the device.
  fireEvent.change(await screen.findByLabelText('Customer number'), { target: { value: '7012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show the bill' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('They start with 123');
  expect(m.lookUp).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Customer number'), { target: { value: ' dpr 12345 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show the bill' }));
  expect(await screen.findByRole('alert')).toHaveTextContent("We can't find this number");
  fireEvent.click(screen.getByRole('button', { name: 'Show the bill' }));
  expect(await screen.findByText('Arta B., DPR12345')).toBeInTheDocument();
  expect(m.lookUp).toHaveBeenLastCalledWith('owner', POWER, 'dpr 12345');
  expect(screen.getByText(/overdue/)).toBeInTheDocument();
  expect(screen.getByText('November 2026')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pay €42.10' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Pay €42.10' }));
  expect(screen.getByText('Press again to pay')).toBeInTheDocument();
  expect(m.pay).not.toHaveBeenCalled();
  m.bills = { ...here, payments: [payment({})] };
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pay €42.10' })); });
  expect(await screen.findByText('Your bill is paid')).toBeInTheDocument();
  expect(m.pay.mock.calls[0][0]).toEqual({ ownerId: 'owner', source: A, destination: ALPRAX, amount: '42.10', bill: 'one' });
  fireEvent.change(screen.getByLabelText('Save it for next time'), { target: { value: "Mum's electricity" } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saves()).toEqual([['save_bill', { p_bill: 'one', p_name: "Mum's electricity" }]]));
});

it('says so when an earlier bill went through unnoticed, and not that a person got it', async () => {
  m.lookUp.mockResolvedValue({ kind: 'found', bill: { id: 'two', company: POWER, code: '12345', holder: 'Arta B.', period: '2026-11', due: '2099-12-01', cents: 4210 } });
  m.check.mockResolvedValueOnce({ attempt: { destination: ALPRAX, amount: '10.00' }, outcome: { kind: 'arrived', hash: HASH } });
  show(`/bills/pay/${POWER}`);
  fireEvent.change(await screen.findByLabelText('Customer number'), { target: { value: '12345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show the bill' }));
  expect(await screen.findByText('You paid a bill of €10.00. It is in your bills.')).toBeInTheDocument();
});

it('never says paid before the company confirmed, and finishes what is open', async () => {
  for (const [state, title] of [['paying', "We're still checking"], ['paid', 'We have your money'], ['refused', 'Your money is coming back'], ['returned', 'Your money is back']]) {
    m.bills = { ...here, payments: [payment({ state, receipt: null, refund_hash: state === 'returned' ? BACK : null })] };
    show('/bills/one');
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText('Your bill is paid')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share receipt' })).not.toBeInTheDocument();
    if (state === 'returned') expect(m.advance).not.toHaveBeenCalled();
    else await waitFor(() => expect(m.advance).toHaveBeenCalledWith('owner', 'one', expect.anything()));
    m.advance.mockClear();
    cleanup();
  }
  m.bills = { ...here, payments: [payment({ state: 'paid' })] };
  m.advance.mockImplementation(async () => { m.bills = { ...here, payments: [payment({})] }; return 'confirmed'; });
  show('/bills/one');
  expect(await screen.findByText('Your bill is paid')).toBeInTheDocument();
});

it('lists saved bills, leaves out kinds it does not know, and removes one', async () => {
  m.bills = { ...here, saved: [{ id: 's1', company: POWER, code: 'DPR12345', name: "Mum's electricity", done: false }, { id: 's2', company: 'xk-new', code: '1234', name: 'Rocket', done: false }], payments: [payment({ state: 'returned', refund_hash: BACK })] };
  show('/bills');
  expect(await screen.findByRole('button', { name: /Mum's electricity.*DPR12345/ })).toBeInTheDocument();
  expect(screen.queryByText('Rocket')).not.toBeInTheDocument();
  expect(screen.getByText('Money returned')).toBeInTheDocument();
  expect(screen.getByText(/don't type in a real customer number/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove a bill' }));
  fireEvent.click(screen.getByRole('button', { name: "Remove Mum's electricity" }));
  await waitFor(() => expect(saves()).toEqual([['forget_bill', { p_saved: 's1' }]]));
});

it('says so when bills cannot be loaded', async () => {
  m.rpc.mockImplementation(() => Object.assign(Promise.resolve({ data: null, error: new Error('down') }), { abortSignal() { return this; } }));
  show('/bills');
  expect(await screen.findByText("We can't show your bills right now.", {}, { timeout: 4000 })).toBeInTheDocument();
});

it('names bills and refunds in the list of transfers', () => {
  const row = (values: object) => ({ id: 'x', amount: 42.1, from_asset: 'EUR', status: 'completed', created_at: '2026-12-30T10:00:00Z', recipient_name: null, transfer_category: 'electricity', ...values }) as unknown as TransferRow;
  render(<MemoryRouter><TransferList rows={[row({ transaction_type: 'bill' }), row({ id: 'y', transaction_type: 'bill_refund', recipient_name: "Mum's electricity" }), row({ id: 'z', transaction_type: 'bill', transfer_category: null })]} /></MemoryRouter>);
  const [first, second, third] = screen.getAllByRole('link').map(link => link.textContent);
  expect(first).toBe('ElectricityBill, 30 Dec€42.10');
  expect(second).toBe("Mum's electricityMoney returned, 30 Dec+€42.10");
  expect(third).toBe('BillBill, 30 Dec€42.10');
});
