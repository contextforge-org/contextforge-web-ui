import { Activity, CircleDashed, CircleSlash, KeyRound, type LucideIcon } from "lucide-react";

import type { OAuthStatusEntry } from "@/api/oauth";
import { STATUS_ICON, STATUS_TONE_CLASS } from "@/lib/status";

export type ServerAvailability =
  | "active"
  | "authorization_required"
  | "authorization_expired"
  | "authorization_expiring"
  | "authorization_checking"
  | "authorization_unavailable"
  | "unreachable"
  | "checking"
  | "inactive";

const AUTHORIZATION_AVAILABILITIES: ReadonlySet<ServerAvailability> = new Set([
  "authorization_required",
  "authorization_expired",
  "authorization_expiring",
  "authorization_checking",
  "authorization_unavailable",
]);

export interface ServerAvailabilityInput {
  enabled: boolean;
  reachable: boolean;
  lastSeen?: string | null;
}

export function isOAuthServer(server: {
  authType?: string | null;
  oauthConfig?: unknown;
}): boolean {
  return server.authType?.toLowerCase() === "oauth" || server.oauthConfig != null;
}

interface AvailabilityPresentation {
  Icon: LucideIcon;
  iconClassName: string;
  labelId: string;
  shortLabelId: string;
  actionLabelId?: string;
  actionAriaLabelId?: string;
  detailId: string;
  /** Shown where the server contributes nothing, which `detailId` does not fit. */
  emptyId: string;
}

const PRESENTATION: Record<ServerAvailability, AvailabilityPresentation> = {
  active: {
    Icon: Activity,
    iconClassName: "text-success",
    labelId: "mcpServer.status.active",
    shortLabelId: "mcpServer.status.active",
    detailId: "mcpServer.status.detail.active",
    emptyId: "gateways.details.noComponentsFound",
  },
  authorization_required: {
    Icon: KeyRound,
    iconClassName: STATUS_TONE_CLASS.info,
    labelId: "mcpServer.status.authRequired",
    shortLabelId: "mcpServer.status.auth.short",
    actionLabelId: "mcpServer.status.auth.authorize",
    actionAriaLabelId: "mcpServer.status.authorizeTrigger",
    detailId: "mcpServer.status.detail.authRequired",
    emptyId: "mcpServer.status.empty.authRequired",
  },
  authorization_expired: {
    Icon: STATUS_ICON.error,
    iconClassName: "text-destructive",
    labelId: "mcpServer.status.authExpired",
    shortLabelId: "mcpServer.status.auth.short",
    actionLabelId: "mcpServer.status.auth.reauthorize",
    actionAriaLabelId: "mcpServer.status.reauthorizeTrigger",
    detailId: "mcpServer.status.detail.authExpired",
    emptyId: "mcpServer.status.empty.authExpired",
  },
  authorization_expiring: {
    Icon: STATUS_ICON.warning,
    iconClassName: "text-warning",
    labelId: "mcpServer.status.authExpiring",
    shortLabelId: "mcpServer.status.auth.short",
    actionLabelId: "mcpServer.status.auth.reauthorize",
    actionAriaLabelId: "mcpServer.status.reauthorizeTrigger",
    detailId: "mcpServer.status.detail.authExpiring",
    // Authorization still holds, so an empty list is not an authorization problem.
    emptyId: "gateways.details.noComponentsFound",
  },
  authorization_checking: {
    Icon: CircleDashed,
    iconClassName: "text-muted-foreground",
    labelId: "mcpServer.status.authChecking",
    shortLabelId: "mcpServer.status.authChecking.short",
    detailId: "mcpServer.status.detail.authChecking",
    emptyId: "mcpServer.status.empty.authChecking",
  },
  authorization_unavailable: {
    Icon: STATUS_ICON.info,
    iconClassName: STATUS_TONE_CLASS.info,
    labelId: "mcpServer.status.authUnavailable",
    shortLabelId: "mcpServer.status.unavailable",
    detailId: "mcpServer.status.detail.authUnavailable",
    emptyId: "mcpServer.status.empty.authUnavailable",
  },
  unreachable: {
    Icon: CircleSlash,
    iconClassName: "text-muted-foreground",
    labelId: "mcpServer.status.offline",
    shortLabelId: "mcpServer.status.offline",
    detailId: "mcpServer.status.detail.unreachable",
    emptyId: "mcpServer.status.empty.unreachable",
  },
  checking: {
    Icon: CircleDashed,
    iconClassName: "text-muted-foreground",
    labelId: "mcpServer.status.checking",
    shortLabelId: "mcpServer.status.checking",
    detailId: "mcpServer.status.detail.checking",
    emptyId: "mcpServer.status.empty.checking",
  },
  inactive: {
    Icon: CircleDashed,
    iconClassName: "text-muted-foreground",
    labelId: "mcpServer.status.inactive",
    shortLabelId: "mcpServer.status.inactive",
    detailId: "mcpServer.status.detail.inactive",
    emptyId: "mcpServer.status.empty.inactive",
  },
};

export function getServerAvailability(
  server: ServerAvailabilityInput,
  oauthStatus?: OAuthStatusEntry,
): ServerAvailability {
  // Caller-scoped authorization state intentionally outranks server lifecycle,
  // including for disabled servers, so failures never imply usable authorization.
  if (oauthStatus?.state === "loading") return "authorization_checking";
  if (oauthStatus?.state === "unavailable") return "authorization_unavailable";
  if (oauthStatus?.state === "ready") {
    if (oauthStatus.tokenStatus === "missing") return "authorization_required";
    if (oauthStatus.tokenStatus === "expired") return "authorization_expired";
    if (oauthStatus.tokenStatus === "near_expiry") return "authorization_expiring";
  }
  if (!server.enabled) return "inactive";
  if (server.reachable) return "active";
  return server.lastSeen ? "unreachable" : "checking";
}

export function getAvailabilityPresentation(availability: ServerAvailability) {
  return PRESENTATION[availability];
}

export function needsOAuthAuthorization(availability: ServerAvailability): boolean {
  return (
    availability === "authorization_required" ||
    availability === "authorization_expired" ||
    availability === "authorization_expiring"
  );
}

export function isAuthorizationAvailability(availability: ServerAvailability): boolean {
  return AUTHORIZATION_AVAILABILITIES.has(availability);
}
