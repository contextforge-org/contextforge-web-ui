import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { toast } from "sonner";

import { ApiError } from "@/api/client";
import { resourcesApi, type ResourceTestContent } from "@/api/resources";
import { parseApiError } from "@/lib/errorUtils";

// Rapid repeated triggers (double-clicking Preview, mashing Enter on the
// focused button) collapse into a single fetch instead of one request per
// click — trailing-edge debounce, so only the last call in a burst runs.
const RUN_DEBOUNCE_MS = 300;

export interface ResourcePreviewSuccess {
  content: ResourceTestContent;
  contents?: ResourceTestContent[];
  renderTimeMs: number;
  status: number;
}

export interface ResourcePreviewFailure {
  message: string;
  renderTimeMs: number;
  status: number | null;
}

export interface ResourcePreviewState {
  run: () => Promise<void>;
  reset: () => void;
  isLoading: boolean;
  result: ResourcePreviewSuccess | null;
  error: ResourcePreviewFailure | null;
  hasRun: boolean;
}

/**
 * Reads a concrete resource URI and manages cancellation, timing, and errors.
 * A server ID selects the scoped RPC path. Standalone previews use the test endpoint.
 */
export function useResourcePreview(
  uri: string,
  options: { serverId?: string; enabled?: boolean } = {},
): ResourcePreviewState {
  const { serverId, enabled = true } = options;
  const intl = useIntl();
  const [isLoading, setLoading] = useState(false);
  const [result, setResult] = useState<ResourcePreviewSuccess | null>(null);
  const [error, setError] = useState<ResourcePreviewFailure | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceResolveRef = useRef<(() => void) | null>(null);

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    debounceResolveRef.current?.();
    debounceResolveRef.current = null;
  }, []);

  // Clear stale result/error when the caller switches to a different resource.
  useEffect(() => {
    abortRef.current?.abort();
    setLoading(false);
    setResult(null);
    setError(null);
    clearDebounce();
    return () => {
      clearDebounce();
      abortRef.current?.abort();
    };
  }, [uri, serverId, enabled, clearDebounce]);

  const reset = useCallback(() => {
    clearDebounce();
    abortRef.current?.abort();
    abortRef.current = null;
    setResult(null);
    setError(null);
    setLoading(false);
  }, [clearDebounce]);

  const executeRun = useCallback(async () => {
    if (!enabled) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    const startedAt = performance.now();
    try {
      const response =
        serverId !== undefined
          ? await resourcesApi.readThroughServer(serverId, uri, { signal: controller.signal })
          : await resourcesApi.test(uri, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const renderTimeMs = Math.round(performance.now() - startedAt);
      setResult({ ...response, renderTimeMs });
    } catch (err) {
      if (controller.signal.aborted) return;
      const renderTimeMs = Math.round(performance.now() - startedAt);
      const status = err instanceof ApiError ? err.status : null;
      const message = parseApiError(err, err instanceof Error ? err.message : "Unknown error");
      setError({ message, renderTimeMs, status });
      setResult(null);
      toast.error(intl.formatMessage({ id: "resources.details.preview.error" }));
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [uri, serverId, enabled, intl]);

  const run = useMemo(() => {
    return () =>
      new Promise<void>((resolve) => {
        clearDebounce();
        debounceResolveRef.current = resolve;
        debounceTimerRef.current = setTimeout(() => {
          debounceTimerRef.current = null;
          debounceResolveRef.current = null;
          resolve(executeRun());
        }, RUN_DEBOUNCE_MS);
      });
  }, [executeRun, clearDebounce]);

  return {
    run,
    reset,
    isLoading,
    result,
    error,
    hasRun: result !== null || error !== null,
  };
}
