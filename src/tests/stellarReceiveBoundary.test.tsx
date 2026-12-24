import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ publicKey: 'address-a' as string | undefined, qr: vi.fn() }));
vi.mock('@/hooks/useStellarAccount', () => ({ useStellarAccount: () => ({ publicKey: mocks.publicKey, isLoading: false }) }));
vi.mock('@stellar/stellar-sdk', () => ({ StrKey: { isValidEd25519PublicKey: (key: string) => ['address-a', 'address-b'].includes(key) } }));
vi.mock('qrcode', () => ({ default: { toDataURL: mocks.qr } }));
import ReceiveMoney from '@/pages/ReceiveMoney';
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); mocks.qr.mockReset(); });
const view = () => <MemoryRouter><ReceiveMoney /></MemoryRouter>;
it('encodes the validated public address and labels test funds', async () => {
  vi.stubGlobal('fetch', () => { throw Error('Network forbidden'); });
  mocks.publicKey = 'address-a'; mocks.qr.mockResolvedValue('data:image/png;base64,AA');
  render(view());
  await waitFor(() => expect(screen.getByAltText('Payment QR Code')).toBeTruthy());
  expect(mocks.qr.mock.calls[0][0]).toBe('address-a');
  expect(screen.getByText(/Test funds have no monetary value/)).toBeTruthy();
});
it('does not encode an internal account identifier', () => {
  mocks.publicKey = 'ALF-12345678'; render(view());
  expect(mocks.qr).not.toHaveBeenCalled();
  expect(screen.queryByAltText('Payment QR Code')).toBeNull();
});
it('rejects a late QR completion after the address changes and hides it on logout', async () => {
  let finishA!: (value: string) => void;
  mocks.publicKey = 'address-a';
  mocks.qr.mockImplementation((address: string) => address === 'address-a' ? new Promise<string>(resolve => { finishA = resolve; }) : Promise.resolve('data:image/png;base64,BB'));
  const rendered = render(view());
  mocks.publicKey = 'address-b'; rendered.rerender(view());
  await waitFor(() => expect(screen.getByAltText('Payment QR Code').getAttribute('src')).toBe('data:image/png;base64,BB'));
  await act(async () => { finishA('data:image/png;base64,AA'); });
  expect(screen.getByAltText('Payment QR Code').getAttribute('src')).toBe('data:image/png;base64,BB');
  mocks.publicKey = undefined; rendered.rerender(view());
  expect(screen.queryByAltText('Payment QR Code')).toBeNull();
});
