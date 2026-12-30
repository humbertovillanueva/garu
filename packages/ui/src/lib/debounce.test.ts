import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debounced } from "./debounce";

describe("debounced", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("fires once the typing stops, with the last value", () => {
    const got: string[] = [];
    const d = debounced<string>(250, (v) => got.push(v));
    d.call("d"); vi.advanceTimersByTime(100); d.call("di"); vi.advanceTimersByTime(100); d.call("digest2");
    expect(d.pending()).toBe(true);
    vi.advanceTimersByTime(249); expect(got).toEqual([]);
    vi.advanceTimersByTime(1); expect(got).toEqual(["digest2"]);
    expect(d.pending()).toBe(false);
  });
  it("a cancel inside the wait drops the value for good: a removal or a reset wins over the keystroke", () => {
    const got: string[] = [];
    const d = debounced<string>(250, (v) => got.push(v));
    d.call("digest2"); vi.advanceTimersByTime(100); d.cancel();
    vi.advanceTimersByTime(1000);
    expect(got).toEqual([]);
    expect(d.pending()).toBe(false);
  });
  it("a cancel when the page goes away keeps the timer from writing an address later", () => {
    let address = "#/agents";
    const d = debounced<string>(250, (v) => (address = `#/runs?q=${v}`));
    d.call("quickcheck"); d.cancel();
    vi.advanceTimersByTime(300);
    expect(address).toBe("#/agents");
  });
});
