import { useEffect, useState } from "react";
import { api } from "@/api/client";
import type { GatewayImpactPreview } from "@/api/catalog";

/** Unknown/failed checks must not be presented as an unexposed source. */
export function useGatewayExposureStatus(gatewayIds: string[], enabled: boolean) {
  const idsKey = JSON.stringify([...new Set(gatewayIds)].sort());
  const [unexposed, setUnexposed] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setUnexposed({});
    if (!enabled) return;
    const controller = new AbortController();
    const pending = (JSON.parse(idsKey) as string[])[Symbol.iterator]();
    // Bound parallel requests when a catalog contains many connected entries.
    const worker = async () => {
      for (const id of pending) {
        if (controller.signal.aborted) return;
        try {
          const preview = await api.get<GatewayImpactPreview>(
            `/v1/gateways/${encodeURIComponent(id)}/impact-preview`,
            undefined,
            controller.signal,
          );
          if (!controller.signal.aborted) {
            setUnexposed((current) => ({ ...current, [id]: preview.servers.length === 0 }));
          }
        } catch {
          // Keep connection status usable when association checks are unavailable.
        }
      }
    };
    void Promise.all(Array.from({ length: 4 }, worker));
    return () => controller.abort();
  }, [idsKey, enabled]);

  return enabled ? unexposed : {};
}
