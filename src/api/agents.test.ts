import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { agentsApi } from "./agents";
import { setCsrfToken } from "./client";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("agentsApi", () => {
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

  describe("fetchCard", () => {
    it("POSTs the URL as baseUrl to /v1/a2a/fetch-card and returns the result", async () => {
      const result = { found: false, outcome: "no_card" };
      mockFetch.mockResolvedValueOnce(json(result));

      await expect(agentsApi.fetchCard("https://agent.example.com")).resolves.toEqual(result);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/a2a/fetch-card"),
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ baseUrl: "https://agent.example.com" }),
        }),
      );
    });
  });

  describe("get", () => {
    it("reads one agent from /v1/a2a/{id}", async () => {
      mockFetch.mockResolvedValueOnce(json({ id: "a1", name: "Alpha" }));

      await expect(agentsApi.get("a1")).resolves.toEqual({ id: "a1", name: "Alpha" });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/a2a/a1"),
        expect.objectContaining({ method: "GET" }),
      );
    });

    it("rejects an id that is not a plain identifier", () => {
      expect(() => agentsApi.get("../a1")).toThrow("Invalid agent ID format");
    });
  });

  describe("update", () => {
    it("PUTs the changed fields to /v1/a2a/{id} and returns the stored agent", async () => {
      const stored = { id: "a1", name: "Beta" };
      mockFetch.mockResolvedValueOnce(json(stored));

      await expect(agentsApi.update("a1", { name: "Beta" })).resolves.toEqual(stored);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/a2a/a1"),
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ name: "Beta" }) }),
      );
    });

    it("rejects an id that is not a plain identifier", () => {
      expect(() => agentsApi.update("../a1", { name: "Beta" })).toThrow("Invalid agent ID format");
    });
  });

  describe("create", () => {
    it("POSTs the embedded body (agent, visibility, team_id) to /v1/a2a", async () => {
      const body = {
        agent: { name: "Alpha", endpoint_url: "https://agent.example.com/rpc" },
        visibility: "team",
        team_id: "team-1",
      };
      mockFetch.mockResolvedValueOnce(json({ id: "a1", name: "Alpha" }, 201));

      await agentsApi.create(body);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/a2a$/),
        expect.objectContaining({ method: "POST", body: JSON.stringify(body) }),
      );
    });
  });

  describe("setState / delete", () => {
    it("POSTs /v1/a2a/:id/state with the activate flag", async () => {
      mockFetch.mockResolvedValueOnce(json({ id: "a1", enabled: false }));

      await agentsApi.setState("a1", false);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/a2a/a1/state?activate=false"),
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("DELETEs /v1/a2a/:id", async () => {
      mockFetch.mockResolvedValueOnce(json({ status: "success" }));

      await agentsApi.delete("a1");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/a2a\/a1$/),
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    it.each([
      ["", "Invalid agent ID"],
      ["../etc", "Invalid agent ID format"],
      ["a/b", "Invalid agent ID format"],
    ])("rejects the unsafe id %j before any request", (id, message) => {
      expect(() => agentsApi.delete(id)).toThrow(message);
      expect(() => agentsApi.setState(id, true)).toThrow(message);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe("updateTags", () => {
    it("PUTs only the tags to /v1/a2a/:id", async () => {
      mockFetch.mockResolvedValueOnce(json({ id: "a1", tags: ["x"] }));

      await expect(agentsApi.updateTags("a1", ["x"])).resolves.toEqual({ id: "a1", tags: ["x"] });

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/a2a\/a1$/),
        expect.objectContaining({ method: "PUT", body: JSON.stringify({ tags: ["x"] }) }),
      );
    });
  });

  describe("getTask / replyToTask", () => {
    it("reads one task and spells its state the way the screens do", async () => {
      mockFetch.mockResolvedValueOnce(
        json({ id: "t1", status: { state: "TASK_STATE_INPUT_REQUIRED" } }),
      );

      const task = await agentsApi.getTask("a1", "t1");

      expect(task.status.state).toBe("input-required");
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/a2a\/a1\/tasks\/t1$/),
        expect.objectContaining({ method: "GET" }),
      );
    });

    it("POSTs the answer as text to the task's messages route and returns the reply unread", async () => {
      const reply = { task: { id: "t 1", status: { state: "working" } } };
      mockFetch.mockResolvedValueOnce(json(reply));

      await expect(agentsApi.replyToTask("a1", "t 1", "Paris")).resolves.toEqual(reply);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/a2a\/a1\/tasks\/t%201\/messages$/),
        expect.objectContaining({ method: "POST", body: JSON.stringify({ text: "Paris" }) }),
      );
    });

    it("rejects an unsafe agent id before any request", () => {
      expect(() => agentsApi.replyToTask("../a1", "t1", "x")).toThrow("Invalid agent ID format");
      expect(() => agentsApi.getTask("../a1", "t1")).toThrow("Invalid agent ID format");
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe("deletePluginBinding", () => {
    it("DELETEs /v1/a2a-agents/plugin-bindings/:id", async () => {
      mockFetch.mockResolvedValueOnce(json({ id: "b1" }));

      await agentsApi.deletePluginBinding("b1");

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/v1\/a2a-agents\/plugin-bindings\/b1$/),
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    it("rejects an unsafe id before any request", () => {
      expect(() => agentsApi.deletePluginBinding("../x")).toThrow("Invalid agent ID format");
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
