const maxBytes = 4096;
export class BodyReadInterrupted extends Error {}

/** Deadline applies only while consuming the body, not to authentication or provider work. */
export async function readBody(request: Request, timeoutMs: number): Promise<unknown> {
  const length = request.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) throw new Error('Invalid length');
  if (!request.body) throw new Error('Missing body');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, text = '', complete = false;
  let interrupt!: (reason: BodyReadInterrupted) => void;
  const interrupted = new Promise<never>((_, reject) => { interrupt = reject; });
  const onAbort = () => interrupt(new BodyReadInterrupted());
  const timer = setTimeout(onAbort, timeoutMs);
  request.signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (request.signal.aborted) throw new BodyReadInterrupted();
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), interrupted]);
      if (request.signal.aborted) throw new BodyReadInterrupted();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('Oversized body');
      text += decoder.decode(value, { stream: true });
    }
    const value = JSON.parse(text + decoder.decode());
    complete = true;
    return value;
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', onAbort);
    // A stream's underlying cancel promise may never settle. Do not await it.
    if (!complete) {
      try { void reader.cancel().catch(() => undefined); } catch { /* Already closed. */ }
    }
    reader.releaseLock();
  }
}
