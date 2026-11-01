import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode, type PropsWithChildren } from 'react';
import { useMobileInfo } from '@/hooks/use-mobile';
const originalConnection = Object.getOwnPropertyDescriptor(navigator, 'connection');
const setConnection = (value: unknown) => Object.defineProperty(navigator, 'connection', { configurable: true, value });
class Connection extends EventTarget {
  effectiveType = '4g';
  downlink = 5;
}
beforeEach(() => {
  setConnection(undefined);
  vi.stubGlobal('CSS', { supports: vi.fn(() => false) });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  if (originalConnection) Object.defineProperty(navigator, 'connection', originalConnection);
  else Reflect.deleteProperty(navigator, 'connection');
});
describe('optional mobile connection capability', () => {
  it.each([undefined, null, 1, {}, { addEventListener: true }, { addEventListener: vi.fn() }])('handles missing or malformed connection %#', connection => {
    setConnection(connection); const view = renderHook(useMobileInfo); expect(view.result.current.connectionType).toBe('unknown'); view.unmount();
  });
  it.each([['slow-2g', 'slow'], ['2g', 'slow'], ['3g', 'fast'], ['4g', 'fast']])('preserves effective type %s', (effectiveType, expected) => {
    setConnection({ effectiveType }); expect(renderHook(useMobileInfo).result.current.connectionType).toBe(expected);
  });
  it.each([[0, 'slow'], [1.49, 'slow'], [1.5, 'fast'], [NaN, 'unknown'], [Infinity, 'unknown'], [-1, 'unknown'], ['2', 'unknown'], [null, 'unknown']])('classifies only finite nonnegative numeric downlink %s', (downlink, expected) => {
    setConnection({ downlink }); expect(renderHook(useMobileInfo).result.current.connectionType).toBe(expected);
  });
  it('ignores throwing optional capability getters', () => {
    Object.defineProperty(navigator, 'connection', { configurable: true, get() { throw new Error('Unavailable'); } });
    expect(renderHook(useMobileInfo).result.current.connectionType).toBe('unknown');
    setConnection({ get downlink() { throw new Error('Unavailable'); } }); expect(renderHook(useMobileInfo).result.current.connectionType).toBe('unknown');
  });
  it('updates from its connection and detaches from that exact object after replacement', () => {
    const first = new Connection(); const next = new Connection(); const add = vi.spyOn(first, 'addEventListener'); const remove = vi.spyOn(first, 'removeEventListener'); const removeNext = vi.spyOn(next, 'removeEventListener');
    setConnection(first); const view = renderHook(useMobileInfo); first.effectiveType = '2g'; act(() => first.dispatchEvent(new Event('change'))); expect(view.result.current.connectionType).toBe('slow');
    setConnection(next); view.unmount(); expect(remove).toHaveBeenCalledWith('change', add.mock.calls[0][1]); expect(removeNext).not.toHaveBeenCalled();
    const supports = vi.mocked(CSS.supports); const calls = supports.mock.calls.length;
    const listener = add.mock.calls[0][1]; if (typeof listener === 'function') listener(new Event('change')); else listener?.handleEvent(new Event('change'));
    expect(supports).toHaveBeenCalledTimes(calls);
  });
  it('keeps concurrent consumer listeners independent', () => {
    const connection = new Connection(); setConnection(connection); const remove = vi.spyOn(connection, 'removeEventListener');
    const first = renderHook(useMobileInfo); const second = renderHook(useMobileInfo); first.unmount(); expect(remove).toHaveBeenCalledOnce();
    connection.effectiveType = '2g'; act(() => connection.dispatchEvent(new Event('change'))); expect(second.result.current.connectionType).toBe('slow'); second.unmount(); expect(remove).toHaveBeenCalledTimes(2);
  });
  it('cleans partial subscription failure and ignores its retained callback', () => {
    let retained: EventListener | null = null;
    const remove = vi.fn(); setConnection({ addEventListener: (_type: string, listener: EventListener) => { retained = listener; throw new Error('Failed add'); }, removeEventListener: remove });
    const view = renderHook(useMobileInfo); expect(remove).toHaveBeenCalledOnce(); const calls = vi.mocked(CSS.supports).mock.calls.length;
    if (retained) (retained as EventListener)(new Event('change')); expect(CSS.supports).toHaveBeenCalledTimes(calls); view.unmount();
  });
  it('continues removing window listeners when optional removal throws', () => {
    setConnection({ addEventListener: vi.fn(), removeEventListener: () => { throw new Error('Failed remove'); } });
    const remove = vi.spyOn(window, 'removeEventListener'); const view = renderHook(useMobileInfo); expect(() => view.unmount()).not.toThrow(); expect(remove).toHaveBeenCalledWith('resize', expect.any(Function));
  });
  it('releases the discarded StrictMode subscription and the surviving one on unmount', () => {
    const connection = new Connection(); setConnection(connection); const add = vi.spyOn(connection, 'addEventListener'); const remove = vi.spyOn(connection, 'removeEventListener');
    const view = renderHook(useMobileInfo, { wrapper: ({ children }: PropsWithChildren) => <StrictMode>{children}</StrictMode> });
    expect(add).toHaveBeenCalledTimes(2); expect(remove).toHaveBeenCalledTimes(1); view.unmount(); expect(remove).toHaveBeenCalledTimes(2);
  });
});
