/**
 * `AbortSignal.any` is missing before Chrome 116 and iOS 17.4, and sending money needs it.
 * The iPhone app runs from iOS 16.
 */
export function anySignal(signals: Iterable<AbortSignal>): AbortSignal {
  const controller = new AbortController();
  const all = [...signals];
  const stop = (signal: AbortSignal) => {
    all.forEach(each => each.removeEventListener('abort', onAbort));
    controller.abort(signal.reason);
  };
  function onAbort(event: Event) { stop(event.target as AbortSignal); }
  const ended = all.find(signal => signal.aborted);
  if (ended) stop(ended); else all.forEach(signal => signal.addEventListener('abort', onAbort));
  return controller.signal;
}

AbortSignal.any ??= anySignal;
