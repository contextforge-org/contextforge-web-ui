import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resourcesApi } from "./resources";
import { setCsrfToken } from "./client";

describe("resourcesApi", () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    vi.clearAllMocks();
    setCsrfToken("test-csrf-token");
  });

  afterEach(() => {
    setCsrfToken(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("updateTags", () => {
    it("PUTs /resources/:id with a tags-only body and returns the updated resource", async () => {
      const updated = { id: "42", tags: ["alerts"] };
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify(updated), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const result = await resourcesApi.updateTags("42", ["alerts"]);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/resources/42"),
        expect.objectContaining({
          method: "PUT",
          body: JSON.stringify({ tags: ["alerts"] }),
        }),
      );
      expect(result).toEqual(updated);
    });

    it("throws synchronously for an invalid ID", () => {
      expect(() => resourcesApi.updateTags("../etc/passwd", ["x"])).toThrow(
        "Invalid resource ID format",
      );
    });

    it("throws ApiError on a non-2xx response", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await expect(resourcesApi.updateTags("42", ["x"])).rejects.toThrow("HTTP 403");
    });
  });

  const okJson = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  describe("readThroughServer", () => {
    it("uses distinct request IDs for reads started in the same millisecond", async () => {
      const now = vi.spyOn(Date, "now").mockReturnValue(1234567890);
      try {
        const response = { result: { contents: [{ uri: "res://a", text: "hello" }] } };
        mockFetch.mockResolvedValueOnce(okJson(response)).mockResolvedValueOnce(okJson(response));

        await Promise.all([
          resourcesApi.readThroughServer("server-1", "res://a"),
          resourcesApi.readThroughServer("server-2", "res://a"),
        ]);

        const ids = mockFetch.mock.calls.map(([, options]) => JSON.parse(options.body).id);
        expect(new Set(ids).size).toBe(2);
      } finally {
        now.mockRestore();
      }
    });

    it("posts the server-scoped RPC envelope and preserves every content entry", async () => {
      const contents = [
        { uri: "res://a", text: "hello", mimeType: "text/plain" },
        { uri: "res://b", blob: "Zm9v", mimeType: "image/png" },
      ];
      mockFetch.mockResolvedValueOnce(okJson({ jsonrpc: "2.0", id: 1, result: { contents } }));
      const controller = new AbortController();
      const result = await resourcesApi.readThroughServer("server-1", "res://a", {
        signal: controller.signal,
      });
      expect(result).toEqual({ content: contents[0], contents, status: 200 });
      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toContain("/api/rpc");
      expect(options.method).toBe("POST");
      expect(options.signal).toBe(controller.signal);
      expect(JSON.parse(options.body)).toEqual({
        jsonrpc: "2.0",
        id: expect.any(String),
        method: "resources/read",
        params: { uri: "res://a", server_id: "server-1" },
      });
    });

    it("rejects an ambiguous URI from an HTTP 200 response without an unscoped retry", async () => {
      mockFetch.mockResolvedValueOnce(
        okJson({ error: { code: -32000, message: "Multiple resources matched URI" } }),
      );
      await expect(resourcesApi.readThroughServer("server-1", "res://a")).rejects.toThrow(
        "Multiple resources matched URI",
      );
      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it.each([
      {},
      { result: {} },
      { result: { contents: [] } },
      { result: { contents: [null] } },
      { result: { contents: [{}] } },
      { result: { contents: [{ text: "hello", mimeType: 123 }] } },
      { result: { contents: [{ text: "hello", mime_type: {} }] } },
      { result: { contents: [{ blob: "Zm9v", size: "large" }] } },
      { result: { contents: [{ text: "hello", size: -1 }] } },
    ])("rejects malformed responses: %j", async (body) => {
      mockFetch.mockResolvedValueOnce(okJson(body));
      await expect(resourcesApi.readThroughServer("server-1", "res://a")).rejects.toThrow(
        "Malformed resource read response",
      );
      expect(mockFetch).toHaveBeenCalledOnce();
    });

    it("rejects empty scope and URI before sending any request", () => {
      expect(() => resourcesApi.readThroughServer(" ", "res://a")).toThrow("server ID is required");
      expect(() => resourcesApi.readThroughServer("server-1", " ")).toThrow("Invalid resource URI");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("propagates permission failures without an unscoped retry", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Forbidden" }), { status: 403 }),
      );
      await expect(resourcesApi.readThroughServer("server-1", "res://a")).rejects.toThrow(
        "HTTP 403",
      );
      expect(mockFetch).toHaveBeenCalledOnce();
    });
  });

  describe("create", () => {
    it("POSTs the resource to /resources", async () => {
      mockFetch.mockResolvedValueOnce(okJson({ id: "new-resource" }));

      await resourcesApi.create({
        uri: "resource://example",
        name: "Example",
        content: "hello",
      } as Parameters<typeof resourcesApi.create>[0]);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/resources"),
        expect.objectContaining({ method: "POST" }),
      );
    });
  });

  describe("update", () => {
    it("PUTs the resource to /resources/:id", async () => {
      mockFetch.mockResolvedValueOnce(okJson({ id: "res-1" }));

      await resourcesApi.update("res-1", { name: "Renamed" } as Parameters<
        typeof resourcesApi.update
      >[1]);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/resources/res-1"),
        expect.objectContaining({ method: "PUT" }),
      );
    });

    it("throws synchronously for an invalid ID", () => {
      expect(() => resourcesApi.update("../etc/passwd", {})).toThrow("Invalid resource ID format");
    });
  });

  describe("delete", () => {
    it("DELETEs /resources/:id", async () => {
      mockFetch.mockResolvedValueOnce(okJson({}));

      await resourcesApi.delete("res-1");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/resources/res-1"),
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    it("throws synchronously for an invalid ID", () => {
      expect(() => resourcesApi.delete("bad/id")).toThrow("Invalid resource ID format");
    });
  });

  describe("setState", () => {
    it("POSTs /resources/:id/state?activate=true and returns the canonical resource", async () => {
      const body = {
        status: "success",
        message: "Resource res-1 activated",
        resource: { id: "res-1", enabled: true },
      };
      mockFetch.mockResolvedValueOnce(okJson(body));

      const result = await resourcesApi.setState("res-1", true);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/resources/res-1/state?activate=true"),
        expect.objectContaining({ method: "POST" }),
      );
      expect(result).toEqual(body);
    });

    it("POSTs /resources/:id/state?activate=false", async () => {
      mockFetch.mockResolvedValueOnce(
        okJson({
          status: "success",
          message: "deactivated",
          resource: { id: "res-1", enabled: false },
        }),
      );

      await resourcesApi.setState("res-1", false);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/resources/res-1/state?activate=false"),
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("throws synchronously for an invalid ID", () => {
      expect(() => resourcesApi.setState("../etc/passwd", true)).toThrow(
        "Invalid resource ID format",
      );
    });

    it("throws ApiError on a non-2xx response", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await expect(resourcesApi.setState("res-1", true)).rejects.toThrow("HTTP 404");
    });
  });

  describe("test", () => {
    it("GETs /v1/resources/test/:uri (slashes preserved) and returns content + status", async () => {
      mockFetch.mockResolvedValueOnce(
        okJson({ content: { mimeType: "text/plain", text: "hello" } }),
      );

      const result = await resourcesApi.test("file:///tmp/a.txt");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/v1/resources/test/file:///tmp/a.txt"),
        expect.objectContaining({ method: "GET" }),
      );
      expect(result).toEqual({ content: { mimeType: "text/plain", text: "hello" }, status: 200 });
    });

    it("percent-encodes ? and # so the uri survives as a full path segment", async () => {
      mockFetch.mockResolvedValueOnce(
        okJson({ content: { mimeType: "text/plain", text: "hello" } }),
      );

      await resourcesApi.test("file:///a?b#c");

      const requestedUrl = String(mockFetch.mock.calls[0][0]);
      expect(requestedUrl).toContain("/v1/resources/test/file:///a%3Fb%23c");
      // Unescaped, `?`/`#` would truncate the path here instead of reaching the backend.
      expect(requestedUrl).not.toContain("/v1/resources/test/file:///a?b#c");
    });

    it("throws synchronously for an empty URI", () => {
      expect(() => resourcesApi.test("")).toThrow("Invalid resource URI");
    });

    it("throws ApiError on a non-2xx response", async () => {
      mockFetch.mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        }),
      );

      await expect(resourcesApi.test("resource://missing")).rejects.toThrow("HTTP 404");
    });
  });

  describe("validateResourceId (via delete)", () => {
    it("rejects an empty id", () => {
      expect(() => resourcesApi.delete("")).toThrow(/^Invalid resource ID$/);
    });

    it("rejects an id longer than 255 characters", () => {
      expect(() => resourcesApi.delete("a".repeat(256))).toThrow("Resource ID too long");
    });
  });
});
