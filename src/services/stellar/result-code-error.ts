/** Interpret known Horizon rejection codes without replacing malformed errors. */
export function safeErrorField(error: unknown, key: 'message' | 'name'): string | undefined {
  try {
    if (error === null || typeof error !== 'object') return undefined;
    const value = Object.getOwnPropertyDescriptor(error, key)?.value;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Horizon answers 404 only when the account is not on the ledger. */
export function isAccountNotFound(error: unknown): boolean {
  return (error as { response?: { status?: unknown } } | null | undefined)?.response?.status === 404;
}

export function resultCodeError(error: unknown): string | undefined {
  const field = (value: unknown, key: string): unknown => {
    if (value === null || typeof value !== 'object') return undefined;
    return Object.getOwnPropertyDescriptor(value, key)?.value;
  };
  try {
    const codes = field(field(field(field(error, 'response'), 'data'), 'extras'), 'result_codes');
    if (field(codes, 'transaction') === 'tx_bad_seq') return 'SEQUENCE_ERROR';
    const operations = field(codes, 'operations');
    if (!Array.isArray(operations)) return undefined;
    // Do not invoke a supplied includes method or accessor-backed array entries.
    const values = Object.getOwnPropertyDescriptors(operations);
    const contains = (code: string) => Object.keys(values).some(key => /^(0|[1-9]\d*)$/.test(key) && values[key].value === code);
    if (contains('op_underfunded')) return 'INSUFFICIENT_BALANCE';
    if (contains('op_no_destination')) return 'DESTINATION_NOT_FOUND';
  } catch {
    // Proxies may reject inspection; preserve the original rejection.
  }
  return undefined;
}
