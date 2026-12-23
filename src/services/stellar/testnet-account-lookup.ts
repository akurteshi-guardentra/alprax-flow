import { StrKey } from '@stellar/stellar-sdk';
const endpoint = 'https://horizon-testnet.stellar.org/accounts/';
const maxBytes = 131072;
const deadlineMs = 10000;

/** Read-only server transport candidate. Runtime must use native trusted fetch;
 * injection exists for offline tests, not caller-selected URLs or transports.
 * No credentials, redirects, submission, retries or mainnet configuration.
 */
export function createTestnetAccountLookup(fetcher: typeof fetch = fetch) {
  return async (source: string) => {
    const unavailable = () => new Error('Testnet account unavailable');
    if (typeof source !== 'string' || !StrKey.isValidEd25519PublicKey(source)) throw unavailable();
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(unavailable()); }, deadlineMs);
    });
    try {
      const work = async () => {
        const response = await fetcher(endpoint + source, { method: 'GET', redirect: 'error',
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
        if (!record || typeof record !== 'object' || Array.isArray(record) || record.account_id !== source
          || !record.thresholds || !Array.isArray(record.signers) || record.signers.length !== 1) throw unavailable();
        const signer = record.signers[0];
        const low = record.thresholds.low_threshold, medium = record.thresholds.med_threshold;
        if (!signer || signer.key !== source || signer.type !== 'ed25519_public_key'
          || ![low, medium, signer.weight].every(n => Number.isInteger(n) && n >= 0 && n <= 255)
          || signer.weight < Math.max(1, low, medium)) throw unavailable();
        // Restrict to the supported single-master account policy. Do not export
        // balances, links or any caller-selected signer list as authority.
        return { account_id: source,
          thresholds: { low_threshold: low as number, med_threshold: medium as number },
          signers: [{ key: source, type: 'ed25519_public_key', weight: signer.weight as number }] };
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
