// Location: ./client/server/test/oauth-callback.test.ts
// Copyright contributors to the MCP-CONTEXT-FORGE project
// SPDX-License-Identifier: Apache-2.0
//
// CONTEXTFORGE_URL must be set before src/config.ts (and anything importing it)
// is first evaluated, so the fake upstream server is spun up and
// process.env.CONTEXTFORGE_URL set in beforeAll, with every module under test
// dynamic-imported afterwards rather than statically at the top of the file.

import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

let upstream: Server;
let upstreamOrigin: string;
let lastRequest: { path: string; headers: IncomingMessage["headers"] } | undefined;

beforeAll(async () => {
  upstream = createServer((req: IncomingMessage, res) => {
    lastRequest = { path: req.url ?? "", headers: req.headers };

    if (req.url?.startsWith("/oauth/authorize/")) {
      const gatewayId = new URL(req.url, "http://upstream").pathname.split("/").at(-1);
      res.writeHead(302, {
        location: `https://idp.example.com/authorize?state=popup.${gatewayId}`,
      });
      res.end();
      return;
    }

    if (req.url?.startsWith("/oauth/callback?network-error")) {
      // No response at all -- destroying the socket is what makes fetch()
      // reject inside forwardOAuthGet's catch, the actual trigger for its
      // 502, as opposed to a well-formed non-2xx upstream response.
      req.socket.destroy();
      return;
    }

    if (req.url?.startsWith("/oauth/callback?truncated-body")) {
      // Headers commit (fetch() resolves, status/Location/Content-Type are
      // already readable), then the connection dies before the declared
      // Content-Length is satisfied -- unlike network-error above, this
      // fails inside upstreamResponse.text(), not the fetch() call itself.
      res.writeHead(200, { "content-type": "text/html", "content-length": "1000" });
      res.write("<html>");
      res.socket?.destroy();
      return;
    }

    if (req.url?.startsWith("/oauth/callback?structured-error")) {
      res.writeHead(400, { "content-type": "text/html" });
      res.end(
        '<script>window.opener.postMessage({"type":"oauth_callback","status":"error","error":"oauth_error","errorCode":"token_url_unreachable","failedStage":"token_exchange","reauthorizationRequired":false},"*");window.close();</script>',
      );
      return;
    }

    // Mirrors mcpgateway's oauth_callback popup branch: an HTML page whose
    // inline script posts the result to window.opener and closes itself.
    res.writeHead(200, {
      "content-type": "text/html",
      // mcpgateway sets its own jwt_token cookie on the non-popup branch;
      // must never reach the browser through this proxy.
      "set-cookie": "jwt_token=upstream-secret; HttpOnly", // pragma: allowlist secret
    });
    res.end(
      "<!DOCTYPE html><html><body><script>window.opener&&window.opener.postMessage({status:'success'},'*');window.close();</script></body></html>",
    );
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
  const { port } = upstream.address() as AddressInfo;
  upstreamOrigin = `http://127.0.0.1:${port}`;
  process.env.CONTEXTFORGE_URL = upstreamOrigin;
});

afterAll(() => new Promise<void>((resolve) => upstream.close(() => resolve())));

async function buildApp() {
  const { buildTestApp } = await import("./helpers/build-app.js");
  return buildTestApp({ withProxy: true });
}

async function authorizePopup(app: Awaited<ReturnType<typeof buildApp>>, gatewayId: string) {
  const { createSession } = await import("../src/lib/session-store.js");
  const { mintOAuthAuthorizeNonce } = await import("../src/lib/oauth-authorize-nonce.js");
  const sessionId = await createSession(app.redis as never, {
    bearerToken: "test-bearer-token", // pragma: allowlist secret
    user: { email: "user@example.com", isAdmin: false },
  });
  const nonce = await mintOAuthAuthorizeNonce(app.redis as never, sessionId);
  const response = await app.fastify.inject({
    method: "GET",
    url: `/oauth/authorize/${gatewayId}?popup=true&nonce=${nonce}`,
    headers: { cookie: `bff_sid=${sessionId}` },
  });
  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe(
    `https://idp.example.com/authorize?state=popup.${gatewayId}`,
  );
  expect(lastRequest?.path).toBe(`/oauth/authorize/${gatewayId}?popup=true`);
  return nonce;
}

describe("GET /oauth/callback", () => {
  it("forwards structured backend callback error fields", async () => {
    const app = await buildApp();
    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?structured-error=1&state=popup.xyz",
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('"errorCode":"token_url_unreachable"');
    expect(response.body).toContain('"failedStage":"token_exchange"');
    expect(response.body).toContain('"reauthorizationRequired":false');
  });

  it("proxies with no session cookie required", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?code=abc123&state=popup.xyz",
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("window.opener");
    expect(lastRequest?.path).toBe("/oauth/callback?code=abc123&state=popup.xyz");
  });

  it("does not relay caller headers on the unauthenticated callback hop", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?code=abc123&state=popup.xyz",
      headers: {
        "cf-access-authenticated-user-email": "attacker@example.com",
        "x-browser-hop": "keep-alive",
      },
    });

    expect(response.statusCode).toBe(200);
    // The callback hop is authenticated by its HMAC state, not a session, so
    // header forwarding is opt-in and stays off here.
    expect(lastRequest?.headers["cf-access-authenticated-user-email"]).toBeUndefined();
    expect(lastRequest?.headers["x-browser-hop"]).toBeUndefined();
  });

  it("closes an orphaned popup (no opener) after a successful callback", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?code=abc123&state=popup.xyz",
    });

    // Upstream's own script is kept; ours is appended inside <body>.
    expect(response.body).toContain("window.opener&&window.opener.postMessage");
    expect(response.body).toMatch(
      /if\(!window\.opener\)\{setTimeout\(function\(\)\{window\.close\(\)\}.*<\/script><\/body>/,
    );
  });

  it("broadcasts the failure and closes an orphaned popup on error pages", async () => {
    const app = await buildApp();
    const nonce = await authorizePopup(app, "xyz");

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?structured-error=1&state=popup.xyz",
    });

    expect(response.statusCode).toBe(400);
    // Not the success-path close script: the error is broadcast first.
    expect(response.body).toContain('new BroadcastChannel("contextforge_oauth_callback")');
    expect(response.body).toContain('status:"error"');
    expect(response.body).toContain(`attemptId:${JSON.stringify(nonce)}`);
    expect(response.body).toMatch(/if\(!window\.opener\)\{try\{/);
  });

  it("keeps popup associations independent and consumes each callback association once", async () => {
    const app = await buildApp();
    const first = await authorizePopup(app, "first");
    const second = await authorizePopup(app, "second");
    const callback = (state: string) =>
      app.fastify.inject({
        method: "GET",
        url: `/oauth/callback?structured-error=1&state=popup.${state}`,
      });
    const firstError = await callback("first");
    expect(firstError.body).toContain(`attemptId:${JSON.stringify(first)}`);
    expect(firstError.body).not.toContain(second);
    const repeated = await callback("first");
    expect(repeated.body).not.toContain("new BroadcastChannel");
    const secondError = await callback("second");
    expect(secondError.body).toContain(`attemptId:${JSON.stringify(second)}`);
    expect(secondError.body).not.toContain(first);
    const unassociated = await callback("unknown");
    expect(unassociated.body).not.toContain("new BroadcastChannel");
    expect(unassociated.body).toContain("window.close()");
  });

  it("releases a successful popup's association without broadcasting", async () => {
    const app = await buildApp();
    await authorizePopup(app, "success");
    const success = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?code=abc&state=popup.success",
    });
    expect(success.body).not.toContain("new BroadcastChannel");
    const lateError = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?structured-error=1&state=popup.success",
    });
    expect(lateError.body).not.toContain("new BroadcastChannel");
  });

  it("preserves callback and redirect behavior when correlation storage fails", async () => {
    const app = await buildApp();
    const { rememberOAuthPopupAttempt } = await import("../src/lib/oauth-upstream-forward.js");
    const setex = vi.spyOn(app.redis, "setex").mockRejectedValue(new Error("unavailable"));
    const payload = "redirect";
    await expect(
      rememberOAuthPopupAttempt(
        {
          url: "/oauth/authorize/xyz?nonce=consumed",
          server: { redis: app.redis },
          log: { warn: vi.fn() },
        } as never,
        {
          statusCode: 302,
          getHeader: () => "https://idp.example/authorize?state=popup.xyz",
        } as never,
        payload,
      ),
    ).resolves.toBe(payload);
    expect(setex).toHaveBeenCalled();
    setex.mockRestore();
    vi.spyOn(app.redis, "getdel").mockRejectedValue(new Error("unavailable"));
    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?code=abc&state=popup.xyz",
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("window.opener&&window.opener.postMessage");
    expect(response.body).not.toContain("new BroadcastChannel");
  });

  it("strips upstream Set-Cookie so mcpgateway's own cookie never reaches the browser", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?code=abc123&state=popup.xyz",
    });

    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it("posts an oauth_callback error instead of raw JSON when the upstream connection fails", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?network-error=1&state=popup.xyz",
    });

    expect(response.statusCode).toBe(502);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain('"error":"upstream_unavailable"');
    expect(response.body).toContain("window.close()");
  });

  it("posts an oauth_callback error instead of a raw 500 when the body read fails after headers arrive", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?truncated-body=1&state=popup.xyz",
    });

    expect(response.statusCode).toBe(502);
    expect(response.headers["content-type"]).toContain("text/html");
    expect(response.body).toContain('"error":"upstream_unavailable"');
    expect(response.body).toContain("window.close()");
  });

  it("forwards an OAuth provider error callback", async () => {
    const app = await buildApp();

    const response = await app.fastify.inject({
      method: "GET",
      url: "/oauth/callback?error=access_denied&error_description=User+cancelled&state=popup.xyz",
    });

    expect(response.statusCode).toBe(200);
    expect(lastRequest?.path).toBe(
      "/oauth/callback?error=access_denied&error_description=User+cancelled&state=popup.xyz",
    );
  });
});
