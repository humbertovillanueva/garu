/**
 * A call that waits for the typing to stop. `call(v)` restarts the wait; `cancel()` drops whatever was waiting, for a
 * reset, a removal or a page that goes away before the wait is up. Plain timers, so a test can drive it with a fake clock.
 */
export function debounced<T>(ms: number, fn: (v: T) => void): { call: (v: T) => void; cancel: () => void; pending: () => boolean } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    call(v) { clearTimeout(timer); timer = setTimeout(() => { timer = undefined; fn(v); }, ms); },
    cancel() { clearTimeout(timer); timer = undefined; },
    pending: () => timer !== undefined,
  };
}
