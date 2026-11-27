const endpoint = 'https://horizon-testnet.stellar.org/transactions/';
const maxBytes = 131072;
const deadlineMs = 10000;

/** Read-only server transport candidate. Runtime must use native trusted fetch;
 * injection exists for offline tests, not caller-selected URLs or transports.
 * No credentials, redirects, submission, retries or mainnet configuration.
 */
export function createTestnetLedgerLookup(fetcher: typeof fetch = fetch) {
  return async (hash: string) => {
    const unavailable = () => new Error('Testnet ledger unavailable');
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw unavailable();
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(unavailable()); }, deadlineMs);
    });
    try {
      const work = async () => {
        const response = await fetcher(endpoint + hash, { method: 'GET', redirect: 'error',
          credentials: 'omit', cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller.signal });
        if (controller.signal.aborted) { void response.body?.cancel().catch(() => {}); throw unavailable(); }
        reader = response.body?.getReader();
        if (!reader || response.status !== 200 || response.redirected) throw unavailable();
        const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/json' && contentType !== 'application/hal+json') throw unavailable();
        const chunks: Uint8Array[] = []; let size = 0;
        while (true) {
          const chunk = await reader.read();
          if (controller.signal.aborted) throw unavailable();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > maxBytes) throw unavailable();
          chunks.push(chunk.value);
        }
        const bytes = new Uint8Array(size); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        // Raw Horizon JSON uses ledger; the installed SDK exposes ledger_attr.
        // Normalize explicitly, never accept a caller-provided ledger_attr alias.
        if (!record || typeof record !== 'object' || Array.isArray(record) || record.hash !== hash
          || !Number.isSafeInteger(record.ledger) || record.ledger <= 0 || record.ledger > 2147483647
          || typeof record.successful !== 'boolean' || typeof record.envelope_xdr !== 'string'
          || record.envelope_xdr.length === 0 || record.envelope_xdr.length > 16384) throw unavailable();
        return Object.freeze({ hash, ledger_attr: record.ledger, successful: record.successful, envelope_xdr: record.envelope_xdr });
      };
      return await Promise.race([work(), deadline]);
    } catch { throw unavailable(); }
    finally {
      if (timer !== undefined) clearTimeout(timer);
      controller.abort();
      if (reader) void reader.cancel().catch(() => {});
    }
  };
}
