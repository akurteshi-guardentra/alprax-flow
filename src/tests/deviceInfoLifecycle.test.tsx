import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('@/hooks/use-network-conditions', () => ({ useNetworkConditions: () => ({ connectionQuality: 'good', effectiveType: '4g' }) }));
vi.mock('@/hooks/use-device-orientation', () => ({ useDeviceOrientation: () => ({ orientation: null, isSupported: false, portrait: true, landscape: false, startListening: vi.fn() }) }));
import { DeviceInfoPanel } from '@/components/mobile/DeviceInfoPanel';
class Battery extends EventTarget { level = 0.5; charging = false; chargingTime = Infinity; dischargingTime = 100; }
const getBattery = vi.fn(); const position = vi.fn();
const originalBattery = Object.getOwnPropertyDescriptor(navigator, 'getBattery');
const originalGeo = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
let battery: Battery;
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
async function flush() { await act(async () => { await Promise.resolve(); }); }
function open() { fireEvent.click(screen.getByRole('button', { name: 'Device' })); }
function hide() { fireEvent.click(screen.getByRole('button', { name: 'Hide device information' })); }
function location(latitude = 0, longitude = 0, accuracy = 3) { return { coords: { latitude, longitude, accuracy } }; }
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })));
  battery = new Battery(); getBattery.mockResolvedValue(battery);
  Object.defineProperty(navigator, 'getBattery', { configurable: true, value: getBattery });
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: position } });
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  for (const [key, descriptor] of [['getBattery', originalBattery], ['geolocation', originalGeo]] as const) {
    if (descriptor) Object.defineProperty(navigator, key, descriptor); else Reflect.deleteProperty(navigator, key);
  }
});

it('does not request location on mount/open/reopen and samples battery only while visible', async () => {
  render(<DeviceInfoPanel />);
  expect(getBattery).not.toHaveBeenCalled(); expect(position).not.toHaveBeenCalled();
  open(); await flush(); expect(getBattery).toHaveBeenCalledTimes(1); expect(position).not.toHaveBeenCalled();
  hide(); open(); await flush(); expect(getBattery).toHaveBeenCalledTimes(2); expect(position).not.toHaveBeenCalled();
});

it('updates battery while visible and removes only owned listeners on hide', async () => {
  const external = vi.fn(); battery.addEventListener('levelchange', external);
  const add = vi.spyOn(battery, 'addEventListener'); const remove = vi.spyOn(battery, 'removeEventListener');
  render(<DeviceInfoPanel />); open(); await flush();
  expect(screen.getByText('50%')).toBeInTheDocument();
  act(() => { battery.level = 0.8; battery.dispatchEvent(new Event('levelchange')); });
  expect(screen.getByText('80%')).toBeInTheDocument();
  hide(); expect(remove).toHaveBeenCalledTimes(2);
  for (const [name, listener] of add.mock.calls) expect(remove).toHaveBeenCalledWith(name, listener);
  expect(remove).not.toHaveBeenCalledWith('levelchange', external);
  battery.dispatchEvent(new Event('levelchange')); expect(external).toHaveBeenCalledTimes(2);
});

it.each(['hide', 'unmount'])('ignores a late battery response after %s under StrictMode', async action => {
  const pending = deferred<Battery>(); getBattery.mockReturnValue(pending.promise);
  const add = vi.spyOn(battery, 'addEventListener');
  const view = render(<StrictMode><DeviceInfoPanel /></StrictMode>); open();
  if (action === 'hide') hide(); else view.unmount();
  await act(async () => pending.resolve(battery));
  expect(add).not.toHaveBeenCalled();
});

it('isolates cleanup across concurrent panels sharing a battery', async () => {
  const remove = vi.spyOn(battery, 'removeEventListener');
  const first = render(<DeviceInfoPanel />); const second = render(<DeviceInfoPanel />);
  fireEvent.click(within(first.container).getByRole('button', { name: 'Device' }));
  fireEvent.click(within(second.container).getByRole('button', { name: 'Device' })); await flush();
  first.unmount(); expect(remove).toHaveBeenCalledTimes(2);
  act(() => { battery.level = 0.7; battery.dispatchEvent(new Event('levelchange')); });
  expect(within(second.container).getByText('70%')).toBeInTheDocument();
  second.unmount(); expect(remove).toHaveBeenCalledTimes(4);
});

it.each([null, {}, { level: NaN }])('safely ignores malformed battery API result %s', async value => {
  getBattery.mockResolvedValue(value); render(<DeviceInfoPanel />); open(); await flush();
  expect(screen.queryByText('Battery API')).not.toBeInTheDocument();
});

it('handles a rejected or missing optional battery method without raw error logs', async () => {
  getBattery.mockRejectedValue(null); render(<DeviceInfoPanel />); open(); await flush();
  expect(console.info).toHaveBeenCalledWith('Battery information unavailable');
  hide(); Object.defineProperty(navigator, 'getBattery', { configurable: true, value: null });
  open(); await flush(); expect(screen.queryByText('Battery API')).not.toBeInTheDocument();
});

it('requests location explicitly and displays valid equator coordinates', async () => {
  render(<DeviceInfoPanel />); open(); await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Show location' }));
  expect(position).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Requesting location...' })).toBeDisabled();
  act(() => position.mock.calls[0][0](location()));
  expect(screen.getByText('0.0000, 0.0000')).toBeInTheDocument();
});

it('ignores prior location callbacks and clears coordinates on hide/reopen', async () => {
  render(<DeviceInfoPanel />); open(); await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Show location' }));
  const [success, failure] = position.mock.calls[0]; hide(); open(); await flush();
  act(() => { success(location(10, 20)); failure({ message: 'private' }); });
  expect(screen.queryByText('10.0000, 20.0000')).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument(); expect(position).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Show location' }));
  act(() => position.mock.calls[1][0](location()));
  hide(); open(); await flush(); expect(screen.queryByText('0.0000, 0.0000')).not.toBeInTheDocument();
});

it.each(['failure', 'throws', 'missing', 'invalid'])('reports generic location unavailability for %s', async mode => {
  if (mode === 'throws') position.mockImplementation(() => { throw null; });
  if (mode === 'missing') Object.defineProperty(navigator, 'geolocation', { configurable: true, value: null });
  render(<DeviceInfoPanel />); open(); await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Show location' }));
  if (mode === 'failure') act(() => position.mock.calls[0][1]({ message: 'private' }));
  if (mode === 'invalid') act(() => position.mock.calls[0][0](location(100, 0)));
  expect(screen.getByRole('alert')).toHaveTextContent('Location is unavailable. Try again.');
});

it('cleans up a partial battery subscription if the second listener throws', async () => {
  vi.spyOn(battery, 'addEventListener').mockImplementation((event, listener, options) => {
    if (event === 'chargingchange') throw null;
    EventTarget.prototype.addEventListener.call(battery, event, listener, options);
  });
  const remove = vi.spyOn(battery, 'removeEventListener');
  render(<DeviceInfoPanel />); open(); await flush();
  expect(remove).toHaveBeenCalledWith('levelchange', expect.any(Function));
  act(() => { battery.level = 0.8; battery.dispatchEvent(new Event('levelchange')); });
  expect(screen.queryByText('80%')).not.toBeInTheDocument();
  expect(console.info).toHaveBeenCalledWith('Battery information unavailable');
});

it('ignores a location completion after unmount', async () => {
  const view = render(<DeviceInfoPanel />); open(); await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Show location' }));
  const [success, failure] = position.mock.calls[0]; view.unmount();
  expect(() => act(() => { success(location()); failure(null); })).not.toThrow();
  expect(screen.queryByText('0.0000, 0.0000')).not.toBeInTheDocument();
});
