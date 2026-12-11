// Location: ./client/server/src/lib/oauth-binding.ts
// Copyright contributors to the MCP-CONTEXT-FORGE project
// SPDX-License-Identifier: Apache-2.0
//
// mcpgateway binds each authorization-code transaction to the initiating
// browser with an `oauth_bind_<sha256(state)>` cookie set on
// /oauth/authorize and required on /oauth/callback (mcp-context-forge#7526,
// #7833). The browser never talks to mcpgateway directly here, and its
// cookies never reach the browser, so the BFF keeps the secret in Redis
// under the initiating BFF session and replays it upstream on callback. The
// BFF session cookie (SameSite=Lax, rides the provider's top-level redirect)
// is what binds the callback to the browser.

import { createHash } from "node:crypto";

import type { FastifyBaseLogger } from "fastify";

import { config } from "../config.js";
import type { RedisLike } from "./session-store.js";

// mcpgateway's STATE_TTL_SECONDS: the fallback and the cap, so upstream can't park values for long.
const MAX_TTL_SECONDS = 300;

// Must match mcpgateway's oauth_router._binding_cookie_name.
function bindingCookieName(state: string): string {
  return `oauth_bind_${createHash("sha256").update(state).digest("hex")}`;
}

function bindingRedisKey(sessionId: string, cookieName: string): string {
  return `${config.redisKeyPrefix}:oauth-binding:${sessionId}:${cookieName}`;
}

function popupAttemptKey(state: string): string {
  return `${config.redisKeyPrefix}:oauth-popup-attempt:${createHash("sha256").update(state).digest("hex")}`;
}

export async function storeOAuthBinding(
  redis: RedisLike,
  sessionId: string,
  location: string | null,
  setCookies: string[],
  log: FastifyBaseLogger,
  attemptId?: string,
): Promise<void> {
  const state = location && URL.canParse(location) && new URL(location).searchParams.get("state");
  if (!state) return;
  const name = bindingCookieName(state);
  const cookie = setCookies.find((c) => c.startsWith(`${name}=`));
  let ttl = MAX_TTL_SECONDS;
  if (cookie) {
    const [pair = "", ...attributes] = cookie.split(";");
    const value = pair.slice(name.length + 1);
    if (value) {
      const maxAge = attributes.map((a) => a.trim()).find((a) => /^max-age=/i.test(a));
      const requestedTtl = maxAge ? Number(maxAge.slice("max-age=".length)) : MAX_TTL_SECONDS;
      const valid = Number.isSafeInteger(requestedTtl) && requestedTtl > 0;
      if (!valid)
        log.debug(
          { maxAge },
          "OAuth binding cookie has an unusable Max-Age; using the default TTL",
        );
      ttl = valid ? Math.min(requestedTtl, MAX_TTL_SECONDS) : MAX_TTL_SECONDS;
      await redis.setex(bindingRedisKey(sessionId, name), ttl, value);
    }
  }
  // Popup correlation shares the guarded state parse and the transaction's TTL.
  // It also works with gateways that do not issue a binding cookie.
  if (attemptId) {
    try {
      await redis.setex(popupAttemptKey(state), ttl, attemptId);
    } catch {
      log.warn("Could not correlate OAuth popup; using token-status fallback");
    }
  }
}

// Single-use (GETDEL): mcpgateway consumes the state on callback either way.
export async function consumeOAuthBinding(
  redis: RedisLike,
  sessionId: string | undefined,
  state: string | null,
): Promise<string | undefined> {
  if (!sessionId || !state) return undefined;
  const name = bindingCookieName(state);
  const value = await redis.getdel(bindingRedisKey(sessionId, name));
  return value ? `${name}=${value}` : undefined;
}

export async function consumeOAuthPopupAttempt(
  redis: RedisLike,
  state: string,
): Promise<string | null> {
  return redis.getdel(popupAttemptKey(state));
}
