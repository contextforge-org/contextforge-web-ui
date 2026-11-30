import { useIntl } from "react-intl";
import { STATUS_ICON, STATUS_TONE_CLASS } from "@/lib/status";
import { STATUS_INDICATOR_TRIGGER_CLASS } from "@/components/ui/status-indicator";

export function ExposeComponentsAction({
  gatewayId,
  name,
  onClick,
  disabled,
}: {
  gatewayId?: string;
  name: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const intl = useIntl();
  const Icon = STATUS_ICON.warning;
  return (
    <button
      id={gatewayId ? `expose-components-${gatewayId}` : undefined}
      type="button"
      className={`${STATUS_INDICATOR_TRIGGER_CLASS} disabled:pointer-events-none disabled:opacity-50`}
      aria-label={intl.formatMessage({ id: "mcpServer.exposure.actionFor" }, { name })}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon className={`size-3.5 ${STATUS_TONE_CLASS.warning}`} aria-hidden="true" />
      {intl.formatMessage({ id: "mcpServer.exposure.action" })}
    </button>
  );
}
