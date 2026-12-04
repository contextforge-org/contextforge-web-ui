import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import { useGatewayExposureStatus } from "./useGatewayExposureStatus";

vi.mock("@/api/client", () => ({ api: { get: vi.fn() } }));
const get = vi.mocked(api.get);
beforeEach(() => {
  get.mockReset();
});

describe("useGatewayExposureStatus", () => {
  it("distinguishes unexposed sources, associations, and failed checks", async () => {
    get.mockImplementation(async (path) => {
      if (path.includes("failed")) throw new Error("Unavailable");
      return { servers: path.includes("exposed") ? [{ id: "virtual-1" }] : [] };
    });
    const { result } = renderHook(() =>
      useGatewayExposureStatus(["empty", "exposed", "failed"], true),
    );
    await waitFor(() => expect(result.current).toEqual({ empty: true, exposed: false }));
  });

  it("does not fetch without permission and clears results when permission is revoked", async () => {
    get.mockResolvedValue({ servers: [] });
    const { result, rerender } = renderHook(
      ({ enabled }) => useGatewayExposureStatus(["source-1"], enabled),
      { initialProps: { enabled: false } },
    );
    expect(get).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await waitFor(() => expect(result.current["source-1"]).toBe(true));
    rerender({ enabled: false });
    expect(result.current).toEqual({});
  });

  it("aborts an in-flight check when disabled", () => {
    get.mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHook(
      ({ enabled }) => useGatewayExposureStatus(["source-1"], enabled),
      { initialProps: { enabled: true } },
    );
    const signal = get.mock.calls[0][2] as AbortSignal;
    rerender({ enabled: false });
    expect(signal.aborted).toBe(true);
    expect(result.current).toEqual({});
  });

  it("reloads server associations instead of persisting a browser-only skipped flag", async () => {
    get
      .mockResolvedValueOnce({ servers: [] })
      .mockResolvedValueOnce({ servers: [{ id: "virtual-1" }] });
    const { result, rerender } = renderHook(
      ({ enabled }) => useGatewayExposureStatus(["source-1", "source-1"], enabled),
      { initialProps: { enabled: true } },
    );
    await waitFor(() => expect(result.current["source-1"]).toBe(true));
    expect(get).toHaveBeenCalledOnce();
    rerender({ enabled: false });
    rerender({ enabled: true });
    await waitFor(() => expect(result.current["source-1"]).toBe(false));
  });

  it("aborts stale checks and ignores their late responses", async () => {
    let resolveOld!: (value: unknown) => void;
    get
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValue({ servers: [] });
    const { result, rerender } = renderHook(({ id }) => useGatewayExposureStatus([id], true), {
      initialProps: { id: "old" },
    });
    const signal = get.mock.calls[0][2] as AbortSignal;
    rerender({ id: "new" });
    await waitFor(() => expect(result.current).toEqual({ new: true }));
    expect(signal.aborted).toBe(true);
    await act(async () => resolveOld({ servers: [] }));
    expect(result.current).toEqual({ new: true });
  });
  it("checks 100 sources once when ten pages are appended", async () => {
    get.mockResolvedValue({ servers: [] });
    const { result, rerender } = renderHook(({ ids }) => useGatewayExposureStatus(ids, true), {
      initialProps: { ids: [] as string[] },
    });
    for (let count = 10; count <= 100; count += 10) {
      const ids = Array.from({ length: count }, (_, index) => `source-${index}`);
      rerender({ ids });
      if (count > 10) expect(result.current["source-0"]).toBe(true);
      await waitFor(() => expect(Object.keys(result.current)).toHaveLength(count));
      expect(get).toHaveBeenCalledTimes(count);
    }
  });

  it("retains pending checks and limits concurrency across appended pages", async () => {
    const pending = new Map<string, () => void>();
    get.mockImplementation(
      (path) => new Promise((resolve) => pending.set(path, () => resolve({ servers: [] }))),
    );
    const { result, rerender } = renderHook(({ ids }) => useGatewayExposureStatus(ids, true), {
      initialProps: { ids: ["a", "b", "c", "d"] },
    });
    expect(get).toHaveBeenCalledTimes(4);
    const signals = get.mock.calls.map((call) => call[2] as AbortSignal);
    rerender({ ids: ["a", "b", "c", "d", "e", "f"] });
    expect(get).toHaveBeenCalledTimes(4);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
    await act(async () => {
      for (const resolve of [...pending.values()]) resolve();
    });
    expect(get).toHaveBeenCalledTimes(6);
    await act(async () => {
      for (const resolve of [...pending.values()]) resolve();
    });
    await waitFor(() => expect(Object.keys(result.current)).toHaveLength(6));
  });

  it("retries failed checks on an ID-set change without refetching resolved results", async () => {
    get.mockImplementation(async (path) => {
      if (path.includes("failed")) throw new Error("Unavailable");
      return { servers: [] };
    });
    const { result, rerender } = renderHook(({ ids }) => useGatewayExposureStatus(ids, true), {
      initialProps: { ids: ["saved", "failed"] },
    });
    await waitFor(() => expect(result.current.saved).toBe(true));
    expect(result.current.failed).toBeUndefined();
    get.mockResolvedValue({ servers: [] });
    rerender({ ids: ["saved", "failed", "new"] });
    await waitFor(() => expect(result.current).toEqual({ saved: true, failed: true, new: true }));
    expect(get.mock.calls.filter(([path]) => path.includes("/saved/"))).toHaveLength(1);
    expect(get.mock.calls.filter(([path]) => path.includes("/failed/"))).toHaveLength(2);
  });
});
