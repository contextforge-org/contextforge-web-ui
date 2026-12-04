import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useIntl } from "react-intl";
import { useQuery } from "@/hooks/useQuery";
import type { GatewayRead } from "@/generated/types";
import { Button } from "@/components/ui/button";
import { InlineNotification } from "@/components/ui/inline-notification";
import { Loading } from "@/components/ui/loading";
import { ExposeComponentsForm } from "./ExposeComponentsForm";

export function GatewayExposureStep({
  gatewayId,
  onBack,
  onCancel,
}: {
  gatewayId: string;
  onBack: () => void;
  onCancel?: () => void;
}) {
  const intl = useIntl();
  const containerRef = useRef<HTMLDivElement>(null);
  const [isCreating, setIsCreating] = useState(false);
  const { data, error, isLoading, refetch } = useQuery<GatewayRead>(
    `/v1/mcp-servers/${encodeURIComponent(gatewayId)}`,
  );

  useEffect(() => {
    containerRef.current?.focus();
  }, [gatewayId]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={intl.formatMessage({ id: "mcpServer.exposure.action" })}
      tabIndex={-1}
      className="outline-none"
    >
      <div className="mx-auto mt-6 max-w-5xl">
        <Button type="button" variant="ghost" onClick={onBack} disabled={isCreating}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          {intl.formatMessage({ id: "mcpServer.exposure.back" })}
        </Button>
      </div>
      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <div className="mx-auto mt-6 max-w-5xl space-y-3">
          <InlineNotification
            type="error"
            message={intl.formatMessage({ id: "mcpServer.exposure.loadError" })}
          />
          <Button type="button" variant="outline" onClick={() => void refetch().catch(() => {})}>
            {intl.formatMessage({ id: "mcpServer.catalog.retry" })}
          </Button>
        </div>
      ) : (
        <ExposeComponentsForm
          gatewayId={gatewayId}
          gatewayName={data.name}
          onCancel={onCancel}
          onSubmittingChange={setIsCreating}
          visibility={data.visibility ?? "private"}
          teamId={data.teamId ?? undefined}
        />
      )}
    </div>
  );
}
