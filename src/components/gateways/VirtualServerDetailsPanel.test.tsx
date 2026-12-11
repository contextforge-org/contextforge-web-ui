import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse, delay } from "msw";
import { server as mswServer } from "@/test/mocks/server";
import { renderWithProviders as render, byTextContent } from "@/test/test-utils";
import { VirtualServerDetailsPanel } from "./VirtualServerDetailsPanel";
import type { VirtualServer } from "@/types/server";
import type { Tool } from "@/types/tool";
import { copyToClipboard } from "@/lib/clipboard";
import { resourcesApi } from "@/api/resources";
import { toolsApi } from "@/api/tools";

vi.mock("@/lib/clipboard", () => ({ copyToClipboard: vi.fn() }));

const authMock = vi.hoisted(() => ({
  permissions: ["*"] as string[],
  permissionsLoading: false,
  permissionsError: false,
}));

vi.mock("@/auth/useAuth", () => ({
  useAuth: () => ({
    hasPermission: (permission: string) =>
      authMock.permissions.includes("*") || authMock.permissions.includes(permission),
    permissionsLoading: authMock.permissionsLoading,
    permissionsError: authMock.permissionsError,
  }),
}));

function makeServer(overrides: Partial<VirtualServer> = {}): VirtualServer {
  return {
    id: "gateway-1",
    name: "GH repo tasks",
    description: "Test server",
    icon: "",
    createdAt: "2026-04-16T13:23:12Z",
    updatedAt: "2026-04-16T13:23:12Z",
    enabled: true,
    associatedTools: [],
    associatedToolIds: [],
    associatedResources: [],
    associatedPrompts: [],
    associatedA2aAgents: [],
    metrics: null,
    tags: [],
    createdBy: "admin@example.com",
    createdFromIp: "127.0.0.1",
    createdVia: "ui",
    createdUserAgent: "Mozilla/5.0",
    modifiedBy: null,
    modifiedFromIp: null,
    modifiedVia: null,
    modifiedUserAgent: null,
    importBatchId: null,
    federationSource: null,
    version: 1,
    teamId: "team-1",
    team: "Test Team",
    ownerEmail: "admin@example.com",
    visibility: "team",
    oauthEnabled: false,
    oauthConfig: null,
    ...overrides,
  };
}

function makeTool(overrides: Partial<Tool> = {}): Tool {
  return {
    mcpServerId: null,
    id: "tool-search",
    name: "github.search_issues",
    originalName: "search_issues",
    description: "Search repository issues",
    originalDescription: "Search repository issues",
    title: "Search issues",
    displayName: "Search issues",
    gatewayId: "gateway-id",
    gatewaySlug: "github-server",
    customName: "",
    customNameSlug: "search_issues",
    enabled: true,
    reachable: true,
    deprecated: false,
    executionCount: 0,
    tags: [],
    integrationType: "MCP",
    requestType: "http",
    url: "https://example.com/mcp",
    headers: {},
    annotations: { readOnlyHint: true },
    jsonpathFilter: null,
    auth: null,
    version: 1,
    visibility: "team",
    createdAt: "2024-01-01T00:00:00",
    updatedAt: "2024-01-02T00:00:00",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
      },
    },
    outputSchema: { type: "object" },
    ...overrides,
  };
}

beforeEach(() => {
  authMock.permissions = ["*"];
  authMock.permissionsLoading = false;
  authMock.permissionsError = false;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.removeItem("user-locale");
});

describe("VirtualServerDetailsPanel inline tag add", () => {
  it("calls onAddTag with the merged, de-duplicated tag list", async () => {
    const user = userEvent.setup();
    const onAddTag = vi.fn().mockResolvedValue(undefined);

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-1", tags: ["prod"] })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
        onAddTag={onAddTag}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Add tags" }));
    await user.type(screen.getByPlaceholderText("Add tags separated with commas"), "staging, prod");
    await user.click(screen.getByRole("button", { name: "Add" }));

    // "prod" already exists and is dropped; "staging" is appended.
    expect(onAddTag).toHaveBeenCalledWith("gw-1", ["prod", "staging"]);
  });

  it("disables the add-tag trigger when onAddTag is omitted", () => {
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ tags: [] })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Add tags" })).toBeDisabled();
  });
});

describe("VirtualServerDetailsPanel components list", () => {
  beforeEach(() => {
    // The panel fetches tools/resources/prompts when open; return empty so it
    // falls back to the server's associated* arrays for rendering.
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [] })),
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json({ resources: [] })),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
    );
    vi.mocked(copyToClipboard).mockClear();
  });

  function renderWithComponents() {
    return render(
      <VirtualServerDetailsPanel
        server={makeServer({
          id: "gw-components",
          // index 0: id differs from name -> gets a title; index 1: id equals name -> no title.
          associatedTools: ["Titled Tool", "Plain Tool"],
          associatedToolIds: ["titled-tool-id", "Plain Tool"],
          associatedResources: ["res://example/thing"],
          associatedPrompts: ["greeting-prompt"],
        })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
  }

  it("lists the server's associated agents under the Agents filter", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/a2a", () =>
        HttpResponse.json([
          {
            id: "agent-1",
            name: "router agent",
            endpointUrl: "https://router.example.com",
            enabled: true,
            reachable: true,
          },
          {
            id: "agent-other",
            name: "unrelated agent",
            endpointUrl: "https://other.example.com",
            enabled: true,
            reachable: true,
          },
        ]),
      ),
    );
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-agents", associatedA2aAgents: ["agent-1"] })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    expect(await screen.findByText("router agent")).toBeInTheDocument();
    expect(screen.getByText("https://router.example.com")).toBeInTheDocument();
    expect(screen.queryByText("unrelated agent")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Tools" }));
    expect(screen.queryByText("router agent")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Agents" }));
    expect(screen.getByText("router agent")).toBeInTheDocument();
  });

  it("does not request agents without a2a.read, and lists the server's agent ids instead", async () => {
    const user = userEvent.setup();
    authMock.permissions = ["servers.read"];
    const agentRequests = vi.fn();
    mswServer.use(
      http.get("*/v1/a2a", () => {
        agentRequests();
        return HttpResponse.json([], { status: 403 });
      }),
    );
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-agents", associatedA2aAgents: ["agent-1"] })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));
    await user.click(screen.getByRole("tab", { name: "Agents" }));

    expect(await screen.findByText("agent-1")).toBeInTheDocument();
    expect(agentRequests).not.toHaveBeenCalled();
  });

  it("keeps agent id rows beside fetched tools without a2a.read", async () => {
    const user = userEvent.setup();
    authMock.permissions = ["servers.read"];
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({ tools: [makeTool({ id: "tool-1", name: "fetched.tool" })] }),
      ),
    );
    render(
      <VirtualServerDetailsPanel
        server={makeServer({
          id: "gw-mixed",
          associatedToolIds: ["tool-1"],
          associatedA2aAgents: ["agent-1"],
        })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    expect(await screen.findByText("Search issues")).toBeInTheDocument();
    expect(screen.getByText("agent-1")).toBeInTheDocument();
  });

  it("keeps an agent id row when a2a.read is granted but the list omits that agent", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({ tools: [makeTool({ id: "tool-1", name: "fetched.tool" })] }),
      ),
      http.get("*/v1/a2a", () =>
        HttpResponse.json([
          {
            id: "agent-1",
            name: "visible agent",
            endpointUrl: "https://visible.example.com",
            enabled: true,
            reachable: true,
          },
        ]),
      ),
    );
    render(
      <VirtualServerDetailsPanel
        server={makeServer({
          id: "gw-hidden-agent",
          associatedToolIds: ["tool-1"],
          associatedA2aAgents: ["agent-1", "agent-hidden"],
        })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));
    await user.click(screen.getByRole("tab", { name: "Agents" }));

    expect(await screen.findByText("visible agent")).toBeInTheDocument();
    expect(screen.getByText("agent-hidden")).toBeInTheDocument();
  });

  it("drops the Agents tab once the server has no agents left", async () => {
    const user = userEvent.setup();
    mswServer.use(http.get("*/v1/a2a", () => HttpResponse.json([])));
    const props = { error: null, open: true, onClose: vi.fn(), onAddSources: vi.fn() };
    const { rerender } = render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-agents", associatedA2aAgents: ["agent-1"] })}
        {...props}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));
    await user.click(screen.getByRole("tab", { name: "Agents" }));
    expect(screen.getByRole("tab", { name: "Agents" })).toHaveAttribute("aria-selected", "true");

    rerender(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-agents", associatedA2aAgents: [] })}
        {...props}
      />,
    );

    expect(screen.queryByRole("tab", { name: "Agents" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");
  });

  it("renders titled and untitled component rows with badges", async () => {
    const user = userEvent.setup();
    renderWithComponents();
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    // Titled tool row shows the display title and the id as the identifier.
    expect(await screen.findByText("Titled Tool")).toBeInTheDocument();
    expect(screen.getByText("titled-tool-id")).toBeInTheDocument();
    // Untitled rows render the identifier directly.
    expect(screen.getByText("Plain Tool")).toBeInTheDocument();
    expect(screen.getByText(byTextContent("res://example/thing"))).toBeInTheDocument();
    expect(screen.getByText("greeting-prompt")).toBeInTheDocument();

    // Type badges for each component kind.
    expect(screen.getAllByText("tool")).toHaveLength(2);
    expect(screen.getByText("resource")).toBeInTheDocument();
    expect(screen.getByText("prompt")).toBeInTheDocument();
  });

  it("copies the identifier when a row's copy button is clicked", async () => {
    const user = userEvent.setup();
    renderWithComponents();
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    await screen.findByText("Titled Tool");

    await user.click(screen.getByRole("button", { name: "Copy tool name for Titled Tool" }));
    expect(copyToClipboard).toHaveBeenCalledWith("titled-tool-id");

    // The untitled row has no separate name to reference, so its copy label
    // uses the component-type noun rather than the raw identifier value.
    await user.click(screen.getByRole("button", { name: "Copy tool" }));
    expect(copyToClipboard).toHaveBeenCalledWith("Plain Tool");
  });

  it("filters visible components with the search box", async () => {
    const user = userEvent.setup();
    renderWithComponents();
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    await screen.findByText("Titled Tool");

    // Focus via the search affordance, then type a query.
    await user.click(screen.getByRole("button", { name: "Search components" }));
    const searchBox = screen.getByRole("searchbox");
    await user.type(searchBox, "Titled");

    await waitFor(() => {
      expect(screen.queryByText("Plain Tool")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Titled Tool")).toBeInTheDocument();

    // Blur keeps the box expanded while a query is present.
    await user.tab();
    expect(searchBox).toHaveValue("Titled");
  });

  it("renders source chips and filters components by source", async () => {
    const user = userEvent.setup();
    // Fetched components carry a gateway_id, which drives the source chips.
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({
          tools: [
            { id: "t1", name: "Tool One", originalName: "tool_one", gateway_id: "gwA" },
            { id: "t2", name: "Tool Two", originalName: "tool_two", gateway_id: "gwB" },
          ],
        }),
      ),
      http.get("*/v1/mcp-servers", () =>
        HttpResponse.json({
          gateways: [
            { id: "gwA", name: "Gateway A" },
            { id: "gwB", name: "Gateway B" },
          ],
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-sources" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Components" }));

    // Source chips resolve from the gateways response.
    expect(await screen.findByRole("button", { name: "Gateway A" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sources" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gateway B" })).toBeInTheDocument();
    expect(screen.getByText("tool_one")).toBeInTheDocument();
    expect(screen.getByText("tool_two")).toBeInTheDocument();

    // All sources is pressed until another chip is chosen.
    expect(screen.getByRole("button", { name: "All sources" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Selecting a source filters the component list to that gateway.
    await user.click(screen.getByRole("button", { name: "Gateway A" }));
    await waitFor(() => {
      expect(screen.queryByText("tool_two")).not.toBeInTheDocument();
    });
    expect(screen.getByText("tool_one")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gateway A" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "All sources" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("hides the source selector when the server has a single source", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({
          tools: [{ id: "t1", name: "Tool One", originalName: "tool_one", gateway_id: "gwA" }],
        }),
      ),
      http.get("*/v1/mcp-servers", () =>
        HttpResponse.json({ gateways: [{ id: "gwA", name: "Gateway A" }] }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "gw-single-source" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Components" }));
    expect(await screen.findByText("tool_one")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "All sources" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gateway A" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter sources" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sources" })).not.toBeInTheDocument();
  });

  it("moves the active tab with arrow keys", async () => {
    const user = userEvent.setup();
    renderWithComponents();
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    await screen.findByText("Titled Tool");

    const allTab = screen.getByRole("tab", { name: "All" });
    expect(allTab).toHaveAttribute("aria-selected", "true");

    allTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Tools" })).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");

    // ArrowLeft from the first tab wraps around to the last; with no agents that is Prompts.
    expect(screen.queryByRole("tab", { name: "Agents" })).not.toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Prompts" })).toHaveAttribute("aria-selected", "true");

    // Clicking a tab selects it directly.
    await user.click(screen.getByRole("tab", { name: "Resources" }));
    expect(screen.getByRole("tab", { name: "Resources" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("VirtualServerDetailsPanel tool testing", () => {
  beforeEach(() => {
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json({ resources: [] })),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
      http.get("*/v1/mcp-servers", () => HttpResponse.json({ gateways: [] })),
    );
  });

  async function openToolTest(user: ReturnType<typeof userEvent.setup>, actionName: string) {
    await user.click(await screen.findByRole("tab", { name: "Components" }));
    await user.click(await screen.findByRole("button", { name: `Actions for ${actionName}` }));
    const testAction = await screen.findByRole("menuitem", { name: "Test" });
    expect(testAction.querySelector("svg")).toBeNull();
    await user.click(testAction);
  }

  it("opens a fetched tool test in place and returns to the component list", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({ tools: [makeTool({ id: "tool-1", displayName: "Find issues" })] }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "virtual-server-1", name: "Developer tools" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await openToolTest(user, "Search issues");

    const testHeading = await screen.findByRole("heading", { name: "Test tool" });
    await waitFor(() => expect(testHeading).toHaveFocus());
    expect(screen.getByText("Find issues")).toBeInTheDocument();
    expect(screen.queryByText("Search repository issues")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Live invocation" })).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "Invoke tool" })).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="tabs-content"][data-state="active"] pre'),
    ).toHaveTextContent('"server_id":"virtual-server-1"');

    await user.click(
      screen.getByRole("button", { name: "Clear selected tool and return to components" }),
    );
    expect(await screen.findByText("Search issues")).toBeInTheDocument();
    expect(screen.queryByText("Test tool")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Actions for Search issues" })).toHaveFocus(),
    );
  });

  it.each(["close button", "Escape"])(
    "cancels a pending live call when the drawer closes with %s",
    async (closeWith) => {
      const user = userEvent.setup();
      mswServer.use(
        http.get("*/v1/virtual-servers/:id/tools", () =>
          HttpResponse.json({ tools: [makeTool()] }),
        ),
      );
      let signal: AbortSignal | undefined;
      const invokeSpy = vi
        .spyOn(toolsApi, "invoke")
        .mockImplementation((_name, _args, _headers, options) => {
          signal = options?.signal;
          return new Promise(() => {});
        });
      const cancelSpy = vi.spyOn(toolsApi, "cancelInvoke").mockResolvedValue(undefined);
      const onClose = vi.fn();
      const server = makeServer({ id: "virtual-server-1" });
      const panel = (open: boolean) => (
        <VirtualServerDetailsPanel
          server={server}
          error={null}
          open={open}
          onClose={onClose}
          onAddSources={vi.fn()}
        />
      );
      const { rerender } = render(panel(true));

      await openToolTest(user, "Search issues");
      await user.type(screen.getByLabelText(/query/i), "cloudflare");
      await user.click(screen.getByRole("switch", { name: "Live invocation" }));
      await user.click(screen.getByRole("button", { name: "Invoke tool" }));
      await waitFor(() => expect(invokeSpy).toHaveBeenCalledOnce());
      expect(signal?.aborted).toBe(false);

      if (closeWith === "Escape") {
        await user.keyboard("{Escape}");
      } else {
        await user.click(screen.getByRole("button", { name: "Close virtual server details" }));
      }
      expect(onClose).toHaveBeenCalledOnce();
      rerender(panel(false));

      await waitFor(() => expect(signal?.aborted).toBe(true));
      expect(cancelSpy).toHaveBeenCalledWith(expect.stringMatching(/^tool-live-/), "unmount");
      expect(screen.queryByText("Test tool")).not.toBeInTheDocument();
    },
  );

  it("uses snake_case tool fields for scoped testing", async () => {
    const user = userEvent.setup();
    const tool: Record<string, unknown> = { ...makeTool({ title: undefined }) };
    delete tool.displayName;
    delete tool.originalName;
    delete tool.gatewayId;
    delete tool.gatewaySlug;
    delete tool.inputSchema;
    delete tool.outputSchema;
    tool.display_name = "Find issues";
    tool.original_name = "upstream_search";
    tool.gateway_id = "gateway-id";
    tool.gateway_slug = "snake-gateway";
    tool.input_schema = {
      type: "object",
      required: ["query"],
      properties: { query: { type: "string" } },
    };
    tool.output_schema = { type: "object" };
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [tool] })),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "virtual-server-1" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await openToolTest(user, "upstream_search");
    expect(screen.getByText("Find issues")).toBeInTheDocument();
    expect(screen.getByLabelText(/query/i)).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText("Required")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/query/i)).toHaveAttribute("type", "text");
    expect(
      document.querySelector('[data-slot="tabs-content"][data-state="active"] pre'),
    ).toHaveTextContent('"server_id":"virtual-server-1"');
  });

  it("keeps Preview available but blocks Live for an explicitly blank gateway ID", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({
          tools: [makeTool({ gatewayId: "", annotations: { destructiveHint: true } })],
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "virtual-server-1" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await openToolTest(user, "Search issues");
    expect(screen.getByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Live invocation" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Live invocation" })).toHaveAccessibleDescription(
      "Writes, external requests, and quota use happen immediately. Live invoke is unavailable because this tool's gateway ID is invalid.",
    );
  });

  it("does not expose Test for associatedToolIds fallback rows", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [] })),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({
          associatedTools: ["Fallback Tool"],
          associatedToolIds: ["fallback-tool"],
        })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Components" }));
    expect(await screen.findByText("Fallback Tool")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Actions for Fallback Tool" }),
    ).not.toBeInTheDocument();
  });

  it.each([{ permissions: ["servers.use"] }, { permissions: ["tools.execute"] }])(
    "keeps Preview available and hides the live invocation toggle when missing a permission ($permissions)",
    async ({ permissions }) => {
      const user = userEvent.setup();
      authMock.permissions = permissions;
      mswServer.use(
        http.get("*/v1/virtual-servers/:id/tools", () =>
          HttpResponse.json({ tools: [makeTool()] }),
        ),
      );

      render(
        <VirtualServerDetailsPanel
          server={makeServer({ id: "virtual-server-1" })}
          error={null}
          open
          onClose={vi.fn()}
          onAddSources={vi.fn()}
        />,
      );

      await openToolTest(user, "Search issues");

      await user.type(screen.getByLabelText(/query/i), "cloudflare");
      expect(screen.getByRole("button", { name: "Preview" })).toBeEnabled();
      expect(screen.queryByRole("switch", { name: "Live invocation" })).not.toBeInTheDocument();
      expect(screen.queryByText("Live invocation")).not.toBeInTheDocument();
    },
  );
});

describe("VirtualServerDetailsPanel remove from server", () => {
  it("confirms, removes the component and refetches its list", async () => {
    const user = userEvent.setup();
    let tools = [makeTool()];
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools })),
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json({ resources: [] })),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
    );
    const onRemoveComponent = vi.fn(async () => {
      tools = [];
    });

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
        onRemoveComponent={onRemoveComponent}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Components" }));
    await user.click(await screen.findByRole("button", { name: "Actions for Search issues" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    expect(onRemoveComponent).toHaveBeenCalledWith("tools", "tool-search");
    await waitFor(() => expect(screen.queryByText("Search issues")).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open when removal fails", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [makeTool()] })),
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json({ resources: [] })),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
        onRemoveComponent={vi.fn().mockRejectedValue(new Error("nope"))}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Components" }));
    await user.click(await screen.findByRole("button", { name: "Actions for Search issues" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });
});

describe("VirtualServerDetailsPanel render variants", () => {
  beforeEach(() => {
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [] })),
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json({ resources: [] })),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
    );
  });

  it("localizes the components loading state", async () => {
    const user = userEvent.setup();
    localStorage.setItem("user-locale", "es-ES");
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", async () => {
        await delay("infinite");
        return HttpResponse.json({ tools: [] });
      }),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("tab", { name: "Componentes" }));
    expect(await screen.findByText("Cargando componentes...")).toBeInTheDocument();
    expect(screen.queryByText("Loading components...")).not.toBeInTheDocument();
  });

  it("shows the internal visibility label", async () => {
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ visibility: "public" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    expect(await screen.findByText("Internal")).toBeInTheDocument();
  });

  it("renders the visibility info popover trigger showing only the selected level", async () => {
    const user = userEvent.setup();
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ visibility: "public" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "About visibility levels" }));

    expect(
      await screen.findByText(
        "Visible to everyone signed into this platform. Not on the public internet.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Only you can see this/)).not.toBeInTheDocument();
  });

  it("shows the private visibility label", async () => {
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ visibility: "private" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    expect(await screen.findByText("Private")).toBeInTheDocument();
  });

  it("shows N/A when the server has no version", async () => {
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ version: undefined })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    expect(await screen.findByText("N/A")).toBeInTheDocument();
  });

  it("shows the inactive status for a disabled server", async () => {
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ enabled: false })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    expect(await screen.findByText("Inactive")).toBeInTheDocument();
  });

  it("shows an empty state when the server has no components", async () => {
    const user = userEvent.setup();
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "empty-server" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));
    expect(await screen.findByText(/No components found/i)).toBeInTheDocument();
  });

  it("closes when Escape is pressed", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={onClose}
        onAddSources={vi.fn()}
      />,
    );
    await screen.findByText(/^endpoint$/i);

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalled();
  });

  it("handles component responses returned as bare arrays", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json([{ id: "t1", name: "arr_tool", originalName: "arr_tool" }]),
      ),
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json([])),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json([])),
    );
    render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "arr-server" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));

    expect(await screen.findByText("arr_tool")).toBeInTheDocument();
  });

  it("ignores non-arrow keys on the component tabs", async () => {
    const user = userEvent.setup();
    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("tab", { name: "Components" }));
    const allTab = await screen.findByRole("tab", { name: "All" });
    allTab.focus();
    await user.keyboard("{Enter}");
    // A non-navigation key leaves the active tab unchanged.
    expect(allTab).toHaveAttribute("aria-selected", "true");
  });
});

describe("VirtualServerDetailsPanel test connection tab", () => {
  const HANDSHAKE_ENDPOINT = "*/v1/virtual-servers/:serverId/test-handshake";

  beforeEach(() => {
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [] })),
      http.get("*/v1/virtual-servers/:id/resources", () => HttpResponse.json({ resources: [] })),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
    );
  });

  it("renders the Try it and Components top-level tabs", async () => {
    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    expect(await screen.findByRole("tab", { name: "Components" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Try it" })).toBeInTheDocument();
  });

  it("switches to the test panel and shows the handshake form", async () => {
    const user = userEvent.setup();
    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));

    expect(screen.getByRole("button", { name: /^test connection$/i })).toBeInTheDocument();
    expect(screen.getByText(/run a test to open a mcp session/i)).toBeInTheDocument();
  });

  it("runs a handshake and displays a successful result", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.post(HANDSHAKE_ENDPOINT, () =>
        HttpResponse.json({
          success: true,
          latencyMs: 42,
          serverName: "Test MCP",
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));
    await user.click(screen.getByRole("button", { name: /^test connection$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^connection test$/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/latency: 42 ms/i)).toBeInTheDocument();
  });

  it("flags a component-count mismatch using the panel's own aggregated counts", async () => {
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({ tools: [{ id: "t1", name: "tool-1", originalName: "tool-1" }] }),
      ),
      http.post(HANDSHAKE_ENDPOINT, () =>
        HttpResponse.json({
          success: true,
          latencyMs: 10,
          componentCounts: { tools: 0 },
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));
    await user.click(screen.getByRole("button", { name: /^test connection$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^connection test$/i)).toBeInTheDocument();
    });
    expect(
      await screen.findByText(/counts don.t match the virtual server.s aggregate/i),
    ).toBeInTheDocument();
  });

  it("excludes disabled components from the aggregate used for the handshake comparison", async () => {
    // The drawer's own queries pass include_inactive=true, but the handshake's
    // component_counts only ever reflect enabled components — a disabled tool
    // must not count toward the aggregate or it would permanently mismatch.
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({
          tools: [
            { id: "t1", name: "tool-1", originalName: "tool-1", enabled: true },
            { id: "t2", name: "tool-2", originalName: "tool-2", enabled: false },
          ],
        }),
      ),
      http.post(HANDSHAKE_ENDPOINT, () =>
        HttpResponse.json({
          success: true,
          latencyMs: 10,
          componentCounts: { tools: 1 },
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));
    await user.click(screen.getByRole("button", { name: /^test connection$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^connection test$/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/counts don.t match/i)).not.toBeInTheDocument();
  });

  it("suppresses the mismatch banner when one component query fails", async () => {
    // If the resources query errors while tools succeeds, the aggregate must
    // not silently treat the failed query as a count of 0 — that would flag
    // a mismatch against a handshake that actually agrees.
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({ tools: [{ id: "t1", name: "tool-1", originalName: "tool-1" }] }),
      ),
      http.get("*/v1/virtual-servers/:id/resources", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
      http.post(HANDSHAKE_ENDPOINT, () =>
        HttpResponse.json({
          success: true,
          latencyMs: 10,
          componentCounts: { tools: 1, resources: 2 },
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer()}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));
    await user.click(screen.getByRole("button", { name: /^test connection$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^connection test$/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/counts don.t match/i)).not.toBeInTheDocument();
  });

  it("suppresses the mismatch banner when all component queries fail, even with a disabled component", async () => {
    // When every component query fails, the panel would otherwise fall back
    // to buildComponentItems(server), which carries no `enabled` field and
    // can't exclude disabled components from the aggregate.
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
      http.get("*/v1/virtual-servers/:id/resources", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
      http.get("*/v1/virtual-servers/:id/prompts", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 }),
      ),
      http.post(HANDSHAKE_ENDPOINT, () =>
        HttpResponse.json({
          success: true,
          latencyMs: 10,
          componentCounts: { tools: 1 },
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({
          associatedTools: ["tool-1", "tool-2"],
          associatedToolIds: ["t1", "t2"],
        })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));
    await user.click(screen.getByRole("button", { name: /^test connection$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^connection test$/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/counts don.t match/i)).not.toBeInTheDocument();
  });

  it("suppresses the mismatch banner while a component query is still loading", async () => {
    // Before all three queries have resolved, the aggregate must not stand
    // in as {0,0,0} and get compared against the handshake — that flags a
    // spurious mismatch during the loading window, which is longest when a
    // query hangs rather than erroring outright.
    const user = userEvent.setup();
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", async () => {
        await delay("infinite");
        return HttpResponse.json({ tools: [] });
      }),
      http.post(HANDSHAKE_ENDPOINT, () =>
        HttpResponse.json({
          success: true,
          latencyMs: 10,
          componentCounts: { tools: 1 },
        }),
      ),
    );

    render(
      <VirtualServerDetailsPanel
        server={makeServer({ associatedTools: ["tool-1"], associatedToolIds: ["t1"] })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Try it" }));
    await user.click(screen.getByRole("button", { name: /^test connection$/i }));

    await waitFor(() => {
      expect(screen.getByText(/^connection test$/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/counts don.t match/i)).not.toBeInTheDocument();
  });

  it("resets to the try-it tab when a new server is selected", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "s1" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("tab", { name: "Components" }));
    expect(await screen.findByRole("tab", { name: "All" })).toBeInTheDocument();

    // Simulate opening a different server — the panel resets to Try it.
    rerender(
      <VirtualServerDetailsPanel
        server={makeServer({ id: "s2" })}
        error={null}
        open
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Try it" })).toHaveAttribute("aria-selected", "true");
    });
  });
});

describe("virtual server resource testing", () => {
  const resource = {
    id: "resource-1",
    name: "Project document",
    title: "Project document",
    uri: "res://project/readme",
    enabled: true,
    gatewayId: "source-1",
  };
  const source = { id: "source-1", name: "Project MCP", enabled: true, reachable: true };

  function mockResources(resourceOverrides = {}, sourceOverrides = {}, sourceStatus = 200) {
    mswServer.use(
      http.get("*/v1/virtual-servers/:id/tools", () => HttpResponse.json({ tools: [] })),
      http.get("*/v1/virtual-servers/:id/resources", () =>
        HttpResponse.json({ resources: [{ ...resource, ...resourceOverrides }] }),
      ),
      http.get("*/v1/virtual-servers/:id/prompts", () => HttpResponse.json({ prompts: [] })),
      http.get("*/v1/mcp-servers", () =>
        HttpResponse.json(
          sourceStatus === 200
            ? { gateways: [{ ...source, ...sourceOverrides }] }
            : { detail: "Forbidden" },
          { status: sourceStatus },
        ),
      ),
    );
  }
  function panel(open = true, overrides: Partial<VirtualServer> = {}) {
    return (
      <VirtualServerDetailsPanel
        server={makeServer({ id: "vs-resource", ...overrides })}
        error={null}
        open={open}
        onClose={vi.fn()}
        onAddSources={vi.fn()}
      />
    );
  }
  async function openResourceMenu(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("tab", { name: "Components" }));
    await user.click(await screen.findByRole("button", { name: "Actions for Project document" }));
    return screen.getByRole("menuitem", { name: "Test" });
  }

  it("reads through the selected server, identifies the source, and preserves filters and focus on return", async () => {
    mockResources();
    const user = userEvent.setup();
    const requests: unknown[] = [];
    const unscopedRead = vi.spyOn(resourcesApi, "test");
    mswServer.use(
      http.post("*/api/rpc", async ({ request }) => {
        const body = (await request.json()) as { method: string; id: string };
        if (body.method !== "resources/read") return HttpResponse.json({ result: {} });
        requests.push(body);
        return HttpResponse.json({
          jsonrpc: "2.0",
          id: body.id,
          result: {
            contents: [
              { uri: resource.uri, mimeType: "text/plain", text: "Project README content" },
            ],
          },
        });
      }),
    );
    render(panel());
    await user.click(screen.getByRole("tab", { name: "Components" }));
    await user.click(screen.getByRole("tab", { name: "Resources" }));
    await user.click(await screen.findByRole("button", { name: "Actions for Project document" }));
    await user.click(screen.getByRole("menuitem", { name: "Test" }));
    expect(screen.getByRole("heading", { name: "Test resource" })).toHaveFocus();
    expect(
      screen.getByText("Test Project document by sending a read to its source."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Source: Project MCP")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Resources" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Read resource" }));
    expect(await screen.findByText("Project README content")).toBeInTheDocument();
    expect(screen.queryByText(/^Source:/)).not.toBeInTheDocument();
    expect(requests).toEqual([
      {
        jsonrpc: "2.0",
        id: expect.any(String),
        method: "resources/read",
        params: { uri: resource.uri, server_id: "vs-resource" },
      },
    ]);
    expect(unscopedRead).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Clear selected resource and return to components" }),
    );
    expect(screen.getByRole("tab", { name: "Resources" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Actions for Project document" })).toHaveFocus();
  });

  it.each([
    {
      permissions: ["servers.use"],
      resource: {},
      source: {},
      reason: "Reading requires resources.read.",
    },
    {
      permissions: ["resources.read"],
      resource: {},
      source: {},
      reason: "Reading through a server requires servers.use.",
    },
    {
      permissions: ["*"],
      resource: { enabled: false },
      source: {},
      reason: "This resource is disabled.",
    },
    {
      permissions: ["*"],
      resource: {},
      source: { enabled: false },
      reason: "The source is disabled.",
    },
    {
      permissions: ["*"],
      resource: {},
      source: { reachable: false },
      reason: "The source is unreachable.",
    },
    {
      permissions: ["*"],
      resource: { gatewayId: " " },
      source: {},
      reason: "Resource or source details are unavailable.",
    },
  ])(
    "blocks unavailable resources with a reason: $reason",
    async ({ permissions, resource: overrides, source: sourceOverrides, reason }) => {
      authMock.permissions = permissions;
      mockResources(overrides, sourceOverrides);
      const read = vi.spyOn(resourcesApi, "readThroughServer");
      render(panel());
      const action = await openResourceMenu(userEvent.setup());
      expect(action).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText(reason)).toBeInTheDocument();
      expect(action).toHaveAccessibleDescription(reason);
      expect(action).toHaveAttribute("title", reason);
      expect(read).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      loading: true,
      error: false,
      enabled: true,
      reason: "Checking access and source availability…",
    },
    { loading: false, error: true, enabled: true, reason: "Cannot verify your permissions." },
    { loading: false, error: false, enabled: false, reason: "This virtual server is disabled." },
  ])(
    "blocks reading when access cannot be confirmed: $reason",
    async ({ loading, error, enabled, reason }) => {
      authMock.permissionsLoading = loading;
      authMock.permissionsError = error;
      mockResources();
      render(panel(true, { enabled }));
      const action = await openResourceMenu(userEvent.setup());
      expect(action).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText(reason)).toBeInTheDocument();
    },
  );

  it("distinguishes a source load failure from missing metadata", async () => {
    mockResources({}, {}, 403);
    render(panel());
    const action = await openResourceMenu(userEvent.setup());
    await screen.findByText("Sources could not be loaded.");
    expect(action).toHaveAttribute("aria-disabled", "true");
    expect(action).toHaveAccessibleDescription("Sources could not be loaded.");
    expect(
      screen.queryByText("Resource or source details are unavailable."),
    ).not.toBeInTheDocument();
  });

  it("keeps metadata errors for a source absent from a successful response", async () => {
    mockResources({}, { id: "other-source" });
    render(panel());
    const action = await openResourceMenu(userEvent.setup());
    await screen.findByText("Resource or source details are unavailable.");
    expect(action).toHaveAttribute("aria-disabled", "true");
  });

  it("loads all sources so resources beyond the first 100 remain testable", async () => {
    mockResources();
    const sources = [
      ...Array.from({ length: 100 }, (_, index) => ({ ...source, id: `other-${index}` })),
      source,
    ];
    let requestedLimit: string | null = null;
    mswServer.use(
      http.get("*/v1/mcp-servers", ({ request }) => {
        requestedLimit = new URL(request.url).searchParams.get("limit");
        const limit = Number(requestedLimit);
        return HttpResponse.json({ gateways: limit === 0 ? sources : sources.slice(0, limit) });
      }),
    );
    render(panel());
    const action = await openResourceMenu(userEvent.setup());
    await waitFor(() => expect(action).not.toHaveAttribute("aria-disabled"));
    expect(requestedLimit).toBe("0");
  });

  it("supports local resources and requires all URI template inputs", async () => {
    mockResources({ gatewayId: null, uriTemplate: "res://projects/{project}" });
    const read = vi.spyOn(resourcesApi, "readThroughServer");
    read.mockResolvedValue({
      content: { text: "template content" },
      contents: [{ text: "template content" }],
      status: 200,
    });
    const user = userEvent.setup();
    render(panel());
    await user.click(await openResourceMenu(user));
    expect(
      screen.queryByText("Test Project document by sending a read to its source."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Read resource" })).toBeDisabled();
    await user.type(screen.getByLabelText(/project/i), "example");
    await user.click(screen.getByRole("button", { name: "Read resource" }));
    await waitFor(() =>
      expect(read).toHaveBeenCalledWith(
        "vs-resource",
        "res://projects/example",
        expect.any(Object),
      ),
    );
  });

  it.each(["close", "back", "server switch"])(
    "aborts a pending resource read on %s",
    async (exit) => {
      mockResources();
      let signal: AbortSignal | undefined;
      const read = vi
        .spyOn(resourcesApi, "readThroughServer")
        .mockImplementation((_id, _uri, options) => {
          signal = options?.signal;
          return new Promise(() => {});
        });
      const user = userEvent.setup();
      const { rerender } = render(panel());
      await user.click(await openResourceMenu(user));
      await user.click(screen.getByRole("button", { name: "Read resource" }));
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      if (exit === "close") rerender(panel(false));
      else if (exit === "server switch") rerender(panel(true, { id: "vs-other" }));
      else
        await user.click(
          screen.getByRole("button", { name: "Clear selected resource and return to components" }),
        );
      await waitFor(() => expect(signal?.aborted).toBe(true));
    },
  );
});
