import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ pwa: { isInstallable: false, isInstalled: false }, install: vi.fn() }));
vi.mock('@/hooks/use-pwa', () => ({ usePWA: () => ({ ...mocks.pwa, installApp: mocks.install }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }));
import { toast } from 'sonner';
import { Screen } from '@/components/app/ui';
import { MobileOptimizations } from '@/components/mobile/MobileOptimizations';
import { ConnectionStatus } from '@/components/ui/ConnectionStatus';
import { InstallPrompt } from '@/components/ui/InstallPrompt';

const agent = (value: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(value);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
beforeEach(() => { localStorage.clear(); mocks.pwa = { isInstallable: false, isInstalled: false }; mocks.install.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('never cancels a finger that moves down, so screens can scroll back up', () => {
  render(<MobileOptimizations><p>Hello</p></MobileOptimizations>);
  const text = screen.getByText('Hello');
  fireEvent.touchStart(text, { touches: [{ clientY: 100 }] });
  // fireEvent answers false when something called preventDefault.
  expect(fireEvent.touchMove(text, { cancelable: true, touches: [{ clientY: 300 }] })).toBe(true);
});
it('lets people zoom', () => {
  render(<MobileOptimizations><p>Hello</p></MobileOptimizations>);
  expect(document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content).not.toMatch(/user-scalable|maximum-scale/);
});

describe('scroll position', () => {
  const open = (visit: string, top = 'History') => {
    window.history.replaceState({ key: visit }, '');
    return render(<Screen top={top}>List</Screen>);
  };
  const main = () => screen.getByRole('main');
  it('is kept when going back to a screen and starts at the top on a new one', () => {
    const list = open('visit-1');
    main().scrollTop = 240; fireEvent.scroll(main());
    list.unmount();
    const receipt = open('visit-2');
    expect(main().scrollTop).toBe(0);
    receipt.unmount();
    open('visit-1');
    expect(main().scrollTop).toBe(240);
  });
  it('goes to the top on the next step of a task', () => {
    const view = open('visit-3', 'Step 1 of 3');
    main().scrollTop = 90; fireEvent.scroll(main());
    view.rerender(<Screen top="Step 2 of 3">Next</Screen>);
    expect(main().scrollTop).toBe(0);
  });
});

describe('install hint', () => {
  const open = (path = '/dashboard') => {
    vi.useFakeTimers();
    const view = render(<MemoryRouter initialEntries={[path]}><InstallPrompt /></MemoryRouter>);
    act(() => { vi.advanceTimersByTime(4000); });
    return view;
  };
  it('gives iPhones the steps, and stays away once closed', () => {
    agent(IPHONE);
    const view = open();
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByText(/Add to Home Screen/)).toBeNull();
    view.unmount(); open();
    expect(screen.queryByText(/Add to Home Screen/)).toBeNull();
  });
  it('asks the browser on phones that can install directly', async () => {
    mocks.pwa.isInstallable = true; mocks.install.mockResolvedValue(true);
    open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
    expect(mocks.install).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it.each([['/send-money', false], ['/dashboard', true]])('is not shown on %s when installed is %s', (path, isInstalled) => {
    agent(IPHONE); mocks.pwa.isInstalled = isInstalled;
    open(path);
    expect(screen.queryByText(/home screen/i)).toBeNull();
  });
  it('is not shown on a computer that cannot install it', () => {
    open();
    expect(screen.queryByText(/home screen/i)).toBeNull();
  });
});

it('says there is no internet for as long as it lasts', () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  render(<ConnectionStatus />);
  expect(screen.getByRole('status')).toHaveTextContent('No internet');
  online.mockReturnValue(true);
  act(() => { window.dispatchEvent(new Event('online')); });
  expect(screen.queryByRole('status')).toBeNull();
  expect(toast.success).toHaveBeenCalledWith("You're back online");
});
