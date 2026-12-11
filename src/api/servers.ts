/**
 * MCP Servers API service
 *
 * Wraps /v1/mcp-servers backend endpoint but exposes as "servers" API
 * for frontend consistency.
 */

import { api } from "./client";
import { getOAuthStatuses, type OAuthUserTokenStatus } from "./oauth";
import type { ServersResponse, MCPServer } from "../types/server";
import type {
  GatewayHandshakeRequest,
  GatewayHandshakeResponse,
  GatewayRefreshResponse,
  GatewayTestRequest,
  GatewayTestResponse,
} from "@/generated/types";
import type {
  OAuthConnectionValidationRequest,
  OAuthConnectionValidationResponse,
} from "./contracts/oauthConnectionValidation";
import { validateServerId } from "@/utils/serverId";

const serverByIdRequestCache = new Map<string, Promise<MCPServer>>();

export const MAX_OAUTH_ERROR_LENGTH = 1000;

function providerErrorText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  return text.length > MAX_OAUTH_ERROR_LENGTH
    ? `${text.slice(0, MAX_OAUTH_ERROR_LENGTH - 1)}…`
    : text;
}

/** Provider callback failure; render only bounded plain-text fields. */
export class OAuthAuthorizationError extends Error {
  readonly code?: string;
  readonly description?: string;
  readonly errorCode?: string;
  readonly failedStage?: string;
  readonly reauthorizationRequired: boolean;

  constructor(code?: unknown, description?: unknown, details?: Partial<OAuthCallbackResult>) {
    const safeCode = providerErrorText(code);
    const safeDescription = providerErrorText(description);
    super(safeDescription || safeCode || "OAuth authorization failed");
    this.name = "OAuthAuthorizationError";
    this.code = safeCode;
    this.description = safeDescription;
    this.errorCode = providerErrorText(details?.errorCode) ?? safeCode;
    this.failedStage = providerErrorText(details?.failedStage);
    this.reauthorizationRequired = details?.reauthorizationRequired === true;
  }
}

/** No callback arrived before the authorization deadline. */
export class OAuthTimeoutError extends OAuthAuthorizationError {
  constructor() {
    super(
      "authorization_timeout",
      "Authorization timed out. If you are still signing in, finish in the authorization window and refresh this page. Otherwise, try again.",
    );
    this.name = "OAuthTimeoutError";
  }
}

/** The user closed the OAuth popup. Typed so callers can stay quiet about it. */
export class OAuthCancelledError extends Error {
  constructor() {
    super("OAuth authorization was cancelled");
    this.name = "OAuthCancelledError";
  }
}

/** The browser refused to open the OAuth popup. Retrying won't help until the setting changes. */
export class OAuthPopupBlockedError extends Error {
  constructor() {
    super("Failed to open OAuth authorization window. Please check your popup blocker settings.");
    this.name = "OAuthPopupBlockedError";
  }
}

// Bound the entire flow, including a stalled nonce or a popup that never reports back.
export const OAUTH_AUTHORIZATION_TIMEOUT_MS = 3 * 60_000;

// Providers that send Cross-Origin-Opener-Policy (e.g. Stripe) sever the popup
// from this page: `window.opener` is null in the popup, so no postMessage
// arrives, and `authWindow.closed` reads true while the user is still
// authorizing. So a closed popup isn't proof of cancellation; keep checking the
// caller's token state for a while before reporting it.
const OAUTH_CLOSED_GRACE_MS = 60_000;
const OAUTH_CLOSED_POLL_MS = 2_000;
// With the opener severed the callback page can't postMessage a failure, so it
// broadcasts it on this same-origin channel instead (server/src/lib/oauth-upstream-forward.ts).
const OAUTH_CALLBACK_CHANNEL = "contextforge_oauth_callback";
// Upper bound on a single status read, so a stalled request can't hold the flow open.
const OAUTH_STATUS_READ_TIMEOUT_MS = 5_000;

/**
 * The caller's token state, or null when it can't be read. The gateway reports
 * `unknown` when the lookup itself failed, which says nothing about the token,
 * so it counts as unavailable (same as useOAuthStatuses).
 */
async function readOAuthTokenStatus(
  id: string,
  signal: AbortSignal,
): Promise<OAuthUserTokenStatus | null> {
  const read = new AbortController();
  const timeout = setTimeout(() => read.abort(), OAUTH_STATUS_READ_TIMEOUT_MS);
  const abort = () => {
    clearTimeout(timeout);
    read.abort();
  };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  try {
    const { statuses } = await getOAuthStatuses([id], read.signal);
    const tokenStatus = statuses[id]?.user_token_status;
    return tokenStatus && tokenStatus.status !== "unknown" ? tokenStatus : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

/** True when the token was issued or refreshed after `baseline` was read. */
function authorizedSince(baseline: OAuthUserTokenStatus, current: OAuthUserTokenStatus | null) {
  if (!current?.authorized) return false;
  return !baseline.authorized || current.updated_at !== baseline.updated_at;
}

// One live attempt per gateway. A new trigger ends the pending one as cancelled,
// so retrying after closing the popup doesn't wait out the severed-popup grace period.
const activeOAuthAttempts = new Map<string, () => void>();
// Timeout leaves sign-in undisturbed; only an explicit retry closes that popup.
const timedOutOAuthPopups = new Map<string, Window>();

function openOAuthAuthorizationPopup(): Window {
  const width = 600;
  const height = 700;
  const left = window.screenX + (window.outerWidth - width) / 2;
  const top = window.screenY + (window.outerHeight - height) / 2;
  // A fresh window prevents older callbacks and other servers from sharing a popup.
  const authWindow = window.open(
    "",
    "_blank",
    `width=${width},height=${height},left=${left},top=${top},toolbar=no,location=no,status=no,menubar=no,scrollbars=yes,resizable=yes`,
  );

  if (!authWindow) {
    throw new OAuthPopupBlockedError();
  }

  return authWindow;
}

export const serversApi = {
  /**
   * List all MCP servers with cursor-based pagination
   */
  list: (params?: {
    cursor?: string;
    limit?: number;
    include_inactive?: boolean;
    signal?: AbortSignal;
  }): Promise<ServersResponse> => {
    const searchParams = new URLSearchParams();

    // Add cursor if provided
    if (params?.cursor) {
      searchParams.set("cursor", params.cursor);
    }

    // Validate and clamp limit (1-100)
    if (params?.limit !== undefined) {
      const limit = Number.isFinite(params.limit)
        ? Math.max(1, Math.min(100, Math.floor(params.limit)))
        : 25;
      searchParams.set("limit", limit.toString());
    }

    if (params?.include_inactive) {
      searchParams.set("include_inactive", "true");
    }

    // Always request pagination metadata to get structured response
    searchParams.set("include_pagination", "true");

    const query = searchParams.toString();
    return api.get(`/v1/mcp-servers${query ? `?${query}` : ""}`, undefined, params?.signal);
  },

  /**
   * Get a single MCP server by ID
   */
  get: (id: string): Promise<MCPServer> => {
    const validId = validateServerId(id);

    const cachedRequest = serverByIdRequestCache.get(validId);
    if (cachedRequest) {
      return cachedRequest;
    }

    const request = api.get<MCPServer>(`/v1/mcp-servers/${validId}`);
    serverByIdRequestCache.set(validId, request);

    request.catch(() => {
      serverByIdRequestCache.delete(validId);
    });

    return request;
  },

  /**
   * Drop the cached single-server request so the next `get` hits the network.
   *
   * Call this after a mutation (activate/deactivate/refresh) before re-reading
   * the server, otherwise `get` would return the pre-mutation snapshot.
   */
  invalidateGetCache: (id: string): void => {
    serverByIdRequestCache.delete(validateServerId(id));
  },

  /**
   * Delete an MCP server
   */
  delete: (id: string): Promise<void> => {
    const validId = validateServerId(id);
    return api.delete(`/v1/mcp-servers/${validId}`);
  },

  /**
   * Replace an MCP server's (gateway's) tags.
   *
   * Sends a partial `PUT /v1/mcp-servers/{id}` carrying only `tags`; the gateway
   * update service preserves every other field when it is omitted. Returns the
   * updated server so callers can patch their cache with the normalized tags.
   */
  updateTags: (id: string, tags: string[]): Promise<MCPServer> => {
    const validId = validateServerId(id);
    return api.put<MCPServer>(`/v1/mcp-servers/${validId}`, { tags });
  },

  /**
   * Test connection to an MCP server
   */
  testConnection: (id: string): Promise<{ success: boolean; message: string }> => {
    const validId = validateServerId(id);
    return api.post(`/v1/mcp-servers/${validId}/test`, {});
  },

  /**
   * Test ad-hoc connectivity to an MCP server / gateway URL.
   *
   * Unlike {@link testConnection} (which pings an already-registered server by
   * ID), this sends a caller-supplied request (URL, method, path, headers, body)
   * to the v1 REST endpoint and returns the upstream response. The React UI must
   * use this rather than the legacy /admin/gateways/test route.
   */
  testConnectivity: (
    request: GatewayTestRequest,
    signal?: AbortSignal,
  ): Promise<GatewayTestResponse> => {
    return api.post("/v1/mcp-servers/test", request, { signal });
  },

  /**
   * Test whether an MCP server URL speaks MCP via a protocol handshake.
   *
   * Tries the stateless server/discover method (MCP 2026-07-28+) first and
   * falls back to a stateful initialize round-trip for earlier specs.
   *
   * Calls POST /v1/mcp-servers/test-handshake. Returns a structured
   * GatewayHandshakeResponse describing the negotiation outcome.
   */
  testHandshake: (
    request: GatewayHandshakeRequest,
    signal?: AbortSignal,
  ): Promise<GatewayHandshakeResponse> => {
    return api.post("/v1/mcp-servers/test-handshake", request, { signal });
  },

  testOAuthConnection: (
    { gatewayId, baseUrl }: { gatewayId: string; baseUrl: string },
    signal?: AbortSignal,
  ): Promise<OAuthConnectionValidationResponse> => {
    return api.post(
      "/v1/mcp-servers/test-handshake",
      {
        baseUrl,
        gatewayId: validateServerId(gatewayId),
        validationMode: "post_authorization",
      } satisfies OAuthConnectionValidationRequest,
      { signal },
    );
  },

  /**
   * Toggle the enabled state of an MCP server (activate/deactivate)
   */
  toggleEnabled: (id: string, enabled: boolean): Promise<{ status: string; message: string }> => {
    const validId = validateServerId(id);
    return api.post(`/v1/mcp-servers/${validId}/state?activate=${enabled}`);
  },

  /**
   * Re-sync a server's tools, resources, and prompts from the upstream MCP server.
   *
   * Unversioned path to match every other call in this file — see Issue #6550.
   */
  refreshTools: (id: string): Promise<GatewayRefreshResponse> => {
    const validId = validateServerId(id);
    return api.post(
      `/gateways/${validId}/tools/refresh?include_resources=true&include_prompts=true`,
    );
  },

  /**
   * Fetch tools, resources, and prompts from the MCP server after OAuth authorization
   */
  // prettier-ignore
  fetchToolsAfterOAuth: ( // pragma: allowlist secret
    id: string,
    signal?: AbortSignal,
  ): Promise<{ success: boolean; message: string }> => {
    const validId = validateServerId(id);
    return api.post(`/oauth/fetch-tools/${validId}`, undefined, { signal });
  },

  /**
   * Open blank OAuth popup during an active user gesture.
   *
   * Catalog setup must register credentials before it knows the gateway ID. It
   * opens this blank window first, then passes it to triggerOAuthAuthorization
   * once registration returns. Keeping window.open synchronous prevents popup
   * blockers from rejecting first-time setup.
   */
  openOAuthAuthorizationPopup,

  /**
   * Trigger OAuth authorization flow for a gateway via a popup window.
   *
   * Opens /oauth/authorize/{id}?popup=true&nonce=... in a centered popup. The
   * backend encodes a "popup." prefix in the OAuth state so the callback page
   * responds with window.opener.postMessage instead of rendering a full HTML
   * page.
   *
   * The popup itself is a raw window.open() navigation, so it can't carry a
   * CSRF header the way this client's other POSTs do — the nonce is the
   * substitute (see server/src/lib/oauth-authorize-nonce.ts). Minting it is
   * an async POST, so the popup window is opened blank *first*, synchronously
   * within this click handler, and only navigated once the nonce comes back;
   * doing the fetch before window.open() would lose the "opened from a user
   * gesture" status popup blockers require.
   *
   * Resolves on success; rejects on failure, cancellation, or the overall deadline.
   * Aborting the optional signal cancels the attempt and closes its popup.
   */
  triggerOAuthAuthorization: (
    id: string,
    existingAuthWindow?: Window,
    signal?: AbortSignal,
  ): Promise<OAuthCallbackResult> => {
    const validId = validateServerId(id);
    if (signal?.aborted) return Promise.reject(new OAuthCancelledError());
    activeOAuthAttempts.get(validId)?.();
    const timedOutPopup = timedOutOAuthPopups.get(validId);
    timedOutOAuthPopups.delete(validId);
    try {
      timedOutPopup?.close();
    } catch {
      // COOP isolation may prevent access to the retained popup.
    }

    return new Promise((resolve, reject) => {
      const authWindow = existingAuthWindow ?? openOAuthAuthorizationPopup();
      if (authWindow.closed) {
        reject(new Error("OAuth authorization window was closed"));
        return;
      }

      let settled = false;
      // The consumed authorize nonce identifies this popup across opener isolation.
      let attemptId: string | undefined;
      let channel: BroadcastChannel | undefined;
      let closePollTimeout: ReturnType<typeof setTimeout> | undefined;
      const requests = new AbortController();

      const cleanup = () => {
        window.removeEventListener("message", messageHandler);
        signal?.removeEventListener("abort", cancel);
        channel?.close();
        clearInterval(pollInterval);
        clearTimeout(closePollTimeout);
        clearTimeout(authorizationTimeout);
        requests.abort();
        if (activeOAuthAttempts.get(validId) === cancel) activeOAuthAttempts.delete(validId);
      };

      const settle = (result: OAuthCallbackResult | Error, closePopup = false) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (result instanceof OAuthTimeoutError) timedOutOAuthPopups.set(validId, authWindow);
        if (closePopup) {
          try {
            authWindow.close();
          } catch {
            // Opener isolation may prevent access to the old popup.
          }
        }
        if (result instanceof Error) reject(result);
        else resolve(result);
      };
      const cancel = () => settle(new OAuthCancelledError(), true);

      const messageHandler = (event: MessageEvent) => {
        // Match this attempt's popup, including when dev and API origins differ.
        if (event.source !== authWindow) return;
        const data = event.data as OAuthCallbackResult;
        if (!data || data.type !== "oauth_callback") return;
        settle(
          data.status === "success"
            ? data
            : new OAuthAuthorizationError(data.error, data.errorDescription, data),
        );
      };

      window.addEventListener("message", messageHandler);

      // Failures reported by a popup whose opener was severed (see above).
      try {
        channel = new BroadcastChannel(OAUTH_CALLBACK_CHANNEL);
        channel.onmessage = (event: MessageEvent) => {
          const data = event.data as OAuthCallbackResult;
          if (
            !data ||
            data.type !== "oauth_callback" ||
            data.status !== "error" ||
            !attemptId ||
            data.attemptId !== attemptId
          )
            return;
          settle(new OAuthAuthorizationError(data.error, data.errorDescription, data));
        };
      } catch {
        // No BroadcastChannel: severed-popup failures fall back to "cancelled".
      }

      // Read before navigation so the baseline can't already include this attempt.
      let baseline: OAuthUserTokenStatus | null = null;
      let closeDeadline = 0;
      const settleAfterClose = async () => {
        const before = baseline;
        const current = before ? await readOAuthTokenStatus(validId, requests.signal) : null;
        if (settled) return;
        if (before && authorizedSince(before, current)) {
          settle({ type: "oauth_callback", status: "success", gatewayId: validId });
        } else if (!before || Date.now() >= closeDeadline) {
          settle(new OAuthCancelledError());
        } else {
          closePollTimeout = setTimeout(() => void settleAfterClose(), OAUTH_CLOSED_POLL_MS);
        }
      };

      let closing = false;
      const pollInterval = setInterval(() => {
        if (authWindow.closed && !settled && !closing) {
          closing = true;
          closeDeadline = Date.now() + OAUTH_CLOSED_GRACE_MS;
          void settleAfterClose();
        }
      }, 1000);
      // Release the UI without interrupting an SSO/MFA flow still active in the popup.
      const authorizationTimeout = setTimeout(
        () => settle(new OAuthTimeoutError()),
        OAUTH_AUTHORIZATION_TIMEOUT_MS,
      );
      activeOAuthAttempts.set(validId, cancel);
      signal?.addEventListener("abort", cancel, { once: true });

      const nonceRequest = api
        // Send {} so Fastify doesn't reject an empty application/json POST.
        .post<{ nonce: string }>("/oauth/authorize-nonce", {}, { signal: requests.signal });
      const baselineRead = readOAuthTokenStatus(validId, requests.signal);

      nonceRequest
        .then(async ({ nonce }) => {
          attemptId = nonce;
          baseline = await baselineRead;
          if (settled || authWindow.closed) return;
          authWindow.location.href = `/oauth/authorize/${validId}?popup=true&nonce=${encodeURIComponent(nonce)}`;
        })
        .catch((err: unknown) => {
          settle(
            err instanceof Error ? err : new Error("Failed to start OAuth authorization"),
            true,
          );
        });
    });
  },
};

export interface OAuthCallbackResult {
  type: "oauth_callback";
  status: "success" | "error";
  attemptId?: string;
  gatewayId?: string;
  gatewayName?: string;
  error?: string;
  errorDescription?: string;
  errorCode?: string;
  failedStage?: string;
  reauthorizationRequired?: boolean;
}
