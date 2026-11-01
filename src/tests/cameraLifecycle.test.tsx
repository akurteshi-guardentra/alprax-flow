import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode, type PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ getUserMedia: vi.fn(), haptic: vi.fn(), error: vi.fn(), play: vi.fn() }));
vi.mock('@/lib/haptics', () => ({ hapticFeedback: mocks.haptic }));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@/integrations/supabase/client', () => { throw new Error('Client forbidden'); });
import { useCamera } from '@/hooks/use-camera';
const mediaDescriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
const deferred = <T,>() => { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes,no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const stream = () => { const track = { stop: vi.fn(), getSettings: () => ({ facingMode: 'environment' }) }; return { track, getTracks: () => [track], getVideoTracks: () => [track] }; };
function mount() {
  const hook = renderHook(useCamera); const video = document.createElement('video'); Object.defineProperty(hook.result.current.videoRef, 'current', { value: video, writable: true }); return { ...hook, video };
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.play.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: mocks.getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(mocks.play);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); if (mediaDescriptor) Object.defineProperty(navigator, 'mediaDevices', mediaDescriptor); else Reflect.deleteProperty(navigator, 'mediaDevices'); });
describe('camera owned stream lifecycle', () => {
  it('does not capture through an old handle while a replacement stream is still playing', async () => {
    const first = stream(); const second = stream(); mocks.getUserMedia.mockResolvedValueOnce(first).mockResolvedValueOnce(second); const view = mount();
    await act(async () => { await view.result.current.startCamera(); }); const retainedCapture = view.result.current.capturePhoto;
    const playback = deferred<void>(); mocks.play.mockReturnValueOnce(playback.promise); let pending!: Promise<boolean>;
    await act(async () => { pending = view.result.current.startCamera(); }); await act(async () => { expect(await retainedCapture()).toBeNull(); });
    await act(async () => { playback.resolve(); expect(await pending).toBe(true); });
  });

  it('requires explicit start and releases acquired tracks on unmount', async () => {
    const s = stream(); mocks.getUserMedia.mockResolvedValue(s); const view = mount(); expect(mocks.getUserMedia).not.toHaveBeenCalled();
    await act(async () => { expect(await view.result.current.startCamera()).toBe(true); }); expect(view.result.current.isActive).toBe(true); expect(view.video.srcObject).toBe(s);
    view.unmount(); expect(s.track.stop).toHaveBeenCalledOnce(); expect(view.video.srcObject).toBeNull();
  });
  it.each(['stop', 'unmount'])('stops streams acquired after %s without activation', async action => {
    const pending = deferred<ReturnType<typeof stream>>(); mocks.getUserMedia.mockReturnValue(pending.promise); const view = mount(); let start!: Promise<boolean>;
    act(() => { start = view.result.current.startCamera(); }); if (action === 'stop') act(() => view.result.current.stopCamera()); else view.unmount();
    mocks.haptic.mockClear(); const s = stream(); await act(async () => { pending.resolve(s); expect(await start).toBe(false); }); expect(s.track.stop).toHaveBeenCalledOnce(); expect(mocks.haptic).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('latest overlapping start owns the stream and stale completion cannot clear it', async () => {
    const first = deferred<ReturnType<typeof stream>>(); const old = stream(); const latest = stream(); mocks.getUserMedia.mockReturnValueOnce(first.promise).mockResolvedValueOnce(latest); const view = mount(); let oldStart!: Promise<boolean>;
    act(() => { oldStart = view.result.current.startCamera(); }); await act(async () => { await view.result.current.startCamera(); }); await act(async () => { first.resolve(old); expect(await oldStart).toBe(false); });
    expect(old.track.stop).toHaveBeenCalledOnce(); expect(latest.track.stop).not.toHaveBeenCalled(); expect(view.video.srcObject).toBe(latest); expect(view.result.current.isActive).toBe(true);
  });
  it('cleans a stream when playback fails without exposing the raw error', async () => {
    const s = stream(); mocks.getUserMedia.mockResolvedValue(s); mocks.play.mockRejectedValue(new Error('secret')); const view = mount();
    await act(async () => { expect(await view.result.current.startCamera()).toBe(false); }); expect(s.track.stop).toHaveBeenCalledOnce(); expect(view.video.srcObject).toBeNull(); expect(view.result.current.isActive).toBe(false); expect(console.error).toHaveBeenCalledWith('Camera start failed');
  });
  it('ignores delayed playback after stop without stopping the same tracks twice', async () => {
    const s = stream(); const playback = deferred<void>(); mocks.getUserMedia.mockResolvedValue(s); mocks.play.mockReturnValue(playback.promise); const view = mount(); let pending!: Promise<boolean>;
    await act(async () => { pending = view.result.current.startCamera(); }); act(() => view.result.current.stopCamera()); mocks.haptic.mockClear(); await act(async () => { playback.resolve(); expect(await pending).toBe(false); }); expect(s.track.stop).toHaveBeenCalledOnce(); expect(mocks.haptic).not.toHaveBeenCalled();
  });
  it('does not clear another stream placed on the same video element', async () => {
    const own = stream(); const foreign = stream(); mocks.getUserMedia.mockResolvedValue(own); const view = mount(); await act(async () => { await view.result.current.startCamera(); }); Object.defineProperty(view.video, 'srcObject', { value: foreign, writable: true }); view.unmount(); expect(own.track.stop).toHaveBeenCalledOnce(); expect(foreign.track.stop).not.toHaveBeenCalled(); expect(view.video.srcObject).toBe(foreign);
  });
  it('isolates concurrent hook consumers', async () => {
    const a = stream(); const b = stream(); mocks.getUserMedia.mockResolvedValueOnce(a).mockResolvedValueOnce(b); const first = mount(); const second = mount(); await act(async () => { await first.result.current.startCamera(); await second.result.current.startCamera(); }); first.unmount(); expect(a.track.stop).toHaveBeenCalledOnce(); expect(b.track.stop).not.toHaveBeenCalled(); second.unmount(); expect(b.track.stop).toHaveBeenCalledOnce();
  });
  it('retained operations after unmount do not request media or feedback', async () => {
    const view = mount(); const retained = view.result.current; view.unmount(); await act(async () => { expect(await retained.startCamera()).toBe(false); expect(await retained.capturePhoto()).toBeNull(); retained.stopCamera(); await retained.switchCamera(); expect(retained.checkSupport()).toBe(false); }); expect(mocks.getUserMedia).not.toHaveBeenCalled(); expect(mocks.haptic).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('does not request media during StrictMode setup/cleanup', () => {
    const view = renderHook(useCamera, { wrapper: ({ children }: PropsWithChildren) => <StrictMode>{children}</StrictMode> }); expect(mocks.getUserMedia).not.toHaveBeenCalled(); view.unmount(); expect(mocks.haptic).not.toHaveBeenCalled();
  });
  it.each(['stop', 'unmount'])('suppresses late photo output and feedback after %s', async action => {
    const s = stream(); mocks.getUserMedia.mockResolvedValue(s); const view = mount(); await act(async () => { await view.result.current.startCamera(); });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    let callback: BlobCallback = () => {}; vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(next => { callback = next; }); const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,test');
    let capture!: ReturnType<typeof view.result.current.capturePhoto>; act(() => { capture = view.result.current.capturePhoto(); }); if (action === 'stop') act(() => view.result.current.stopCamera()); else view.unmount(); mocks.haptic.mockClear(); mocks.error.mockClear();
    await act(async () => { callback(new Blob(['mock'])); expect(await capture).toBeNull(); }); expect(encode).not.toHaveBeenCalled(); expect(mocks.haptic).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
  });
  it('returns successful mocked capture and handles encoding failure within the callback', async () => {
    const s = stream(); mocks.getUserMedia.mockResolvedValue(s); const view = mount(); await act(async () => { await view.result.current.startCamera(); });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D); const blob = new Blob(['mock']); vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(blob)); const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,test');
    await act(async () => { expect(await view.result.current.capturePhoto()).toEqual({ blob, dataUrl: 'data:image/jpeg;base64,test' }); }); encode.mockImplementation(() => { throw new Error('private'); }); await act(async () => { expect(await view.result.current.capturePhoto()).toBeNull(); }); expect(mocks.error).toHaveBeenLastCalledWith('Failed to capture photo');
  });
});
