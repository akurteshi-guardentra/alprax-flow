type Review = { source: string; destination: string; amount: string; maxFeeStroops: string };
type Operation = { kind: 'reserve'; envelope: string; review: Review }
  | { kind: 'recover'; source: string; attemptId?: string; hash?: string };
type Context = { token: string; signal: AbortSignal; assertCurrent: () => void };

/** Trusted application configuration only; never accept endpoints from a message,
 * wallet record or API response. This transport returns untrusted JSON, NOT a
 * signing capability. The controller must validate exact intent and session scope.
 * No retry: a failed response may follow a committed reservation/confirmation.
 */
export function createPaymentTransport(config: { reserveUrl: string; recoverUrl: string }, fetcher: typeof fetch = fetch) {
  const urls = { reserve: new URL(config.reserveUrl), recover: new URL(config.recoverUrl) };
  for (const url of Object.values(urls)) {
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Invalid payment endpoint configuration');
    }
  }
  if (urls.reserve.origin !== urls.recover.origin || urls.reserve.href === urls.recover.href) {
    throw new Error('Invalid payment endpoint configuration');
  }
  return async (operation: Operation, context: Context): Promise<unknown> => {
    const unavailable = () => new Error('Payment response unavailable; recovery required');
    const controller = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detach: (() => void) | undefined;
    try {
      const { token, signal, assertCurrent } = context;
      const check = () => { if (controller.signal.aborted || signal.aborted) throw unavailable(); assertCurrent(); };
      check();
      if (typeof token !== 'string' || !token || /\s/.test(token) || token.length > 16377) throw unavailable();
      const kind = operation.kind;
      if (kind !== 'reserve' && kind !== 'recover') throw unavailable();
      const body = JSON.stringify(kind === 'reserve'
        ? { envelope: operation.envelope, source: operation.review.source, destination: operation.review.destination,
          amount: operation.review.amount, maxFeeStroops: operation.review.maxFeeStroops }
        : { source: operation.source, ...(operation.attemptId === undefined ? {} : { attemptId: operation.attemptId }),
          ...(operation.hash === undefined ? {} : { hash: operation.hash }) });
      if (new TextEncoder().encode(body).byteLength > 4096) throw unavailable();
      const stopped = new Promise<never>((_, reject) => {
        const stop = () => { controller.abort(); reject(unavailable()); };
        signal.addEventListener('abort', stop, { once: true });
        detach = () => signal.removeEventListener('abort', stop);
        timer = setTimeout(stop, 20000);
      });
      const work = async () => {
        check();
        const response = await fetcher(urls[kind].href, { method: 'POST', redirect: 'error', credentials: 'omit',
          cache: 'no-store', signal: controller.signal, headers: { Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json', Accept: 'application/json' }, body });
        if (controller.signal.aborted || signal.aborted) {
          void response.body?.cancel().catch(() => {}); throw unavailable();
        }
        reader = response.body?.getReader();
        check();
        if (!reader || response.status !== 200 || response.redirected
          || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw unavailable();
        const chunks: Uint8Array[] = []; let size = 0;
        while (true) {
          const chunk = await reader.read(); check();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > 32768) throw unavailable();
          chunks.push(chunk.value);
        }
        const bytes = new Uint8Array(size); let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const result: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        check();
        return result;
      };
      return await Promise.race([work(), stopped]);
    } catch { throw unavailable(); }
    finally {
      if (timer !== undefined) clearTimeout(timer);
      detach?.(); controller.abort();
      if (reader) void reader.cancel().catch(() => {});
    }
  };
}
