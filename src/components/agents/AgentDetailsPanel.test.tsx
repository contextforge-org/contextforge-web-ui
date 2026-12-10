import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const mockHasPermission = vi.fn((_perm: string) => true);
const mockRefreshFeatures = vi.fn();
let mockFeatures: { a2a: boolean } | null = { a2a: false };
let mockFeaturesLoading = false;

vi.mock("@/auth/AuthContext", () => ({
  useAuthContext: () => ({
    user: { email: "test@example.com", is_admin: true, is_active: true },
    isAuthenticated: true,
    isLoading: false,
    selectedTeamId: null,
    login: vi.fn(),
    logout: vi.fn(),
    setSelectedTeamId: vi.fn(),
    hasPermission: mockHasPermission,
    permissionsLoading: false,
    features: mockFeatures,
    featuresLoading: mockFeaturesLoading,
    refreshFeatures: mockRefreshFeatures,
  }),
}));

import { toast } from "sonner";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { renderWithProviders } from "@/test/test-utils";
import type { A2AAgentRead } from "@/generated/types";
import { AgentDetailsPanel, type AgentDetailsFields } from "./AgentDetailsPanel";

const AGENT: NonNullable<A2AAgentRead> = {
  id: "agent-1",
  name: "objekts router",
  description: "Routes visual production briefs.",
  endpointUrl: "https://objekts.example.com/a2a/v1",
  agentType: "jsonrpc",
  protocolVersion: "1.0",
  capabilities: { streaming: true, extensions: [] },
  config: {},
  enabled: true,
  reachable: true,
  createdAt: "2026-11-04T14:32:08.123Z",
  updatedAt: "2026-11-10T11:03:13Z",
  lastInteraction: null,
  tags: [{ label: "development" }, { label: "alerts" }],
  authType: "bearer",
  // Credential material the panel must never show.
  authToken: "super-secret-token", // pragma: allowlist secret
  visibility: "public",
  team: "Platform",
  teamId: "team-1",
  ownerEmail: "admin@example.com",
};

const CARD = {
  name: "objekts router",
  defaultInputModes: ["text", "application/pdf"],
  defaultOutputModes: ["text", "application/json"],
  capabilities: { streaming: true, extensions: [{ uri: "x" }] },
  skills: [{ name: "Vendor-fit routing" }, { name: "Tender support" }],
};

function bindings(...items: Array<{ id: string; agentName: string; pluginId: string }>) {
  return {
    total: items.length,
    bindings: items.map((item) => ({
      teamId: "team-1",
      mode: "enforce",
      priority: 10,
      config: {},
      createdAt: "2026-11-04T14:32:08Z",
      createdBy: "a@example.com",
      updatedAt: "2026-11-04T14:32:08Z",
      updatedBy: "a@example.com",
      ...item,
    })),
  };
}

// The card the agent published, as the gateway stored it when the agent was registered.
const STORED = {
  version: 1,
  detectedVersion: "1.0",
  sourceUrl: "https://objekts.example.com/.well-known/agent-card.json",
  fetchedAt: "2026-11-10T11:03:13Z",
  card: {
    name: "objekts router",
    version: "3.4.1",
    provider: { organization: "Objekts", url: "https://objekts.example.com" },
    documentationUrl: "https://docs.example.com/objekts",
    supportedInterfaces: [
      { url: "https://objekts.example.com/a2a/v1", protocolBinding: "JSONRPC" },
      { url: "https://objekts.example.com/a2a/http", protocolBinding: "HTTP+JSON" },
    ],
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["application/json"],
    capabilities: { streaming: false, pushNotifications: true, extensions: [{ uri: "x" }] },
    skills: [{ name: "Stored skill" }],
  },
};

function useGateway({
  agent = AGENT,
  card = CARD,
  list = bindings(),
  stored = null,
  onCard,
}: {
  agent?: object;
  card?: object;
  list?: object;
  /** What `stored-card` returns; `null` means the agent has no stored card (404). */
  stored?: object | null;
  onCard?: () => void;
} = {}) {
  server.use(
    http.get("/api/v1/a2a/agent-1", () => HttpResponse.json(agent)),
    http.get("/api/v1/a2a/agent-1/stored-card", () =>
      stored
        ? HttpResponse.json(stored)
        : HttpResponse.json({ detail: "No stored Agent Card for this agent" }, { status: 404 }),
    ),
    http.get("/api/v1/a2a/agent-1/card", () => {
      onCard?.();
      return HttpResponse.json(card);
    }),
    http.get("/api/v1/a2a-agents/plugin-bindings/team-1", () => HttpResponse.json(list)),
  );
}

function panelUi(props: Partial<React.ComponentProps<typeof AgentDetailsPanel>> = {}) {
  return (
    <AgentDetailsPanel
      agent={AGENT as AgentDetailsFields}
      open
      onClose={vi.fn()}
      onToggle={vi.fn()}
      onDelete={vi.fn()}
      {...props}
    />
  );
}

function renderPanel(props: Partial<React.ComponentProps<typeof AgentDetailsPanel>> = {}) {
  return renderWithProviders(panelUi(props));
}

// Mirrors the panel's own delay before it shows a loading skeleton.
const SKELETON_DELAY_MS = 200;

// The panel reads the flags through the mocked context, so a re-render is what delivers a
// settled read to it.
function settleFeatures(rerender: (ui: React.ReactElement) => void) {
  mockFeatures = { a2a: true };
  mockFeaturesLoading = false;
  rerender(panelUi());
}

function skeletons(container: HTMLElement) {
  return container.querySelectorAll("[data-slot='skeleton']");
}

describe("AgentDetailsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHasPermission.mockImplementation(() => true);
    // Without Try it the panel shows the definition straight away; the tests below that
    // read the definition rely on that. The Try it tests turn A2A on.
    mockFeatures = { a2a: false };
    mockFeaturesLoading = false;
  });

  it("shows the configuration in the sidebar", async () => {
    useGateway();
    renderPanel();

    expect(screen.getByRole("heading", { name: "objekts router" })).toBeInTheDocument();
    expect(screen.getByText("Routes visual production briefs.")).toBeInTheDocument();
    expect(screen.getByText("Enabled")).toBeInTheDocument();
    expect(screen.getByText("Internal")).toBeInTheDocument();
    expect(screen.getByText("A2A v1.0")).toBeInTheDocument();
    expect(screen.getByText("JSON-RPC")).toBeInTheDocument();
    expect(screen.getByText("Platform")).toBeInTheDocument();
    expect(screen.getByText("admin@example.com")).toBeInTheDocument();
    expect(screen.getByText("development")).toBeInTheDocument();
    expect(screen.getByText("alerts")).toBeInTheDocument();
    expect(screen.getByText("2026-11-04T14:32:08")).toBeInTheDocument();
    expect(screen.getByText("Never")).toBeInTheDocument();
  });

  it("shows skills, capabilities and modes from the agent's card", async () => {
    useGateway();
    renderPanel();

    expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
    expect(screen.getByText("Tender support")).toBeInTheDocument();
    expect(screen.getByText("Streaming")).toBeInTheDocument();
    expect(screen.getByText("Extensions")).toBeInTheDocument();
    expect(screen.getByText("text, application/pdf")).toBeInTheDocument();
    expect(screen.getByText("text, application/json")).toBeInTheDocument();
  });

  it("still renders when the card cannot be read", async () => {
    useGateway();
    server.use(
      http.get("/api/v1/a2a/agent-1/card", () =>
        HttpResponse.json({ detail: "no" }, { status: 500 }),
      ),
    );
    renderPanel();

    await waitFor(() => expect(screen.getByText("Streaming")).toBeInTheDocument());
    expect(screen.queryByText("Modes")).not.toBeInTheDocument();
  });

  it("names the authentication type and never shows a credential", async () => {
    useGateway();
    const { container } = renderPanel();

    expect(await screen.findByText("Bearer token in Authorization header")).toBeInTheDocument();
    await screen.findByText("Vendor-fit routing");
    expect(container.ownerDocument.body.textContent).not.toContain("super-secret-token");
  });

  it("says when the agent uses no authentication", async () => {
    const agent = { ...AGENT, authType: null } as AgentDetailsFields;
    useGateway({ agent });
    renderPanel({ agent });

    expect(await screen.findByText("No authentication")).toBeInTheDocument();
  });

  it("reports an authentication type it does not know instead of calling it none", async () => {
    const agent = { ...AGENT, authType: "mtls" } as AgentDetailsFields;
    useGateway({ agent });
    renderPanel({ agent });

    expect(await screen.findByText("unknown")).toBeInTheDocument();
    expect(screen.queryByText("No authentication")).not.toBeInTheDocument();
  });

  it("flags an enabled agent that cannot be reached", () => {
    useGateway();
    renderPanel({ agent: { ...AGENT, reachable: false } as AgentDetailsFields });

    expect(screen.getByText("Enabled, unreachable")).toBeInTheDocument();
  });

  it("shows the plugins bound to this agent and team-wide ones, not another agent's", async () => {
    useGateway({
      list: bindings(
        { id: "b1", agentName: "objekts router", pluginId: "pii-filter" },
        { id: "b2", agentName: "*", pluginId: "rate-limit" },
        { id: "b3", agentName: "other agent", pluginId: "secret-scanner" },
      ),
    });
    renderPanel();

    expect(await screen.findByText("pii-filter")).toBeInTheDocument();
    expect(screen.getByText("rate-limit")).toBeInTheDocument();
    expect(screen.queryByText("team-wide")).not.toBeInTheDocument();
    expect(screen.queryByText("secret-scanner")).not.toBeInTheDocument();
    expect(screen.getAllByText("enforce")).toHaveLength(2);
    expect(screen.getAllByText("priority 10")).toHaveLength(2);
  });

  it("removes a binding", async () => {
    useGateway({
      list: bindings({ id: "b1", agentName: "objekts router", pluginId: "pii-filter" }),
    });
    server.use(
      http.delete("/api/v1/a2a-agents/plugin-bindings/b1", () => HttpResponse.json({ id: "b1" })),
    );
    renderPanel();

    await userEvent.click(await screen.findByRole("button", { name: "Actions for pii-filter" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    expect(
      await screen.findByText("Plugin binding pii-filter will no longer apply to this agent."),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(screen.queryByText("pii-filter")).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledWith("Removed pii-filter");
  });

  it("asks before removing, and removes nothing when cancelled", async () => {
    let deletes = 0;
    useGateway({
      list: bindings({ id: "b1", agentName: "objekts router", pluginId: "pii-filter" }),
    });
    server.use(
      http.delete("/api/v1/a2a-agents/plugin-bindings/b1", () => {
        deletes += 1;
        return HttpResponse.json({ id: "b1" });
      }),
    );
    renderPanel();

    await userEvent.click(await screen.findByRole("button", { name: "Actions for pii-filter" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(deletes).toBe(0);
    expect(screen.getByText("pii-filter")).toBeInTheDocument();
  });

  it("says a team-wide binding applies to the whole team", async () => {
    useGateway({ list: bindings({ id: "b2", agentName: "*", pluginId: "rate-limit" }) });
    renderPanel();

    await userEvent.click(await screen.findByRole("button", { name: "Actions for rate-limit" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove" }));

    expect(
      await screen.findByText(
        "Plugin binding rate-limit applies to all agents on this team. Removing it affects every agent.",
      ),
    ).toBeVisible();
  });

  it("keeps the binding and reports a failed removal", async () => {
    useGateway({
      list: bindings({ id: "b1", agentName: "objekts router", pluginId: "pii-filter" }),
    });
    server.use(
      http.delete("/api/v1/a2a-agents/plugin-bindings/b1", () =>
        HttpResponse.json({ detail: "Not allowed" }, { status: 403 }),
      ),
    );
    renderPanel();

    await userEvent.click(await screen.findByRole("button", { name: "Actions for pii-filter" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByText("pii-filter")).toBeInTheDocument();
  });

  it("hides the remove action without the manage permission", async () => {
    mockHasPermission.mockImplementation((perm) => perm !== "tools.manage_plugins");
    useGateway({
      list: bindings({ id: "b1", agentName: "objekts router", pluginId: "pii-filter" }),
    });
    renderPanel();

    expect(await screen.findByText("pii-filter")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for pii-filter" }),
    ).not.toBeInTheDocument();
  });

  it("hides the plugins without the read permission", async () => {
    mockHasPermission.mockImplementation((perm) => perm !== "tools.read");
    useGateway({
      list: bindings({ id: "b1", agentName: "objekts router", pluginId: "pii-filter" }),
    });
    renderPanel();

    await screen.findByText("Vendor-fit routing");
    expect(screen.queryByText("pii-filter")).not.toBeInTheDocument();
    expect(screen.queryByText("Plugins")).not.toBeInTheDocument();
  });

  describe("Try it tab", () => {
    beforeEach(() => {
      mockFeatures = { a2a: true };
    });

    it("is offered to a caller with a2a.invoke when A2A is on, and is the tab shown first", async () => {
      useGateway();
      renderPanel();

      const tryIt = await screen.findByRole("tab", { name: "Try it" });
      expect(tryIt).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("tab", { name: "Definition" })).toHaveAttribute(
        "aria-selected",
        "false",
      );
      expect(screen.getByRole("button", { name: "Send test message" })).toBeInTheDocument();
      expect(screen.queryByText("Vendor-fit routing")).not.toBeInTheDocument();
    });

    it("shows the definition from the other tab", async () => {
      useGateway();
      renderPanel();

      await userEvent.setup().click(await screen.findByRole("tab", { name: "Definition" }));
      expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
    });

    it("opens on Try it again for the next agent", async () => {
      useGateway();
      const { rerender } = renderPanel();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("tab", { name: "Definition" }));
      expect(screen.getByRole("tab", { name: "Definition" })).toHaveAttribute(
        "aria-selected",
        "true",
      );

      rerender(
        <AgentDetailsPanel
          agent={{ ...AGENT, id: "agent-2" } as AgentDetailsFields}
          open
          onClose={vi.fn()}
        />,
      );
      await waitFor(() =>
        expect(screen.getByRole("tab", { name: "Try it" })).toHaveAttribute(
          "aria-selected",
          "true",
        ),
      );
    });

    it("holds back the tabs until it knows whether Try it is offered", async () => {
      mockFeatures = null;
      mockFeaturesLoading = true;
      useGateway();
      renderPanel();

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByText("Vendor-fit routing")).not.toBeInTheDocument();
      expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    });

    it("shows no skeleton when the read settles inside the delay", async () => {
      mockFeatures = null;
      mockFeaturesLoading = true;
      useGateway();
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { container, rerender } = renderPanel();

        await act(async () => {
          await vi.advanceTimersByTimeAsync(SKELETON_DELAY_MS - 50);
        });
        expect(skeletons(container)).toHaveLength(0);
        expect(screen.queryByText("Vendor-fit routing")).not.toBeInTheDocument();

        settleFeatures(rerender);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(SKELETON_DELAY_MS * 2);
        });

        expect(await screen.findByRole("tab", { name: "Try it" })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        expect(skeletons(container)).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("swaps the skeleton for Try it when the read is slow", async () => {
      mockFeatures = null;
      mockFeaturesLoading = true;
      useGateway();
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const { container, rerender } = renderPanel();

        await act(async () => {
          await vi.advanceTimersByTimeAsync(SKELETON_DELAY_MS + 50);
        });
        expect(skeletons(container).length).toBeGreaterThan(0);
        // Definition must not stand in for the tabs while the read is outstanding.
        expect(screen.queryByText("Vendor-fit routing")).not.toBeInTheDocument();
        expect(screen.queryByRole("tab")).not.toBeInTheDocument();

        settleFeatures(rerender);

        expect(await screen.findByRole("tab", { name: "Try it" })).toHaveAttribute(
          "aria-selected",
          "true",
        );
        expect(skeletons(container)).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("falls back to Definition when the feature read fails", async () => {
      mockFeatures = null;
      useGateway();
      renderPanel();

      expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
      expect(screen.queryByRole("tab", { name: "Try it" })).not.toBeInTheDocument();
    });

    it("asks for the flags again when the drawer opens, so a failed read is retried", async () => {
      mockFeatures = null;
      useGateway();
      const { rerender } = renderPanel({ open: false });

      expect(mockRefreshFeatures).not.toHaveBeenCalled();

      rerender(panelUi({ open: true }));

      await waitFor(() => expect(mockRefreshFeatures).toHaveBeenCalled());
    });

    it("hides the kept-mounted Try it panel while Definition is selected", async () => {
      useGateway();
      renderPanel();
      const user = userEvent.setup();
      const field = await screen.findByLabelText("Test agent");
      const panel = field.closest('[role="tabpanel"]');
      expect(panel).toHaveAttribute("data-state", "active");

      await user.click(screen.getByRole("tab", { name: "Definition" }));
      await screen.findByText("Vendor-fit routing");

      // Still mounted to keep its state, but hidden and out of the tab order.
      expect(panel).toHaveAttribute("data-state", "inactive");
      expect(panel).toHaveClass("data-[state=inactive]:hidden");
    });

    it("keeps the message while looking at Definition", async () => {
      useGateway();
      renderPanel();
      const user = userEvent.setup();
      await user.type(await screen.findByLabelText("Test agent"), "keep me");

      await user.click(screen.getByRole("tab", { name: "Definition" }));
      await screen.findByText("Vendor-fit routing");
      await user.click(screen.getByRole("tab", { name: "Try it" }));

      expect(screen.getByLabelText("Test agent")).toHaveValue("keep me");
    });

    it("drops the message when the drawer closes, so a reopen starts clean", async () => {
      useGateway();
      const { rerender } = renderPanel();
      await userEvent.setup().type(await screen.findByLabelText("Test agent"), "stale");

      const closed = (open: boolean) => (
        <AgentDetailsPanel agent={AGENT as AgentDetailsFields} open={open} onClose={vi.fn()} />
      );
      rerender(closed(false));
      expect(screen.queryByLabelText("Test agent")).not.toBeInTheDocument();

      rerender(closed(true));
      expect(await screen.findByLabelText("Test agent")).toHaveValue("");
    });

    it("is hidden without a2a.invoke", async () => {
      mockHasPermission.mockImplementation((perm) => perm !== "a2a.invoke");
      useGateway();
      renderPanel();

      await screen.findByText("Vendor-fit routing");
      expect(screen.queryByRole("tab", { name: "Try it" })).not.toBeInTheDocument();
    });

    it("is hidden when A2A is off", async () => {
      mockFeatures = { a2a: false };
      useGateway();
      renderPanel();

      await screen.findByText("Vendor-fit routing");
      expect(screen.queryByRole("tab", { name: "Try it" })).not.toBeInTheDocument();
    });
  });

  it("offers only the actions the caller may take", async () => {
    useGateway();
    renderPanel({ onToggle: undefined });

    await userEvent.click(screen.getByRole("button", { name: "Actions for objekts router" }));
    expect(screen.queryByRole("menuitem", { name: "Disable" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
  });

  it("has no action menu when the caller may take none", () => {
    useGateway();
    renderPanel({ onToggle: undefined, onDelete: undefined });

    expect(screen.queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();
  });

  it("calls the toggle and delete handlers with the agent", async () => {
    useGateway();
    const onToggle = vi.fn();
    const onDelete = vi.fn();
    renderPanel({ onToggle, onDelete });

    await userEvent.click(screen.getByRole("button", { name: "Actions for objekts router" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Disable" }));
    expect(onToggle).toHaveBeenCalledWith("agent-1", true);

    await userEvent.click(screen.getByRole("button", { name: "Actions for objekts router" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith("agent-1");
  });

  it("offers Edit and calls the edit handler with the agent", async () => {
    useGateway();
    const onEdit = vi.fn();
    renderPanel({ onEdit });

    await userEvent.click(screen.getByRole("button", { name: "Actions for objekts router" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledWith("agent-1");
  });

  it("hides Edit when the caller may not edit", async () => {
    useGateway();
    renderPanel();

    await userEvent.click(screen.getByRole("button", { name: "Actions for objekts router" }));
    expect(screen.queryByRole("menuitem", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("closes from the close button and Escape", async () => {
    useGateway();
    const onClose = vi.fn();
    renderPanel({ onClose });

    await userEvent.click(screen.getByRole("button", { name: "Close agent details" }));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("does not close when Escape only dismisses the tag editor", async () => {
    useGateway();
    const onClose = vi.fn();
    renderPanel({ onClose, onAddTag: vi.fn() });

    await userEvent.click(screen.getByRole("button", { name: "Add tags" }));
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("textbox", { name: "Add tags" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows the agent's own skills and modes when the card isn't served", async () => {
    // A disabled agent has no card: the gateway answers 404.
    useGateway({
      agent: {
        ...AGENT,
        enabled: false,
        skills: [{ name: "Tender support" }],
        capabilities: { defaultInputModes: ["text"], defaultOutputModes: ["application/json"] },
      },
    });
    server.use(http.get("/api/v1/a2a/agent-1/card", () => new HttpResponse(null, { status: 404 })));
    renderPanel({
      agent: {
        ...AGENT,
        enabled: false,
        skills: [{ name: "Tender support" }],
        capabilities: { defaultInputModes: ["text"], defaultOutputModes: ["application/json"] },
      } as AgentDetailsFields,
    });

    expect(await screen.findByText("Tender support")).toBeInTheDocument();
    expect(screen.getByText("application/json")).toBeInTheDocument();
  });

  it("reports a failed read but keeps showing the list entry", async () => {
    useGateway();
    server.use(
      http.get("/api/v1/a2a/agent-1", () => HttpResponse.json({ detail: "boom" }, { status: 500 })),
    );
    renderPanel();

    expect(await screen.findByText("Couldn't load the agent details.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "objekts router" })).toBeInTheDocument();
  });

  it("follows the list entry's enabled state after a toggle", async () => {
    useGateway();
    const view = renderPanel();
    await screen.findByText("Vendor-fit routing");
    expect(screen.getByText("Enabled")).toBeInTheDocument();

    view.rerender(
      <AgentDetailsPanel
        agent={{ ...AGENT, enabled: false } as AgentDetailsFields}
        open
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText("Disabled")).toBeInTheDocument();
  });

  it("shows the stored agent type, not a protocol binding, for generic and other types", () => {
    useGateway();
    const view = renderPanel({ agent: { ...AGENT, agentType: "generic" } as AgentDetailsFields });
    expect(screen.getByText("generic")).toBeInTheDocument();

    view.rerender(
      <AgentDetailsPanel
        agent={{ ...AGENT, agentType: "openai" } as AgentDetailsFields}
        open
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("openai")).toBeInTheDocument();
  });

  describe("adding a tag", () => {
    it("saves the full tag list and calls back with it", async () => {
      useGateway();
      const onAddTag = vi.fn().mockResolvedValue(undefined);
      renderPanel({ onAddTag });

      await userEvent.click(screen.getByRole("button", { name: "Add tags" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Add tags" }), "new, alerts{Enter}");

      // "alerts" is already on the agent, so only "new" is added.
      await waitFor(() =>
        expect(onAddTag).toHaveBeenCalledWith("agent-1", ["development", "alerts", "new"]),
      );
    });

    it("shows the tags without an add option when the caller may not update", () => {
      useGateway();
      renderPanel({ onAddTag: undefined });

      expect(screen.getByText("development")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Add tags" })).toBeDisabled();
    });
  });

  describe("stored agent card", () => {
    it("shows where the card came from and what it says, above the skills", async () => {
      useGateway({ stored: STORED });
      renderPanel();

      expect(await screen.findByText("Stored skill")).toBeInTheDocument();
      expect(screen.getByText("3.4.1")).toBeInTheDocument();
      expect(screen.getByText("Objekts · objekts.example.com")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "https://docs.example.com/objekts" }),
      ).toHaveAttribute("href", "https://docs.example.com/objekts");
      expect(screen.getByText("JSON-RPC, HTTP+JSON")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Source/ })).toBeInTheDocument();

      const source = screen.getByText("Source");
      const skills = screen.getByText("Skills");
      expect(
        source.compareDocumentPosition(skills) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("reads skills, capabilities and modes from the stored card and does not ask for the built one", async () => {
      let builtCardRequests = 0;
      useGateway({ stored: STORED, onCard: () => (builtCardRequests += 1) });
      renderPanel();

      expect(await screen.findByText("Stored skill")).toBeInTheDocument();
      expect(screen.queryByText("Vendor-fit routing")).not.toBeInTheDocument();
      expect(screen.getByText("text/plain")).toBeInTheDocument();
      expect(screen.getByText("application/json")).toBeInTheDocument();
      expect(builtCardRequests).toBe(0);
    });

    it("falls back to the card ContextForge builds when no card is stored", async () => {
      useGateway({ stored: null });
      renderPanel();

      expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
      expect(screen.queryByText("Source")).not.toBeInTheDocument();
      expect(screen.queryByText("Protocol binding")).not.toBeInTheDocument();
    });

    it("falls back the same way when the stored card cannot be read", async () => {
      useGateway();
      server.use(
        http.get("/api/v1/a2a/agent-1/stored-card", () =>
          HttpResponse.json({ detail: "boom" }, { status: 500 }),
        ),
      );
      renderPanel();

      expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
      expect(screen.queryByText("Source")).not.toBeInTheDocument();
    });

    it("treats a stored-card reply with no card in it as none", async () => {
      useGateway({ stored: { version: 1, sourceUrl: "https://x.example/card.json" } });
      renderPanel();

      expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
      expect(screen.queryByText("Source")).not.toBeInTheDocument();
    });

    it("says what the card leaves out", async () => {
      useGateway({
        stored: { ...STORED, card: { name: "objekts router", skills: [{ name: "Only skill" }] } },
      });
      renderPanel();

      expect(await screen.findByText("Only skill")).toBeInTheDocument();
      // Version, provider, documentation and protocol binding.
      expect(screen.getAllByText("Not stated")).toHaveLength(4);
    });

    it("only links documentation that is http or https", async () => {
      useGateway({
        stored: { ...STORED, card: { ...STORED.card, documentationUrl: "javascript:alert(1)" } },
      });
      renderPanel();

      expect(await screen.findByText("javascript:alert(1)")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /javascript/ })).not.toBeInTheDocument();
    });

    it("does not show the agent's credentials or the card's signatures", async () => {
      useGateway({
        stored: {
          ...STORED,
          card: { ...STORED.card, signatures: [{ protected: "abc", signature: "sig-value" }] },
        },
      });
      renderPanel();
      await screen.findByText("Stored skill");

      const text = document.body.textContent ?? "";
      expect(text).not.toContain("super-secret-token");
      expect(text).not.toContain("sig-value");
    });

    it("does not break on a card whose fields have the wrong type", async () => {
      useGateway({
        stored: {
          ...STORED,
          card: {
            name: "objekts router",
            version: 3,
            documentationUrl: { href: "x" },
            supportedInterfaces: [{ protocolBinding: 7 }, null],
            skills: [{ name: "Odd skill" }],
          },
        },
      });
      renderPanel();

      expect(await screen.findByText("Odd skill")).toBeInTheDocument();
      expect(screen.getAllByText("Not stated").length).toBeGreaterThan(0);
    });
  });

  it("renders nothing for a selected agent that is not there", () => {
    useGateway();
    renderPanel({ agent: null });

    expect(screen.queryByText("Agent details")).not.toBeInTheDocument();
  });

  describe("adding a skill", () => {
    const withSkills = {
      ...AGENT,
      skills: [{ id: "tender_support", name: "Tender support", description: "d", tags: ["a"] }],
    };

    async function fillAndSubmit(name: string) {
      await userEvent.click(await screen.findByRole("button", { name: "Add skill" }));
      const dialog = await screen.findByRole("dialog");
      await userEvent.type(within(dialog).getByRole("textbox", { name: /^Name/ }), name);
      await userEvent.type(
        within(dialog).getByRole("textbox", { name: /^Description/ }),
        "Routes to prod",
      );
      await userEvent.type(
        within(dialog).getByRole("combobox", { name: /^Tags/ }),
        "routing, prod{Enter}",
      );
      await userEvent.type(
        within(dialog).getByRole("textbox", { name: "Example prompt 1" }),
        "Route this brief",
      );
      await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));
      return dialog;
    }

    it("sends the existing skills plus the new one, with an id from the name", async () => {
      useGateway({ agent: withSkills });
      const onAddSkill = vi.fn().mockResolvedValue(undefined);
      renderPanel({ agent: withSkills as AgentDetailsFields, onAddSkill });

      await fillAndSubmit("Production routing");

      await waitFor(() =>
        expect(onAddSkill).toHaveBeenCalledWith("agent-1", [
          withSkills.skills[0],
          {
            id: "production_routing",
            name: "Production routing",
            description: "Routes to prod",
            tags: ["routing", "prod"],
            examples: ["Route this brief"],
          },
        ]),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("completes legacy capabilities.skills entries before sending", async () => {
      const legacy = {
        ...AGENT,
        skills: [],
        capabilities: { streaming: true, skills: [{ id: "summarize" }, "translate"] },
      };
      useGateway({ agent: legacy });
      const onAddSkill = vi.fn().mockResolvedValue(undefined);
      renderPanel({ agent: legacy as unknown as AgentDetailsFields, onAddSkill });

      await fillAndSubmit("Production routing");

      await waitFor(() =>
        expect(onAddSkill).toHaveBeenCalledWith("agent-1", [
          { id: "summarize", name: "summarize", description: "", tags: [] },
          { id: "translate", name: "translate", description: "", tags: [] },
          expect.objectContaining({ id: "production_routing", name: "Production routing" }),
        ]),
      );
    });

    it("reports a name whose id the agent already has, and sends nothing", async () => {
      useGateway({ agent: withSkills });
      const onAddSkill = vi.fn().mockResolvedValue(undefined);
      renderPanel({ agent: withSkills as AgentDetailsFields, onAddSkill });

      const dialog = await fillAndSubmit("Tender  Support");

      expect(
        await within(dialog).findByText("This agent already has a skill with this name."),
      ).toBeInTheDocument();
      expect(onAddSkill).not.toHaveBeenCalled();
    });

    it("requires a name, description and a tag", async () => {
      useGateway();
      const onAddSkill = vi.fn();
      renderPanel({ onAddSkill });

      await userEvent.click(await screen.findByRole("button", { name: "Add skill" }));
      const dialog = await screen.findByRole("dialog");
      await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));

      expect(within(dialog).getByText("Enter a name.")).toBeInTheDocument();
      expect(within(dialog).getByText("Enter a description.")).toBeInTheDocument();
      expect(within(dialog).getByText("Add at least one tag.")).toBeInTheDocument();
      expect(onAddSkill).not.toHaveBeenCalled();
    });

    it("keeps the dialog open when saving fails", async () => {
      useGateway();
      const onAddSkill = vi.fn().mockRejectedValue(new Error("nope"));
      renderPanel({ onAddSkill });

      const dialog = await fillAndSubmit("Production routing");

      await waitFor(() => expect(onAddSkill).toHaveBeenCalled());
      expect(dialog).toBeInTheDocument();
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("lists the new skill straight away, without reopening the panel", async () => {
      // The panel has already read the agent and its card, both without the new skill.
      useGateway({ card: { ...CARD, skills: [] } });
      function Host() {
        const [agent, setAgent] = useState<AgentDetailsFields>(AGENT as AgentDetailsFields);
        return (
          <AgentDetailsPanel
            agent={agent}
            open
            onClose={vi.fn()}
            onAddSkill={async (_id, skills) => setAgent((prev) => ({ ...prev, skills }))}
          />
        );
      }
      renderWithProviders(<Host />);

      expect(await screen.findByText("No skills have been added yet.")).toBeInTheDocument();
      await fillAndSubmit("Production routing");

      const list = await screen.findByRole("list");
      expect(within(list).getByText("Production routing")).toBeInTheDocument();
      expect(screen.queryByText("No skills have been added yet.")).not.toBeInTheDocument();
    });

    it("adds and removes example prompt rows and leaves empty ones out", async () => {
      useGateway();
      const onAddSkill = vi.fn().mockResolvedValue(undefined);
      renderPanel({ onAddSkill });

      await userEvent.click(await screen.findByRole("button", { name: "Add skill" }));
      const dialog = await screen.findByRole("dialog");
      const rows = () => within(dialog).getAllByRole("textbox", { name: /^Example prompt \d/ });

      // One row to start with, so nothing to remove; Add is on the last row.
      expect(rows()).toHaveLength(1);
      expect(within(dialog).queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();

      await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
      expect(rows()).toHaveLength(2);
      // Remove is on every row but the last, which keeps Add.
      expect(within(dialog).getAllByRole("button", { name: "Remove" })).toHaveLength(1);
      expect(within(dialog).getAllByRole("button", { name: "Add" })).toHaveLength(1);

      await userEvent.type(rows()[0], "First");
      await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
      await userEvent.type(rows()[2], "Third");
      await userEvent.click(within(dialog).getAllByRole("button", { name: "Remove" })[0]);
      expect(rows()).toHaveLength(2);

      await userEvent.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Routing");
      await userEvent.type(within(dialog).getByRole("textbox", { name: /^Description/ }), "d");
      await userEvent.type(within(dialog).getByRole("combobox", { name: /^Tags/ }), "a{Enter}");
      await userEvent.click(within(dialog).getByRole("button", { name: "Add skill" }));

      await waitFor(() =>
        expect(onAddSkill).toHaveBeenCalledWith("agent-1", [
          expect.objectContaining({ id: "routing", examples: ["Third"] }),
        ]),
      );
    });

    it("starts empty when reopened after Cancel", async () => {
      useGateway();
      renderPanel({ onAddSkill: vi.fn() });

      await userEvent.click(await screen.findByRole("button", { name: "Add skill" }));
      let dialog = await screen.findByRole("dialog");
      await userEvent.type(within(dialog).getByRole("textbox", { name: /^Name/ }), "Draft skill");
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Add skill" }));
      dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("textbox", { name: /^Name/ })).toHaveValue("");
    });

    it("is not offered for an agent registered from a card", async () => {
      useGateway({ stored: STORED });
      renderPanel({ onAddSkill: vi.fn() });

      expect(await screen.findByText("Stored skill")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add skill" })).not.toBeInTheDocument();
    });

    it("is not offered without permission to update", async () => {
      useGateway();
      renderPanel({ onAddSkill: undefined });

      expect(await screen.findByText("Vendor-fit routing")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add skill" })).not.toBeInTheDocument();
    });
  });
});
