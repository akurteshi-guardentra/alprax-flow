/** Preserve useful SDK error messages without trusting arbitrary thrown values. */
export function getErrorMessage(error: unknown, fallback: string): string {
  try {
    if (typeof error === 'object' && error !== null && 'message' in error) {
      const message = error.message;
      if (typeof message === 'string' && message.length > 0) return message;
    }
  } catch {
    // A hostile getter/proxy must not throw while handling the original error.
  }
  return fallback;
}
