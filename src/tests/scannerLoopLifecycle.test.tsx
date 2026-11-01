import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, type PropsWithChildren, type HTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  camera: { isActive: true, isSupported: true, videoRef: { current: null as HTMLVideoElement | null }, startCamera: vi.fn(), stopCamera: vi.fn(), switchCamera: vi.fn() },
  success: vi.fn(), tick: vi.fn(), error: vi.fn(), decode: vi.fn(),
}));
vi.mock('@/hooks/use-camera', () => ({ useCamera: () => mocks.camera }));
vi.mock('@/hooks/use-advanced-haptics', () => ({ useAdvancedHaptics: () => ({ patterns: { success: mocks.success, tick: mocks.tick } }) }));
vi.mock('jsqr', () => ({ default: mocks.decode }));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Client forbidden'); });
vi.mock('framer-motion', async () => {
  const { forwardRef } = await import('react');
  return { AnimatePresence: ({ children }: PropsWithChildren) => <>{children}</>, motion: { div: forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(({ children, className }, ref) => <div ref={ref} className={className}>{children}</div>) } };
});
import { QRCodeScanner } from '@/components/mobile/QRCodeScanner';
let frames: Map<number, FrameRequestCallback>;
let retained: FrameRequestCallback[];
let nextId: number;
let ready: number;
const originalMedia = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers(); mocks.camera.isActive = true; mocks.camera.isSupported = true; mocks.camera.videoRef = { current: null };
  mocks.decode.mockReturnValue(null); frames = new Map(); retained = []; nextId = 0; ready = 4;
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => { const id = ++nextId; frames.set(id, callback); retained.push(callback); return id; }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get() { throw new Error('Real media forbidden'); } });
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => ready);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(20); vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(20);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) } as unknown as CanvasRenderingContext2D);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); if (originalMedia) Object.defineProperty(navigator, 'mediaDevices', originalMedia); else Reflect.deleteProperty(navigator, 'mediaDevices'); });
function mount() { const onScan = vi.fn(); const onClose = vi.fn(); const view = render(<QRCodeScanner isOpen onScan={onScan} onClose={onClose} />); return { ...view, onScan, onClose }; }
function tick() { act(() => vi.advanceTimersByTime(1000)); }
function frame() { const entry = frames.entries().next().value as [number, FrameRequestCallback] | undefined; if (!entry) throw new Error('No frame scheduled'); frames.delete(entry[0]); act(() => entry[1](0)); }
describe('scanner frame ownership', () => {
  it('cancels synchronously on the close button even before the parent hides it', () => {
    const view = mount(); tick(); const old = retained[0]; fireEvent.click(screen.getByRole('button', { name: 'Close scanner' })); expect(view.onClose).toHaveBeenCalledOnce(); expect(frames.size).toBe(0);
    mocks.decode.mockReturnValue({ data: 'late' }); act(() => old(0)); expect(view.onScan).not.toHaveBeenCalled();
  });

  it('waits for its startup timer and cancels it on unmount', () => {
    const view = mount(); expect(mocks.decode).not.toHaveBeenCalled(); view.unmount(); tick(); expect(mocks.decode).not.toHaveBeenCalled(); expect(frames.size).toBe(0);
  });
  it('owns and cancels a pending frame and rejects retained callbacks after unmount', () => {
    const view = mount(); tick(); expect(mocks.decode).toHaveBeenCalledOnce(); expect(frames.size).toBe(1); const old = retained[0]; view.unmount(); expect(frames.size).toBe(0); act(() => old(0)); expect(mocks.decode).toHaveBeenCalledOnce(); expect(view.onScan).not.toHaveBeenCalled();
  });
  it('stops old frames on hide/reopen and delivers one result only', () => {
    const view = mount(); tick(); const old = retained[0]; view.rerender(<QRCodeScanner isOpen={false} onScan={view.onScan} onClose={view.onClose} />);
    view.rerender(<QRCodeScanner isOpen onScan={view.onScan} onClose={view.onClose} />); mocks.decode.mockReturnValue({ data: 'decoded' }); act(() => old(0)); expect(view.onScan).not.toHaveBeenCalled(); tick(); expect(view.onScan).toHaveBeenCalledWith('decoded'); expect(view.onScan).toHaveBeenCalledOnce(); expect(view.onClose).toHaveBeenCalledOnce(); expect(frames.size).toBe(0);
  });
  it('uses latest callbacks without restarting the owned loop', () => {
    const view = mount(); tick(); const onScan = vi.fn(); const onClose = vi.fn(); view.rerender(<QRCodeScanner isOpen onScan={onScan} onClose={onClose} />);
    mocks.decode.mockReturnValue({ data: 'latest' }); frame(); expect(onScan).toHaveBeenCalledWith('latest'); expect(onClose).toHaveBeenCalledOnce(); expect(view.onScan).not.toHaveBeenCalled();
  });
  it('retries video readiness on a later frame rather than stalling', () => {
    ready = 0; mount(); tick(); expect(mocks.decode).not.toHaveBeenCalled(); expect(frames.size).toBe(1); ready = 4; frame(); expect(mocks.decode).toHaveBeenCalledOnce();
  });
  it('does not scan when inactive or unsupported and preserves support-unavailable behavior', () => {
    mocks.camera.isSupported = false; const view = mount(); tick(); expect(mocks.camera.startCamera).not.toHaveBeenCalled(); expect(mocks.decode).not.toHaveBeenCalled(); expect(screen.getByText('Camera Not Available')).toBeTruthy();
    mocks.camera.isSupported = true; mocks.camera.isActive = false; view.rerender(<QRCodeScanner isOpen onScan={view.onScan} onClose={view.onClose} />); tick(); expect(mocks.decode).not.toHaveBeenCalled(); expect(frames.size).toBe(0);
  });
  it('cancels after active becomes false', () => {
    const view = mount(); tick(); const old = retained[0]; mocks.camera.isActive = false; view.rerender(<QRCodeScanner isOpen onScan={view.onScan} onClose={view.onClose} />); act(() => old(0)); expect(mocks.decode).toHaveBeenCalledOnce(); expect(frames.size).toBe(0);
  });
  it('stops after a decoder failure with a generic message and no recurring frames', () => {
    mocks.decode.mockImplementation(() => { throw new Error('private'); }); mount(); tick(); expect(mocks.error).toHaveBeenCalledWith('QR scanning unavailable'); expect(frames.size).toBe(0);
  });
  it('does not continue close callbacks after onScan unmounts the scanner', () => {
    const onClose = vi.fn(); const onScan = vi.fn(() => view.unmount()); const view = render(<QRCodeScanner isOpen onScan={onScan} onClose={onClose} />); mocks.decode.mockReturnValue({ data: 'valid' }); tick(); expect(onScan).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled(); expect(frames.size).toBe(0);
  });
  it('StrictMode leaves one owned startup timer and one frame chain', () => {
    const view = render(<StrictMode><QRCodeScanner isOpen onScan={vi.fn()} onClose={vi.fn()} /></StrictMode>); tick(); expect(mocks.decode).toHaveBeenCalledOnce(); expect(frames.size).toBe(1); view.unmount(); expect(frames.size).toBe(0);
  });
});
