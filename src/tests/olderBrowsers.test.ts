import { describe, expect, it } from 'vitest';
import { anySignal } from '@/lib/older-browsers';

describe('signals on older phones', () => {
  it('ends with the first signal that ends, and keeps its reason', () => {
    const [first, second] = [new AbortController(), new AbortController()];
    const signal = anySignal([first.signal, second.signal]);
    expect(signal.aborted).toBe(false);
    second.abort('too late');
    first.abort('closed');
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe('too late');
  });

  it('has ended from the start when one of them has', () => {
    expect(anySignal([new AbortController().signal, AbortSignal.abort('gone')]).reason).toBe('gone');
  });
});
