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
});
