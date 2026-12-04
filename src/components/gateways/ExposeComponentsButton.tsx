import { useRef, useState } from "react";
import { Settings } from "lucide-react";
import { useIntl } from "react-intl";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Opens the component exposure form. */
export function ExposeComponentsButton({
  gatewayId,
  name,
  onClick,
}: {
  gatewayId: string;
  name: string;
  onClick: () => void;
}) {
  const intl = useIntl();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hoveredRef = useRef(false);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next) => {
        const trigger = triggerRef.current;
        const openedByFocus =
          !hoveredRef.current &&
          trigger === document.activeElement &&
          !trigger?.matches(":focus-visible");
        if (next && openedByFocus) return;
        setOpen(next);
      }}
    >
      <TooltipTrigger asChild>
        <Button
          ref={triggerRef}
          id={`expose-components-${gatewayId}`}
          type="button"
          variant="ghost"
          size="icon-xs"
          // Absorbs the 24px control into a 16px line so the row keeps its height.
          className="-my-1 text-muted-foreground"
          aria-label={intl.formatMessage({ id: "mcpServer.exposure.actionFor" }, { name })}
          // Radix opens on pointermove.
          onPointerMove={() => (hoveredRef.current = true)}
          onPointerLeave={() => (hoveredRef.current = false)}
          onClick={onClick}
        >
          <Settings className="size-3.5" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{intl.formatMessage({ id: "mcpServer.exposure.tooltip" })}</TooltipContent>
    </Tooltip>
  );
}
