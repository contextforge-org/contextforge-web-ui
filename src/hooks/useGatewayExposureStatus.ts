import { useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import type { GatewayImpactPreview } from "@/api/catalog";

/** Unknown/failed checks must not be presented as an unexposed source. */
export function useGatewayExposureStatus(gatewayIds: string[], enabled: boolean) {
  const idsKey = JSON.stringify([...new Set(gatewayIds)].sort());
  const [unexposed, setUnexposed] = useState<Record<string, boolean>>({});
  const results = useRef(new Map<string, boolean>());
  const requests = useRef(new Map<string, AbortController>());
  const queue = useRef<string[]>([]);
  const currentIds = useRef(new Set<string>());
  const pump = useRef(() => {});

  useEffect(() => {
    currentIds.current = new Set(enabled ? (JSON.parse(idsKey) as string[]) : []);
    results.current.forEach((_, id) => {
      if (!currentIds.current.has(id)) results.current.delete(id);
    });
    requests.current.forEach((controller, id) => {
      if (!currentIds.current.has(id)) {
        controller.abort();
        requests.current.delete(id);
      }
    });
    setUnexposed(Object.fromEntries(results.current));
    queue.current = [...currentIds.current].filter(
      (id) => !results.current.has(id) && !requests.current.has(id),
    );

    pump.current = () => {
      // Retain in-flight checks across pagination and bound total concurrency.
      while (requests.current.size < 4 && queue.current.length) {
        const id = queue.current.shift()!;
        const controller = new AbortController();
        requests.current.set(id, controller);
        void api
          .get<GatewayImpactPreview>(
            `/v1/gateways/${encodeURIComponent(id)}/impact-preview`,
            undefined,
            controller.signal,
          )
          .then((preview) => {
            if (controller.signal.aborted || !currentIds.current.has(id)) return;
            results.current.set(id, preview.servers.length === 0);
            setUnexposed(Object.fromEntries(results.current));
          })
          .catch(() => {
            // Failed checks remain unknown; a later ID-set change can retry them.
          })
          .finally(() => {
            if (requests.current.get(id) === controller) requests.current.delete(id);
            pump.current();
          });
      }
    };
    pump.current();
  }, [idsKey, enabled]);

  useEffect(
    () => () => {
      pump.current = () => {};
      queue.current = [];
      requests.current.forEach((controller) => controller.abort());
      requests.current.clear();
    },
    [],
  );

  return enabled ? unexposed : {};
}
