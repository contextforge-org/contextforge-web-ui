import { waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  OAUTH_AUTHORIZATION_TIMEOUT_MS,
  OAuthAuthorizationError,
  OAuthCancelledError,
  OAuthTimeoutError,
  serversApi,
} from "./servers";
import { setCsrfToken } from "./client";
import type { GatewayTestRequest, GatewayHandshakeRequest } from "@/generated/types";

function nonceResponse(nonce = "test-nonce"): Response {
  return new Response(JSON.stringify({ nonce }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function mockAuthPopup(): Window & { location: { href: string }; close: () => void } {
  return { closed: false, location: { href: "" }, close: vi.fn() } as unknown as Window & {
    location: { href: string };
    close: () => void;
  };
}

describe("serversApi", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    // Mock fetch globally
    vi.stubGlobal("fetch", mockFetch);
    vi.clearAllMocks();
    setCsrfToken("test-csrf-token");
  });

  afterEach(() => {
    setCsrfToken(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("post-authorization connection validation", () => {
    it("sends only the saved gateway identity, URL and strict mode", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, latencyMs: 1, errorCode: "insufficient_scope" }),
          { status: 200 },
        ),
      );
      const controller = new AbortController();
      const result = await serversApi.testOAuthConnection(
        { gatewayId: "gw-1", baseUrl: "https://saved.example/mcp" },
        controller.signal,
      );
      expect(result?.errorCode).toBe("insufficient_scope");
      expect(mockFetch).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining("/v1/mcp-servers/test-handshake"),
        expect.objectContaining({
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            baseUrl: "https://saved.example/mcp",
            gatewayId: "gw-1",
            validationMode: "post_authorization",
          }),
        }),
      );
    });

    it("retains structured callback fields and remains compatible with legacy errors", async () => {
      const authWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(authWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());
      const promise = serversApi.triggerOAuthAuthorization("gw-1");
      const failure = expect(promise).rejects.toMatchObject({
        code: "oauth_error",
        errorCode: "token_url_unreachable",
        failedStage: "token_exchange",
        reauthorizationRequired: false,
      });
      window.dispatchEvent(
        new MessageEvent("message", {
          source: authWindow,
          data: {
            type: "oauth_callback",
            status: "error",
            error: "oauth_error",
            errorCode: "token_url_unreachable",
            failedStage: "token_exchange",
            reauthorizationRequired: false,
          },
        }),
      );
      await failure;
      expect(new OAuthAuthorizationError("access_denied").errorCode).toBe("access_denied");
      expect(
        new OAuthAuthorizationError("unknown", "text", {
          reauthorizationRequired: "yes" as unknown as boolean,
        }).reauthorizationRequired,
      ).toBe(false);
    });
  });

  describe("toggleEnabled", () => {
    it("should activate a server with CSRF token", async () => {
      const mockResponse = new Response(
        JSON.stringify({ status: "success", message: "Server activated" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
      mockFetch.mockResolvedValueOnce(mockResponse);

      const result = await serversApi.toggleEnabled("server-123", true);

      expect(result).toEqual({ status: "success", message: "Server activated" });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/server-123/state?activate=true"),
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "X-CSRF-Token": "test-csrf-token",
          }),
          credentials: "same-origin", // pragma: allowlist secret
        }),
      );
    });

    it("should deactivate a server with CSRF token", async () => {
      const mockResponse = new Response(
        JSON.stringify({ status: "success", message: "Server deactivated" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
      mockFetch.mockResolvedValueOnce(mockResponse);

      const result = await serversApi.toggleEnabled("server-123", false);

      expect(result).toEqual({ status: "success", message: "Server deactivated" });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/server-123/state?activate=false"),
        expect.anything(),
      );
    });

    it("should throw error when response is not ok", async () => {
      const mockResponse = new Response(JSON.stringify({ detail: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
      mockFetch.mockResolvedValueOnce(mockResponse);

      await expect(serversApi.toggleEnabled("server-123", true)).rejects.toThrow("HTTP 500");
    });

    it("should work without CSRF token", async () => {
      Object.defineProperty(document, "cookie", {
        writable: true,
        value: "",
      });

      const mockResponse = new Response(
        JSON.stringify({ status: "success", message: "Server activated" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
      mockFetch.mockResolvedValueOnce(mockResponse);

      await serversApi.toggleEnabled("server-123", true);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/server-123/state?activate=true"),
        expect.objectContaining({
          headers: expect.objectContaining({
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          }),
        }),
      );
    });
  });

  describe("fetchToolsAfterOAuth", () => {
    it("makes a POST to /oauth/fetch-tools/{id} with CSRF header and returns success response", async () => {
      const mockResponse = new Response(
        JSON.stringify({ success: true, message: "Successfully fetched and created 43 tools" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
      mockFetch.mockResolvedValueOnce(mockResponse);

      const result = await serversApi.fetchToolsAfterOAuth("server-abc");

      expect(result).toEqual({
        success: true,
        message: "Successfully fetched and created 43 tools",
      });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/oauth/fetch-tools/server-abc"),
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            "X-CSRF-Token": "test-csrf-token",
          }),
          credentials: "same-origin", // pragma: allowlist secret
        }),
      );
    });

    it("passes cancellation through to the discovery request", async () => {
      const controller = new AbortController();
      mockFetch.mockImplementation(
        (_url, options) =>
          new Promise((_resolve, reject) => {
            options.signal.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          }),
      );
      const request = serversApi.fetchToolsAfterOAuth("server-abc", controller.signal);
      const failure = expect(request).rejects.toMatchObject({ name: "AbortError" });
      controller.abort();
      await failure;
      expect(mockFetch.mock.calls[0][1].signal).toBe(controller.signal);
    });

    it("throws ApiError on non-2xx response", async () => {
      const mockResponse = new Response(
        JSON.stringify({ detail: "Gateway not found: server-xyz" }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      );
      mockFetch.mockResolvedValueOnce(mockResponse);

      await expect(serversApi.fetchToolsAfterOAuth("server-xyz")).rejects.toThrow("HTTP 404");
    });

    it("throws synchronously on invalid server ID", () => {
      expect(() => serversApi.fetchToolsAfterOAuth("../etc/passwd")).toThrow(
        "Invalid server ID format",
      );
    });
  });

  describe("triggerOAuthAuthorization", () => {
    describe("attempt lifetime", () => {
      beforeEach(() => {
        vi.useFakeTimers();
        mockFetch.mockImplementation((url: string) =>
          Promise.resolve(
            url.includes("authorize-nonce")
              ? nonceResponse()
              : new Response(
                  JSON.stringify({
                    "server-123": {
                      oauth_enabled: true,
                      user_token_status: { status: "missing", authorized: false },
                    },
                  }),
                  { status: 200 },
                ),
          ),
        );
      });

      afterEach(() => vi.useRealTimers());

      function callback(popup: Window) {
        window.dispatchEvent(
          new MessageEvent("message", {
            source: popup,
            data: { type: "oauth_callback", status: "success" },
          }),
        );
      }

      it("ignores late broadcast failures during a retry and another server's attempt", async () => {
        const channels: { onmessage: ((e: MessageEvent) => void) | null; closed: boolean }[] = [];
        vi.stubGlobal(
          "BroadcastChannel",
          class {
            onmessage: ((e: MessageEvent) => void) | null = null;
            closed = false;
            constructor() {
              channels.push(this);
            }
            close() {
              this.closed = true;
            }
          },
        );
        const old = serversApi.triggerOAuthAuthorization("server-123", mockAuthPopup());
        const timeout = expect(old).rejects.toBeInstanceOf(OAuthTimeoutError);
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS);
        await timeout;
        let nonce = 0;
        mockFetch.mockImplementation((url: string) =>
          Promise.resolve(
            url.includes("authorize-nonce") ? nonceResponse(`new-${++nonce}`) : new Response("{}"),
          ),
        );
        const retryPopup = mockAuthPopup();
        const otherPopup = mockAuthPopup();
        const settled = vi.fn();
        const retry = serversApi
          .triggerOAuthAuthorization("server-123", retryPopup)
          .then(settled, settled);
        const other = serversApi
          .triggerOAuthAuthorization("other-server", otherPopup)
          .then(settled, settled);
        await vi.advanceTimersByTimeAsync(0);
        const broadcast = (attemptId?: string) =>
          channels
            .filter((c) => !c.closed)
            .forEach((c) =>
              c.onmessage?.({
                data: {
                  type: "oauth_callback",
                  status: "error",
                  error: "access_denied",
                  attemptId,
                },
              } as MessageEvent),
            );
        broadcast("test-nonce"); // Timed-out popup.
        broadcast(); // Legacy / uncorrelated popup.
        await vi.advanceTimersByTimeAsync(0);
        expect(settled).not.toHaveBeenCalled();
        broadcast("new-1");
        await vi.advanceTimersByTimeAsync(0);
        expect(settled).toHaveBeenCalledOnce();
        expect(settled).toHaveBeenCalledWith(expect.any(OAuthAuthorizationError));
        callback(otherPopup);
        await Promise.all([retry, other]);
        expect(settled).toHaveBeenCalledTimes(2);
        expect(settled).toHaveBeenLastCalledWith(expect.objectContaining({ status: "success" }));
        expect(vi.getTimerCount()).toBe(0);
      });

      it("times out a silent open popup and releases all attempt resources", async () => {
        const popup = mockAuthPopup();
        const removeListener = vi.spyOn(window, "removeEventListener");
        const closeChannel = vi.fn();
        vi.stubGlobal(
          "BroadcastChannel",
          class {
            onmessage = null;
            close = closeChannel;
          },
        );
        const promise = serversApi.triggerOAuthAuthorization("server-123", popup);
        const result = expect(promise).rejects.toBeInstanceOf(OAuthTimeoutError);
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS - 1);
        expect(popup.close).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await result;
        expect(popup.close).not.toHaveBeenCalled();
        expect(closeChannel).toHaveBeenCalledOnce();
        expect(removeListener).toHaveBeenCalledWith("message", expect.any(Function));
        expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
      });

      it("closes only the timed-out popup for the gateway being retried", async () => {
        const first = mockAuthPopup();
        const unrelated = mockAuthPopup();
        const firstResult = serversApi.triggerOAuthAuthorization("retry-gateway", first);
        const unrelatedResult = serversApi.triggerOAuthAuthorization("other-gateway", unrelated);
        const firstTimeout = expect(firstResult).rejects.toBeInstanceOf(OAuthTimeoutError);
        const otherTimeout = expect(unrelatedResult).rejects.toBeInstanceOf(OAuthTimeoutError);
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS);
        await Promise.all([firstTimeout, otherTimeout]);
        expect(first.close).not.toHaveBeenCalled();
        expect(unrelated.close).not.toHaveBeenCalled();
        const popup = mockAuthPopup();
        vi.spyOn(window, "open").mockReturnValue(popup);
        const result = serversApi.triggerOAuthAuthorization("retry-gateway");
        const complete = vi.fn();
        void result.then(complete);
        expect(first.close).toHaveBeenCalledOnce();
        expect(window.open).toHaveBeenCalledOnce();
        expect(unrelated.close).not.toHaveBeenCalled();
        callback(first);
        await vi.advanceTimersByTimeAsync(0);
        expect(complete).not.toHaveBeenCalled();
        callback(popup);
        await expect(result).resolves.toMatchObject({ status: "success" });
        const otherRetry = mockAuthPopup();
        const otherResult = serversApi.triggerOAuthAuthorization("other-gateway", otherRetry);
        expect(unrelated.close).toHaveBeenCalledOnce();
        callback(otherRetry);
        await expect(otherResult).resolves.toMatchObject({ status: "success" });
        expect(vi.getTimerCount()).toBe(0);
      });

      it("continues retrying when isolation prevents closing the timed-out popup", async () => {
        const first = mockAuthPopup();
        first.close = vi.fn(() => {
          throw new DOMException("Isolated", "SecurityError");
        });
        const original = serversApi.triggerOAuthAuthorization("isolated-gateway", first);
        const timedOut = expect(original).rejects.toBeInstanceOf(OAuthTimeoutError);
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS);
        await timedOut;
        expect(first.close).not.toHaveBeenCalled();
        const cancelled = new AbortController();
        cancelled.abort();
        await expect(
          serversApi.triggerOAuthAuthorization("isolated-gateway", undefined, cancelled.signal),
        ).rejects.toBeInstanceOf(OAuthCancelledError);
        expect(first.close).not.toHaveBeenCalled();
        const popup = mockAuthPopup();
        const retry = serversApi.triggerOAuthAuthorization("isolated-gateway", popup);
        expect(first.close).toHaveBeenCalledOnce();
        callback(popup);
        await expect(retry).resolves.toMatchObject({ status: "success" });
        expect(vi.getTimerCount()).toBe(0);
      });

      it("times out a stalled nonce and ignores its late response during a retry", async () => {
        let respond!: (response: Response) => void;
        mockFetch.mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              respond = resolve;
            }),
        );
        const first = mockAuthPopup();
        const promise = serversApi.triggerOAuthAuthorization("server-123", first);
        const failure = expect(promise).rejects.toBeInstanceOf(OAuthTimeoutError);
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS);
        await failure;

        const second = mockAuthPopup();
        const retry = serversApi.triggerOAuthAuthorization("server-123", second);
        expect(first.close).toHaveBeenCalledOnce();
        const onSuccess = vi.fn();
        void retry.then(onSuccess);
        respond(nonceResponse("expired-nonce"));
        callback(first);
        await vi.advanceTimersByTimeAsync(0);
        expect(first.location.href).toBe("");
        expect(second.location.href).toContain("nonce=test-nonce");
        expect(onSuccess).not.toHaveBeenCalled();
        callback(second);
        await expect(retry).resolves.toMatchObject({ status: "success" });
        expect(vi.getTimerCount()).toBe(0);
      });

      it("rejects an already-aborted attempt without opening a popup", async () => {
        const open = vi.spyOn(window, "open");
        const controller = new AbortController();
        controller.abort();
        await expect(
          serversApi.triggerOAuthAuthorization("server-123", undefined, controller.signal),
        ).rejects.toBeInstanceOf(OAuthCancelledError);
        expect(open).not.toHaveBeenCalled();
        expect(mockFetch).not.toHaveBeenCalled();
      });

      it("aborts a pending nonce and cannot navigate the popup afterward", async () => {
        let respond!: (response: Response) => void;
        mockFetch.mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              respond = resolve;
            }),
        );
        const popup = mockAuthPopup();
        const controller = new AbortController();
        const promise = serversApi.triggerOAuthAuthorization(
          "server-123",
          popup,
          controller.signal,
        );
        const failure = expect(promise).rejects.toBeInstanceOf(OAuthCancelledError);
        controller.abort();
        await failure;
        respond(nonceResponse());
        await vi.advanceTimersByTimeAsync(0);
        expect(popup.location.href).toBe("");
        expect(popup.close).toHaveBeenCalledOnce();
        expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
      });

      it("cancels the closed-popup fallback and its scheduled status checks", async () => {
        const popup = mockAuthPopup();
        const controller = new AbortController();
        const promise = serversApi.triggerOAuthAuthorization(
          "server-123",
          popup,
          controller.signal,
        );
        const failure = expect(promise).rejects.toBeInstanceOf(OAuthCancelledError);
        await vi.advanceTimersByTimeAsync(0);
        (popup as { closed: boolean }).closed = true;
        await vi.advanceTimersByTimeAsync(1000);
        controller.abort();
        await failure;
        const requestCount = mockFetch.mock.calls.length;
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS);
        expect(mockFetch).toHaveBeenCalledTimes(requestCount);
        expect(vi.getTimerCount()).toBe(0);
      });

      it("clears the deadline after success", async () => {
        const popup = mockAuthPopup();
        const promise = serversApi.triggerOAuthAuthorization("server-123", popup);
        await vi.advanceTimersByTimeAsync(0);
        callback(popup);
        await expect(promise).resolves.toMatchObject({ status: "success" });
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS);
        expect(popup.close).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      });

      it("keeps different servers' deadlines and popup results independent", async () => {
        const first = mockAuthPopup();
        const firstPromise = serversApi.triggerOAuthAuthorization("server-123", first);
        const failure = expect(firstPromise).rejects.toBeInstanceOf(OAuthTimeoutError);
        await vi.advanceTimersByTimeAsync(60_000);
        const second = mockAuthPopup();
        const secondPromise = serversApi.triggerOAuthAuthorization("other-server", second);
        const onSuccess = vi.fn();
        void secondPromise.then(onSuccess);
        await vi.advanceTimersByTimeAsync(OAUTH_AUTHORIZATION_TIMEOUT_MS - 60_000);
        await failure;
        callback(first);
        await vi.advanceTimersByTimeAsync(0);
        expect(second.close).not.toHaveBeenCalled();
        expect(onSuccess).not.toHaveBeenCalled();
        callback(second);
        await expect(secondPromise).resolves.toMatchObject({ status: "success" });
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it("rejects before requesting a nonce when supplied popup is already closed", async () => {
      const mockAuthWindow = mockAuthPopup();
      (mockAuthWindow as { closed: boolean }).closed = true;

      await expect(
        serversApi.triggerOAuthAuthorization("server-123", mockAuthWindow),
      ).rejects.toThrow("OAuth authorization window was closed");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("rejects when popup is blocked (window.open returns null)", async () => {
      vi.spyOn(window, "open").mockReturnValue(null);

      await expect(serversApi.triggerOAuthAuthorization("server-123")).rejects.toThrow(
        "Failed to open OAuth authorization window",
      );
      // Blocked before ever needing a nonce.
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("opens a blank popup synchronously, then navigates it to the authorize URL once the nonce arrives", async () => {
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse("minted-nonce"));

      // Don't await — just trigger the call. window.open() must happen
      // synchronously within this call (a user-gesture requirement popup
      // blockers enforce), before the async nonce fetch below resolves.
      const promise = serversApi.triggerOAuthAuthorization("server-abc");

      expect(window.open).toHaveBeenCalledWith("", "_blank", expect.any(String));
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/oauth/authorize-nonce"),
        expect.objectContaining({ method: "POST" }),
      );

      await waitFor(() => {
        expect(mockAuthWindow.location.href).toContain(
          "/oauth/authorize/server-abc?popup=true&nonce=minted-nonce",
        );
      });
      window.dispatchEvent(
        new MessageEvent("message", {
          source: mockAuthWindow,
          data: { type: "oauth_callback", status: "success" },
        }),
      );
      await expect(promise).resolves.toMatchObject({ status: "success" });
    });

    it("closes the popup and rejects when minting the nonce fails", async () => {
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      await expect(promise).rejects.toThrow();
      expect(mockAuthWindow.close).toHaveBeenCalled();
      // Never navigated -- the popup must not sit on a blank page silently.
      expect(mockAuthWindow.location.href).toBe("");
    });

    it("resolves with success data when popup sends a success postMessage", async () => {
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      const successData = {
        type: "oauth_callback",
        status: "success",
        gatewayId: "server-123",
        gatewayName: "Test Server",
      };
      const event = new MessageEvent("message", { data: successData });
      Object.defineProperty(event, "source", { value: mockAuthWindow, writable: false });
      window.dispatchEvent(event);

      await expect(promise).resolves.toEqual(successData);
    });

    it("rejects with errorDescription when popup sends an error postMessage", async () => {
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      const event = new MessageEvent("message", {
        data: {
          type: "oauth_callback",
          status: "error",
          error: "access_denied",
          errorDescription: "User denied access",
        },
      });
      Object.defineProperty(event, "source", { value: mockAuthWindow, writable: false });
      window.dispatchEvent(event);

      await expect(promise).rejects.toMatchObject({
        name: "OAuthAuthorizationError",
        code: "access_denied",
        description: "User denied access",
      });
    });

    it("falls back to the error code when errorDescription is absent", async () => {
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      const event = new MessageEvent("message", {
        data: { type: "oauth_callback", status: "error", error: "server_error" },
      });
      Object.defineProperty(event, "source", { value: mockAuthWindow, writable: false });
      window.dispatchEvent(event);

      await expect(promise).rejects.toThrow("server_error");
    });

    it("falls back to generic message when neither errorDescription nor error is present", async () => {
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      const event = new MessageEvent("message", {
        data: { type: "oauth_callback", status: "error" },
      });
      Object.defineProperty(event, "source", { value: mockAuthWindow, writable: false });
      window.dispatchEvent(event);

      await expect(promise).rejects.toThrow("OAuth authorization failed");
    });

    it.each([
      {
        error: "access_denied",
        errorDescription: "x".repeat(2000),
        expected: `${"x".repeat(999)}…`,
      },
      {
        error: { unsafe: "object" },
        errorDescription: ["not text"],
        expected: "OAuth authorization failed",
      },
      { error: "access_denied", errorDescription: "  ", expected: "access_denied" },
    ])(
      "normalizes and bounds provider error fields: $expected",
      async ({ error, errorDescription, expected }) => {
        const popup = mockAuthPopup();
        vi.spyOn(window, "open").mockReturnValue(popup);
        mockFetch.mockResolvedValueOnce(nonceResponse());
        const promise = serversApi.triggerOAuthAuthorization("server-123");
        const event = new MessageEvent("message", {
          data: { type: "oauth_callback", status: "error", error, errorDescription },
        });
        Object.defineProperty(event, "source", { value: popup });
        window.dispatchEvent(event);
        await expect(promise).rejects.toMatchObject({
          name: "OAuthAuthorizationError",
          message: expected,
        });
      },
    );

    it("ignores postMessages from other sources", async () => {
      vi.useFakeTimers();
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      // Message from a different source — should be ignored
      const foreignEvent = new MessageEvent("message", {
        data: { type: "oauth_callback", status: "success", gatewayId: "server-123" },
      });
      // source stays null (the default), which !== mockAuthWindow
      window.dispatchEvent(foreignEvent);

      // Simulate popup closing to settle the promise
      (mockAuthWindow as { closed: boolean }).closed = true;
      vi.advanceTimersByTime(1000);

      await expect(promise).rejects.toThrow("OAuth authorization was cancelled");

      vi.useRealTimers();
    });

    it("ignores non-oauth_callback messages from the popup", async () => {
      vi.useFakeTimers();
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      // Correct source, but payloads that fail the null / type guard are ignored.
      const nullEvent = new MessageEvent("message", { data: null });
      Object.defineProperty(nullEvent, "source", { value: mockAuthWindow, writable: false });
      window.dispatchEvent(nullEvent);

      const wrongTypeEvent = new MessageEvent("message", { data: { type: "something_else" } });
      Object.defineProperty(wrongTypeEvent, "source", { value: mockAuthWindow, writable: false });
      window.dispatchEvent(wrongTypeEvent);

      // Neither settled the promise; closing the popup does.
      (mockAuthWindow as { closed: boolean }).closed = true;
      vi.advanceTimersByTime(1000);

      await expect(promise).rejects.toThrow("OAuth authorization was cancelled");

      vi.useRealTimers();
    });

    it("rejects with cancellation message when user closes the popup", async () => {
      vi.useFakeTimers();
      const mockAuthWindow = mockAuthPopup();
      vi.spyOn(window, "open").mockReturnValue(mockAuthWindow);
      mockFetch.mockResolvedValueOnce(nonceResponse());

      const promise = serversApi.triggerOAuthAuthorization("server-123");

      (mockAuthWindow as { closed: boolean }).closed = true;
      vi.advanceTimersByTime(1000);

      await expect(promise).rejects.toThrow("OAuth authorization was cancelled");

      vi.useRealTimers();
    });

    describe("popup severed by Cross-Origin-Opener-Policy", () => {
      type Stamp = { authorized: boolean; updated_at: string | null };

      // Serves the nonce, then whatever `current()` returns for each status read.
      function serve(current: () => Stamp) {
        mockFetch.mockImplementation(async (url: string) =>
          url.includes("/oauth/authorize-nonce")
            ? nonceResponse()
            : new Response(
                JSON.stringify({
                  "server-123": {
                    oauth_enabled: true,
                    user_token_status: { status: "valid", ...current() },
                  },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
              ),
        );
      }

      function start() {
        vi.useFakeTimers();
        const popup = mockAuthPopup();
        vi.spyOn(window, "open").mockReturnValue(popup);
        return { popup, promise: serversApi.triggerOAuthAuthorization("server-123") };
      }

      afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      });

      it("retains the token-check fallback without AbortSignal.any or AbortSignal.timeout", async () => {
        vi.stubGlobal("AbortSignal", {});
        let stamp: Stamp = { authorized: false, updated_at: null };
        serve(() => stamp);
        const { popup, promise } = start();
        await vi.advanceTimersByTimeAsync(0);
        (popup as { closed: boolean }).closed = true;
        await vi.advanceTimersByTimeAsync(1000);
        stamp = { authorized: true, updated_at: "2026-12-04T11:00:00" };
        await vi.advanceTimersByTimeAsync(4000);
        await expect(promise).resolves.toMatchObject({ status: "success" });
        expect(vi.getTimerCount()).toBe(0);
      });

      it("resolves when the popup reads as closed but the token was issued meanwhile", async () => {
        let stamp: Stamp = { authorized: false, updated_at: null };
        serve(() => stamp);
        const { popup, promise } = start();
        await vi.advanceTimersByTimeAsync(0); // nonce + baseline read

        (popup as { closed: boolean }).closed = true; // COOP: reads closed mid-flow
        await vi.advanceTimersByTimeAsync(1000);
        stamp = { authorized: true, updated_at: "2026-11-16T12:40:00" }; // user finishes at Stripe
        await vi.advanceTimersByTimeAsync(4000);

        await expect(promise).resolves.toMatchObject({
          type: "oauth_callback",
          status: "success",
          gatewayId: "server-123",
        });
      });

      it("resolves when an existing token was refreshed during the flow", async () => {
        let stamp: Stamp = { authorized: true, updated_at: "2026-11-01T00:00:00" };
        serve(() => stamp);
        const { popup, promise } = start();
        await vi.advanceTimersByTimeAsync(0);

        (popup as { closed: boolean }).closed = true;
        await vi.advanceTimersByTimeAsync(1000);
        stamp = { authorized: true, updated_at: "2026-11-16T12:40:00" };
        await vi.advanceTimersByTimeAsync(4000);

        await expect(promise).resolves.toMatchObject({ status: "success" });
      });

      it("rejects with the provider's error broadcast by the severed popup", async () => {
        const channels: { onmessage: ((e: MessageEvent) => void) | null }[] = [];
        vi.stubGlobal(
          "BroadcastChannel",
          class {
            onmessage: ((e: MessageEvent) => void) | null = null;
            constructor() {
              channels.push(this);
            }
            close() {}
          },
        );
        serve(() => ({ authorized: false, updated_at: null }));
        const { popup, promise } = start();
        const settled = expect(promise).rejects.toMatchObject({
          name: "OAuthAuthorizationError",
          message: "The user denied access",
          code: "access_denied",
        });
        await vi.advanceTimersByTimeAsync(0);

        (popup as { closed: boolean }).closed = true;
        await vi.advanceTimersByTimeAsync(1000);
        // A popup on the same origin posts the failure; deliver it synchronously.
        channels.forEach((c) =>
          c.onmessage?.({
            data: {
              type: "oauth_callback",
              status: "error",
              error: "access_denied",
              errorDescription: "The user denied access",
              attemptId: "test-nonce",
            },
          } as MessageEvent),
        );

        await settled;
      });

      it("still cancels after the grace period when the token never changes", async () => {
        serve(() => ({ authorized: true, updated_at: "2026-11-01T00:00:00" }));
        const { popup, promise } = start();
        const settled = expect(promise).rejects.toThrow("OAuth authorization was cancelled");
        await vi.advanceTimersByTimeAsync(0);

        (popup as { closed: boolean }).closed = true; // an old valid token must not count
        await vi.advanceTimersByTimeAsync(70_000);

        await settled;
      });

      it("cancels the pending attempt when a new one starts for the same gateway", async () => {
        serve(() => ({ authorized: true, updated_at: "2026-11-01T00:00:00" }));
        const first = start();
        const firstSettled = expect(first.promise).rejects.toThrow(
          "OAuth authorization was cancelled",
        );
        await vi.advanceTimersByTimeAsync(0);

        (first.popup as { closed: boolean }).closed = true; // user closed it and retries
        await vi.advanceTimersByTimeAsync(1000);
        const second = start();
        const secondSettled = expect(second.promise).rejects.toThrow(
          "OAuth authorization was cancelled",
        );

        await firstSettled; // no waiting out the grace period
        await vi.advanceTimersByTimeAsync(0);
        (second.popup as { closed: boolean }).closed = true;
        await vi.advanceTimersByTimeAsync(70_000);
        await secondSettled;
      });
    });
  });

  describe("updateTags", () => {
    it("PUTs /v1/mcp-servers/:id with a tags-only body and returns the updated server", async () => {
      const updated = { id: "server-123", tags: [{ id: "prod", label: "prod" }] };
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(updated), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const result = await serversApi.updateTags("server-123", ["prod"]);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/server-123"),
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ tags: ["prod"] }),
        }),
      );
      expect(result).toEqual(updated);
    });

    it("throws synchronously for an invalid server ID", () => {
      expect(() => serversApi.updateTags("../etc/passwd", ["prod"])).toThrow(
        "Invalid server ID format",
      );
    });
  });

  describe("validateServerId (via get)", () => {
    it("throws 'Invalid server ID' for an empty id", () => {
      expect(() => serversApi.get("")).toThrow(/^Invalid server ID$/);
    });

    it("throws 'Invalid server ID format' for an id with illegal characters", () => {
      expect(() => serversApi.get("bad/id")).toThrow("Invalid server ID format");
    });
  });

  describe("list", () => {
    const jsonResponse = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    it("requests /v1/mcp-servers with only include_pagination by default", async () => {
      const body = { servers: [], pagination: { nextCursor: null } };
      mockFetch.mockResolvedValueOnce(jsonResponse(body));

      const result = await serversApi.list();

      expect(result).toEqual(body);
      const url = mockFetch.mock.calls[0][0] as string;
      expect(url).toContain("/v1/mcp-servers?");
      expect(url).toContain("include_pagination=true");
      expect(url).not.toContain("cursor=");
      expect(url).not.toContain("limit=");
      expect(url).not.toContain("include_inactive=");
    });

    it("includes cursor, clamped limit, and include_inactive when provided", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ servers: [] }));

      await serversApi.list({ cursor: "next-page", limit: 500, include_inactive: true });

      const url = mockFetch.mock.calls[0][0] as string;
      expect(url).toContain("cursor=next-page");
      expect(url).toContain("limit=100"); // clamped to the max of 100
      expect(url).toContain("include_inactive=true");
    });

    it("clamps a limit below 1 up to 1", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ servers: [] }));

      await serversApi.list({ limit: 0 });

      expect(mockFetch.mock.calls[0][0]).toContain("limit=1");
    });

    it("falls back to a limit of 25 for a non-finite limit", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ servers: [] }));

      await serversApi.list({ limit: Number.POSITIVE_INFINITY });

      expect(mockFetch.mock.calls[0][0]).toContain("limit=25");
    });

    it("resolves when passed an AbortSignal", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ servers: [] }));
      const controller = new AbortController();

      await expect(serversApi.list({ signal: controller.signal })).resolves.toEqual({
        servers: [],
      });
    });
  });

  describe("get", () => {
    const jsonResponse = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    it("fetches /v1/mcp-servers/:id and returns the server", async () => {
      const server = { id: "get-basic", name: "Basic" };
      mockFetch.mockResolvedValueOnce(jsonResponse(server));

      const result = await serversApi.get("get-basic");

      expect(result).toEqual(server);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/get-basic"),
        expect.objectContaining({ method: "GET" }),
      );
    });

    it("returns the same in-flight promise for concurrent gets (request cache)", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ id: "get-cache" }));

      const first = serversApi.get("get-cache");
      const second = serversApi.get("get-cache");

      expect(first).toBe(second);
      await first;
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("evicts the cache on failure so a later call retries", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "boom" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await expect(serversApi.get("get-evict")).rejects.toThrow("HTTP 500");

      // The failed request was removed from the cache, so this refetches.
      mockFetch.mockResolvedValueOnce(jsonResponse({ id: "get-evict" }));
      const result = await serversApi.get("get-evict");

      expect(result).toEqual({ id: "get-evict" });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("invalidateGetCache drops the cached entry so the next get refetches", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ id: "get-invalidate", enabled: true }));
      const before = await serversApi.get("get-invalidate");
      expect(before).toEqual({ id: "get-invalidate", enabled: true });

      serversApi.invalidateGetCache("get-invalidate");

      mockFetch.mockResolvedValueOnce(jsonResponse({ id: "get-invalidate", enabled: false }));
      const after = await serversApi.get("get-invalidate");

      expect(after).toEqual({ id: "get-invalidate", enabled: false });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("testConnection", () => {
    it("POSTs /v1/mcp-servers/:id/test and returns the result", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, message: "Reachable" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const result = await serversApi.testConnection("server-123");

      expect(result).toEqual({ success: true, message: "Reachable" });
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/server-123/test"),
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("throws synchronously for an invalid server ID", () => {
      expect(() => serversApi.testConnection("../etc/passwd")).toThrow("Invalid server ID format");
    });
  });

  describe("refreshTools", () => {
    it("POSTs to /gateways/:id/tools/refresh with include_resources=true&include_prompts=true", async () => {
      const mockBody = {
        gatewayId: "srv-1",
        success: true,
        toolsAdded: 2,
        toolsUpdated: 0,
        toolsRemoved: 1,
        durationMs: 120,
        refreshedAt: "2025-09-09T00:00:00Z",
      };
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(mockBody), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const result = await serversApi.refreshTools("srv-1");

      expect(result).toEqual(mockBody);
      const url = mockFetch.mock.calls[0][0] as string;
      expect(url).toContain("/gateways/srv-1/tools/refresh");
      expect(url).toContain("include_resources=true");
      expect(url).toContain("include_prompts=true");
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("throws synchronously for an invalid server ID", () => {
      expect(() => serversApi.refreshTools("../etc/passwd")).toThrow("Invalid server ID format");
    });

    it("throws ApiError on 409 response", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Refresh already running" }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await expect(serversApi.refreshTools("srv-1")).rejects.toThrow("HTTP 409");
    });
  });

  describe("delete", () => {
    it("DELETEs /v1/mcp-servers/:id", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await serversApi.delete("server-123");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/server-123"),
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    it("throws synchronously for an invalid server ID", () => {
      expect(() => serversApi.delete("../etc/passwd")).toThrow("Invalid server ID format");
    });
  });

  describe("testConnectivity", () => {
    it("POSTs the request to /v1/mcp-servers/test and returns the response", async () => {
      const upstream = { statusCode: 200, body: "ok" };
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(upstream), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const request: GatewayTestRequest = {
        method: "GET",
        baseUrl: "https://example.com",
        path: "/health",
      };
      const result = await serversApi.testConnectivity(request);

      expect(result).toEqual(upstream);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/test"),
        expect.objectContaining({ method: "POST", body: JSON.stringify(request) }),
      );
    });
  });

  describe("testHandshake", () => {
    it("POSTs the request to /v1/mcp-servers/test-handshake, forwards the signal, and returns the response", async () => {
      const upstream = { success: true, latencyMs: 12, credentialSource: "none" };
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(upstream), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const request: GatewayHandshakeRequest = { baseUrl: "https://example.com" };
      const controller = new AbortController();
      const result = await serversApi.testHandshake(request, controller.signal);

      expect(result).toEqual(upstream);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/mcp-servers/test-handshake"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify(request),
          signal: controller.signal,
        }),
      );
    });
  });
});
