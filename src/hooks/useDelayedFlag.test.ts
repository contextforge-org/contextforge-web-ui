import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDelayedFlag } from "./useDelayedFlag";

describe("useDelayedFlag", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts false and turns true only once the delay elapses", () => {
    const { result } = renderHook(() => useDelayedFlag(true, 200));
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
  });

  it("clears without delay", () => {
    const { result, rerender } = renderHook(({ value }) => useDelayedFlag(value, 200), {
      initialProps: { value: true },
    });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe(true);

    rerender({ value: false });
    expect(result.current).toBe(false);
  });

  it("restarts the delay on each new true", () => {
    const { result, rerender } = renderHook(({ value }) => useDelayedFlag(value, 200), {
      initialProps: { value: true },
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });

    rerender({ value: false });
    rerender({ value: true });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current).toBe(true);
  });
});
