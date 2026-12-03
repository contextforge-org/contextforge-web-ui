import { useEffect, useId, useRef, useState } from "react";
import { useIntl } from "react-intl";

import {
  StatusIndicator,
  StatusIndicatorIcon,
  STATUS_INDICATOR_TRIGGER_CLASS,
} from "@/components/ui/status-indicator";
import { isRetryableOAuthStatus, type OAuthStatusEntry } from "@/api/oauth";
import {
  getAvailabilityPresentation,
  getServerAvailability,
  needsOAuthAuthorization,
  type ServerAvailabilityInput,
} from "@/lib/serverStatus";
import { cn } from "@/lib/utils";
import { ServerStatusDetail } from "./ServerStatusDetail";

interface ServerStatusIndicatorProps {
  server: ServerAvailabilityInput & { name: string; lastError?: string | null };
  oauthStatus?: OAuthStatusEntry;
  compact?: boolean;
  authorizing?: boolean;
  /** Disable popover/authorization interaction when nested inside another interactive control. */
  interactive?: boolean;
  onAuthorize?: () => Promise<void>;
  onRetry?: () => void;
  authorizationManagementHint?: boolean;
  className?: string;
}

export function ServerStatusIndicator({
  server,
  oauthStatus,
  compact = false,
  authorizing = false,
  interactive = true,
  onAuthorize,
  onRetry,
  authorizationManagementHint = false,
  className,
}: ServerStatusIndicatorProps) {
  const intl = useIntl();
  const statusDescriptionId = useId();
  const [localAuthorizing, setIsAuthorizing] = useState(false);
  const wasRetryableRef = useRef(false);
  const statusTriggerRef = useRef<HTMLButtonElement>(null);
  const shouldRestoreFocusRef = useRef(false);
  const isAuthorizing = authorizing || localAuthorizing;
  const availability = getServerAvailability(server, oauthStatus);
  const presentation = getAvailabilityPresentation(availability);
  const StatusIcon = presentation.Icon;
  const authorize = needsOAuthAuthorization(availability) ? onAuthorize : undefined;
  const canRetry =
    availability === "authorization_unavailable" && isRetryableOAuthStatus(oauthStatus);
  const statusLabel = intl.formatMessage({
    id: compact ? presentation.shortLabelId : presentation.labelId,
  });
  const authorizingLabel = intl.formatMessage({ id: "mcpServer.status.authorizing" });
  const label = isAuthorizing ? authorizingLabel : statusLabel;
  const fullLabel = intl.formatMessage({ id: presentation.labelId });
  const isAbbreviated = compact && presentation.shortLabelId !== presentation.labelId;

  // A check started from this control reports progress in place. Anything else that
  // resolves to "checking", a first page load included, keeps the plain indicator.
  const isChecking = availability === "authorization_checking";
  if (!isChecking) wasRetryableRef.current = canRetry;
  const showRetry = Boolean(interactive && onRetry && (canRetry || wasRetryableRef.current));
  const showsAction = Boolean((interactive && authorize) || showRetry);

  // Resolving the action unmounts the button it was started from.
  useEffect(() => {
    if (showsAction || !shouldRestoreFocusRef.current) return;
    shouldRestoreFocusRef.current = false;

    const timeoutId = window.setTimeout(() => {
      const trigger = statusTriggerRef.current;
      if (!trigger) return;
      const { activeElement, body } = trigger.ownerDocument;
      if (activeElement === null || activeElement === body) trigger.focus();
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [showsAction]);

  if (interactive && authorize) {
    const runAuthorize = async () => {
      shouldRestoreFocusRef.current = true;
      setIsAuthorizing(true);
      try {
        await authorize();
      } finally {
        setIsAuthorizing(false);
      }
    };
    const actionLabel = intl.formatMessage({
      id: presentation.actionLabelId ?? presentation.labelId,
    });
    return (
      <button
        type="button"
        onClick={() => void runAuthorize()}
        disabled={isAuthorizing}
        aria-label={intl.formatMessage(
          { id: presentation.actionAriaLabelId ?? "mcpServer.status.authorizeTrigger" },
          { name: server.name },
        )}
        // The action replaces the status, which only the description still carries.
        aria-describedby={statusDescriptionId}
        className={cn(STATUS_INDICATOR_TRIGGER_CLASS, "disabled:opacity-70", className)}
      >
        <StatusIndicatorIcon Icon={StatusIcon} className={presentation.iconClassName} />
        <span className="grid justify-items-start text-muted-foreground">
          <span className="col-start-1 row-start-1">
            {isAuthorizing ? authorizingLabel : actionLabel}
          </span>
          <span className="invisible col-start-1 row-start-1" aria-hidden="true">
            {isAuthorizing ? actionLabel : authorizingLabel}
          </span>
        </span>
        <span id={statusDescriptionId} className="sr-only">
          {fullLabel}
        </span>
      </button>
    );
  }

  if (showRetry && onRetry) {
    // Pinned to the unavailable presentation so a check in flight does not swap the icon.
    const unavailablePresentation = getAvailabilityPresentation("authorization_unavailable");
    const retryLabel = intl.formatMessage({ id: "mcpServer.status.retry" });
    const checkingLabel = intl.formatMessage({ id: "mcpServer.status.authChecking.short" });
    return (
      <button
        type="button"
        onClick={() => {
          shouldRestoreFocusRef.current = true;
          onRetry();
        }}
        disabled={isChecking}
        aria-label={intl.formatMessage({ id: "mcpServer.status.retryFor" }, { name: server.name })}
        className={cn(STATUS_INDICATOR_TRIGGER_CLASS, "disabled:opacity-70", className)}
      >
        <StatusIndicatorIcon
          Icon={unavailablePresentation.Icon}
          className={unavailablePresentation.iconClassName}
        />
        <span className="grid justify-items-start text-muted-foreground">
          <span className="col-start-1 row-start-1">{isChecking ? checkingLabel : retryLabel}</span>
          <span className="invisible col-start-1 row-start-1" aria-hidden="true">
            {isChecking ? retryLabel : checkingLabel}
          </span>
        </span>
      </button>
    );
  }

  return (
    <StatusIndicator
      Icon={StatusIcon}
      iconClassName={presentation.iconClassName}
      triggerRef={statusTriggerRef}
      label={label}
      fullLabel={isAbbreviated ? fullLabel : undefined}
      triggerAriaLabel={intl.formatMessage(
        { id: "mcpServer.status.trigger" },
        { name: server.name, status: fullLabel },
      )}
      contentAriaLabel={intl.formatMessage(
        { id: "mcpServer.status.detail.label" },
        { name: server.name },
      )}
      className={className}
    >
      {interactive ? (
        <ServerStatusDetail
          availability={availability}
          enabled={server.enabled}
          serverName={server.name}
          lastSeen={server.lastSeen}
          lastError={server.lastError}
          onRetry={canRetry ? onRetry : undefined}
          authorizationManagementHint={authorizationManagementHint}
        />
      ) : undefined}
    </StatusIndicator>
  );
}
