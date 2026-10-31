import { describe, expect, it } from 'vitest';
import { getErrorMessage } from '@/utils/error-message';

describe('unknown thrown values', () => {
  it.each([null, undefined, 1, 'raw error', {}, { message: '' }, { message: 42 }])('uses the existing fallback for %j', error => {
    expect(getErrorMessage(error, 'Fallback')).toBe('Fallback');
  });
  it.each([new Error('SDK message'), { message: 'SDK message' }])('preserves a string message', error => {
    expect(getErrorMessage(error, 'Fallback')).toBe('SDK message');
  });
  it('does not throw again when a message getter throws', () => {
    const error = Object.defineProperty({}, 'message', { get() { throw new Error('getter'); } });
    expect(getErrorMessage(error, 'Fallback')).toBe('Fallback');
  });
});
