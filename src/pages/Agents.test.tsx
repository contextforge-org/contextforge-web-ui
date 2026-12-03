import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const mockHasPermission = vi.fn((_perm: string) => true);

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
  }),
}));

import { toast } from "sonner";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { Agents } from "./Agents";
import { renderWithProviders } from "@/test/test-utils";
import type { A2AAgentRead } from "@/generated/types";

type Agent = NonNullable<A2AAgentRead>;

function createMockAgent(id: number, overrides: Partial<Agent> = {}): Agent {
  return {
    id: `agent-${id}`,
    name: `Agent ${id}`,
    slug: `agent-${id}`,
    description: `Description for agent ${id}`,
    endpointUrl: `http://localhost/agents/${id}`,
    agentType: "generic",
    protocolVersion: "1.0",
    capabilities: {},
    config: {},
    enabled: true,
    reachable: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastInteraction: null,
    tags: [],
    ...overrides,
  };
}

describe("Agents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHasPermission.mockImplementation((perm) => perm !== "a2a.create");
  });

  it("opens the Connect agent form when openForm=true is in the URL", async () => {
    mockHasPermission.mockImplementation(() => true);
    window.history.pushState({}, "", "/app/agents?openForm=true");
    try {
      renderWithProviders(<Agents />);

      expect(await screen.findByRole("heading", { name: "Connect agent" })).toBeInTheDocument();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("ignores openForm=true without a2a.create", async () => {
    window.history.pushState({}, "", "/app/agents?openForm=true");
    try {
      renderWithProviders(<Agents />);

      expect(await screen.findByRole("heading", { name: "Agents" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Connect agent" })).not.toBeInTheDocument();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("renders loading state initially", async () => {
    let resolveRequest: () => void;
    const requestGate = new Promise<void>((resolve) => {
      resolveRequest = resolve;
    });

    server.use(
      http.get("/api/v1/a2a", async () => {
        await requestGate;
        return HttpResponse.json([]);
      }),
    );

    renderWithProviders(<Agents />);

    const status = screen.getByRole("status");
    expect(status).toBeInTheDocument();
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Loading agents, please wait...")).toBeInTheDocument();

    resolveRequest!();
    await waitFor(() => {
      expect(screen.getByText("No agents yet")).toBeInTheDocument();
    });
  });

  it("displays error message when the API call fails", async () => {
    server.use(
      http.get("/api/v1/a2a", () =>
        HttpResponse.json({ detail: "Failed to fetch agents" }, { status: 500 }),
      ),
    );

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByText("Error loading agents")).toBeInTheDocument();
  });

  it("shows an empty state when there are no agents", async () => {
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json([])));

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByText("No agents yet")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Agents will appear here once they're registered with the server."),
    ).toBeInTheDocument();
    expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(0);
  });

  it("renders a card per agent with its name, and not its description", async () => {
    const mockAgents = [createMockAgent(1), createMockAgent(2)];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByText("Agent 1")).toBeInTheDocument();
    });
    expect(screen.getByText("Agent 2")).toBeInTheDocument();
    // The description is for the details panel; the card stays compact.
    expect(screen.queryByText("Description for agent 1")).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(2);
  });

  it("shows an active status indicator when the agent is enabled and reachable", async () => {
    const mockAgents = [createMockAgent(1, { enabled: true, reachable: true })];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    expect(await screen.findByRole("img", { name: "Active" })).toBeInTheDocument();
  });

  it("shows an inactive status indicator when the agent is disabled or unreachable", async () => {
    const mockAgents = [createMockAgent(1, { enabled: false, reachable: true })];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    expect(await screen.findByRole("img", { name: "Inactive" })).toBeInTheDocument();
  });

  it("renders a chip per skill with a skills count, and no tag chips", async () => {
    const mockAgents = [
      createMockAgent(1, {
        tags: [{ id: "billing", label: "billing" }],
        capabilities: {
          skills: [
            { id: "echo", name: "Echo" },
            { id: "route", name: "Route" },
          ],
        },
      }),
    ];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("Echo")).toBeInTheDocument();
    expect(screen.getByText("Route")).toBeInTheDocument();
    expect(screen.getByText("2 skills")).toBeInTheDocument();
    expect(screen.queryByText("billing")).not.toBeInTheDocument();
  });

  it("falls back to the tags, without a skills count, when the agent lists no skills", async () => {
    const mockAgents = [
      createMockAgent(1, {
        tags: [
          { id: "billing", label: "billing" },
          { id: "ops", label: "ops" },
        ],
      }),
    ];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("billing")).toBeInTheDocument();
    expect(screen.getByText("ops")).toBeInTheDocument();
    expect(screen.queryByText(/skills?$/)).not.toBeInTheDocument();
  });

  it("uses the singular for a single skill", async () => {
    const mockAgents = [createMockAgent(1, { capabilities: { skills: [{ name: "Echo" }] } })];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("1 skill")).toBeInTheDocument();
  });

  it("reads skills from the top-level list when the API provides it", async () => {
    const agent = {
      ...createMockAgent(1),
      skills: [{ id: "echo", name: "Echo", description: "d", tags: [] }],
    };
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json([agent])));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("Echo")).toBeInTheDocument();
    expect(screen.getByText("1 skill")).toBeInTheDocument();
  });

  it("caps visible skills at 8 and shows a +N overflow chip", async () => {
    const mockAgents = [
      createMockAgent(1, {
        capabilities: {
          skills: Array.from({ length: 10 }, (_, i) => ({ name: `skill-${i + 1}` })),
        },
      }),
    ];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("skill-1")).toBeInTheDocument();
    expect(screen.getByText("skill-8")).toBeInTheDocument();
    expect(screen.queryByText("skill-9")).not.toBeInTheDocument();
    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(screen.getByText("10 skills")).toBeInTheDocument();
  });

  it("shows no skills count or chips for an agent without skills", async () => {
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("Agent 1")).toBeInTheDocument();
    expect(screen.queryByText(/skills?$/)).not.toBeInTheDocument();
  });

  it("renders when tags and capabilities are omitted entirely", async () => {
    const agent = createMockAgent(1);
    delete (agent as Partial<Agent>).tags;
    delete (agent as Partial<Agent>).capabilities;
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json([agent])));

    renderWithProviders(<Agents />);

    expect(await screen.findByText("Agent 1")).toBeInTheDocument();
  });

  it("ignores null entries returned by the API", async () => {
    const mockAgents: (Agent | null)[] = [createMockAgent(1), null];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByText("Agent 1")).toBeInTheDocument();
    });
    expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(1);
  });

  it("treats a non-array response as an empty list instead of crashing", async () => {
    // The shape a broken/legacy backend response would take — guards the
    // Array.isArray fallback rather than assuming `data` is always an array.
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json({ agents: [] })));

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByText("No agents yet")).toBeInTheDocument();
    });
  });

  it("requests the list with include_inactive=true so disabled agents stay listed", async () => {
    let requestedUrl: URL | undefined;
    server.use(
      http.get("/api/v1/a2a", ({ request }) => {
        requestedUrl = new URL(request.url);
        return HttpResponse.json([]);
      }),
    );

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByText("No agents yet")).toBeInTheDocument();
    });
    expect(requestedUrl?.searchParams.get("include_inactive")).toBe("true");
    expect(requestedUrl?.searchParams.get("limit")).toBe("0");
  });

  it("uses correct grid layout classes", async () => {
    const mockAgents = [createMockAgent(1)];
    server.use(http.get("/api/v1/a2a", () => HttpResponse.json(mockAgents)));

    renderWithProviders(<Agents />);

    await waitFor(() => {
      expect(screen.getByText("Agent 1")).toBeInTheDocument();
    });

    const gridContainer = screen.getByText("Agent 1").closest('[data-slot="card"]')?.parentElement;
    expect(gridContainer).toBeInTheDocument();
    expect(gridContainer).toHaveClass("grid");
    expect(gridContainer).toHaveClass("grid-cols-1");
    expect(gridContainer).toHaveClass("lg:grid-cols-2");
    expect(gridContainer).toHaveClass("2xl:grid-cols-3");
  });
  describe("details panel", () => {
    function useAgentOne(extra: Array<ReturnType<typeof http.put>> = []) {
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])),
        http.get("/api/v1/a2a/agent-1", () => HttpResponse.json(createMockAgent(1))),
        http.get("/api/v1/a2a/agent-1/card", () => HttpResponse.json({ name: "Agent 1" })),
        ...extra,
      );
    }

    async function openPanel() {
      renderWithProviders(<Agents />);
      await userEvent.click(await screen.findByRole("button", { name: "Actions for Agent 1" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "View details" }));
      return screen.findByRole("region", { name: "Agent 1" });
    }

    it("opens the details panel from the View details menu item", async () => {
      useAgentOne();

      const panel = await openPanel();

      expect(within(panel).getByText("Agent details")).toBeInTheDocument();
      expect(within(panel).getByText("Description for agent 1")).toBeInTheDocument();
    });

    it("does not show the previous agent's details while the next one loads", async () => {
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1), createMockAgent(2)])),
        http.get("/api/v1/a2a/agent-1", () => HttpResponse.json(createMockAgent(1))),
        http.get("/api/v1/a2a/agent-1/card", () => HttpResponse.json({ name: "Agent 1" })),
        http.get("/api/v1/a2a/agent-2", () =>
          HttpResponse.json({ detail: "boom" }, { status: 500 }),
        ),
        http.get("/api/v1/a2a/agent-2/card", () => HttpResponse.json({ name: "Agent 2" })),
      );
      renderWithProviders(<Agents />);

      await userEvent.click(await screen.findByRole("button", { name: "Actions for Agent 1" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "View details" }));
      const first = await screen.findByRole("region", { name: "Agent 1" });
      expect(await within(first).findByText("Description for agent 1")).toBeInTheDocument();
      await userEvent.keyboard("{Escape}");

      await userEvent.click(screen.getByRole("button", { name: "Actions for Agent 2" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "View details" }));
      const second = await screen.findByRole("region", { name: "Agent 2" });

      expect(
        await within(second).findByText("Couldn't load the agent details."),
      ).toBeInTheDocument();
      expect(within(second).queryByText("Description for agent 1")).not.toBeInTheDocument();
    });

    it("returns focus to the Actions button when the panel closes", async () => {
      useAgentOne();

      await openPanel();
      await userEvent.keyboard("{Escape}");

      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Actions for Agent 1" })).toHaveFocus(),
      );
    });

    it("does nothing when the card itself is clicked", async () => {
      useAgentOne();
      renderWithProviders(<Agents />);

      await userEvent.click(await screen.findByText("Agent 1"));

      expect(screen.queryByText("Agent details")).not.toBeInTheDocument();
    });

    it("does not open the panel when Disable or Delete is chosen", async () => {
      useAgentOne();
      renderWithProviders(<Agents />);

      await userEvent.click(await screen.findByRole("button", { name: "Actions for Agent 1" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(screen.queryByText("Agent details")).not.toBeInTheDocument();
    });

    it("adds a tag from the panel and shows it", async () => {
      let body: unknown;
      useAgentOne([
        http.put("/api/v1/a2a/agent-1", async ({ request }) => {
          body = await request.json();
          return HttpResponse.json(createMockAgent(1, { tags: [{ label: "fresh" }] }));
        }),
      ]);

      const panel = await openPanel();
      await userEvent.click(within(panel).getByRole("button", { name: "Add tags" }));
      await userEvent.type(
        within(panel).getByRole("textbox", { name: "Add tags" }),
        "fresh{Enter}",
      );

      expect(await within(panel).findByText("fresh")).toBeInTheDocument();
      expect(body).toEqual({ tags: ["fresh"] });
    });

    it("reports a failed tag save and keeps the editor open", async () => {
      useAgentOne([
        http.put("/api/v1/a2a/agent-1", () =>
          HttpResponse.json({ detail: "Nope" }, { status: 422 }),
        ),
      ]);

      const panel = await openPanel();
      await userEvent.click(within(panel).getByRole("button", { name: "Add tags" }));
      await userEvent.type(
        within(panel).getByRole("textbox", { name: "Add tags" }),
        "fresh{Enter}",
      );

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(within(panel).getByRole("textbox", { name: "Add tags" })).toHaveValue("fresh");
    });
  });

  describe("connect agent card", () => {
    it("shows only the Connect agent card when nothing is connected and the user can create", async () => {
      mockHasPermission.mockImplementation(() => true);
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([])));

      renderWithProviders(<Agents />);

      expect(await screen.findByText("Connect agent")).toBeInTheDocument();
      expect(screen.getByText("Connect an agent over the A2A protocol")).toBeInTheDocument();
      expect(screen.queryByText("No agents yet")).not.toBeInTheDocument();
    });

    it("lists the Connect agent card ahead of existing agents", async () => {
      mockHasPermission.mockImplementation(() => true);
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);

      const connect = await screen.findByText("Connect agent");
      const agent = screen.getByText("Agent 1");
      expect(
        connect.compareDocumentPosition(agent) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });

    it("opens the connect form from the card, and Cancel returns to the list", async () => {
      mockHasPermission.mockImplementation(() => true);
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));
      const user = userEvent.setup();

      renderWithProviders(<Agents />);
      await user.click(await screen.findByRole("button", { name: /Connect agent/ }));

      expect(
        await screen.findByPlaceholderText("Add URL for a running agent..."),
      ).toBeInTheDocument();
      expect(screen.queryByText("Agent 1")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Cancel" }));

      expect(await screen.findByText("Agent 1")).toBeInTheDocument();
    });

    it("registers an agent from its card and shows it in the refreshed list", async () => {
      mockHasPermission.mockImplementation(() => true);
      let registered = false;
      server.use(
        http.get("/api/v1/a2a", () =>
          HttpResponse.json(registered ? [createMockAgent(1, { name: "Visual Router" })] : []),
        ),
        http.post("/api/v1/a2a/fetch-card", () =>
          HttpResponse.json({
            found: true,
            outcome: "found",
            detectedVersion: "1.0",
            card: { name: "Visual Router", skills: [] },
            suggestedAgent: {
              name: "Visual Router",
              endpoint_url: "https://agent.example.com/rpc",
              protocol_version: "1.0",
            },
            warnings: [],
          }),
        ),
        http.post("/api/v1/a2a", () => {
          registered = true;
          return HttpResponse.json({ id: "agent-1", name: "Visual Router" }, { status: 201 });
        }),
      );
      const user = userEvent.setup();

      renderWithProviders(<Agents />);
      await user.click(await screen.findByRole("button", { name: /Connect agent/ }));
      await user.type(
        await screen.findByPlaceholderText("Add URL for a running agent..."),
        "https://agent.example.com",
      );
      await user.click(screen.getByRole("button", { name: "Continue" }));
      // The card needs no credentials, so the next page only sets visibility.
      await user.click(await screen.findByRole("button", { name: "Continue" }));
      await user.click(await screen.findByRole("button", { name: "Connect" }));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Connected Visual Router"));
      expect(await screen.findByRole("img", { name: "Active" })).toBeInTheDocument();
      expect(screen.getByText("Visual Router")).toBeInTheDocument();
    });

    it("hides the Connect agent card without a2a.create", async () => {
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);

      await screen.findByText("Agent 1");
      expect(screen.queryByText("Connect agent")).not.toBeInTheDocument();
    });
  });

  describe("actions", () => {
    async function openMenu(name: string) {
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
      return user;
    }

    it("keeps the row's tags when the state response carries older ones", async () => {
      const agent = createMockAgent(1, { tags: [{ label: "kept" }] });
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([agent])),
        http.post("/api/v1/a2a/:id/state", () =>
          HttpResponse.json({ ...agent, enabled: false, tags: [] }),
        ),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Disable" }));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Disabled Agent 1"));
      expect(screen.getByText("kept")).toBeInTheDocument();
    });

    it("disables an enabled agent and reflects the new state", async () => {
      const agent = createMockAgent(1, { enabled: true });
      let requestedUrl = "";
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([agent])),
        http.post("/api/v1/a2a/:id/state", ({ request }) => {
          requestedUrl = request.url;
          return HttpResponse.json({ ...agent, enabled: false });
        }),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Disable" }));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Disabled Agent 1"));
      expect(new URL(requestedUrl).searchParams.get("activate")).toBe("false");
      expect(screen.getByRole("img", { name: "Inactive" })).toBeInTheDocument();
    });

    it("reverts the optimistic toggle and reports an error when the request fails", async () => {
      const agent = createMockAgent(1, { enabled: true });
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([agent])),
        http.post("/api/v1/a2a/:id/state", () =>
          HttpResponse.json({ detail: "boom" }, { status: 500 }),
        ),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Disable" }));

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(screen.getByRole("img", { name: "Active" })).toBeInTheDocument();
    });

    it("asks for confirmation before deleting, then removes the agent", async () => {
      const agent = createMockAgent(1);
      let deleted = false;
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json(deleted ? [] : [agent])),
        http.delete("/api/v1/a2a/:id", () => {
          deleted = true;
          return new HttpResponse(null, { status: 204 });
        }),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Delete" }));

      expect(deleted).toBe(false);
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deleted Agent 1"));
      expect(screen.queryByText("Agent 1")).not.toBeInTheDocument();
    });

    it("keeps the agent when the delete confirmation is cancelled", async () => {
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
      const dialog = await screen.findByRole("alertdialog");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(screen.getByText("Agent 1")).toBeInTheDocument();
    });

    it("offers Edit in the card menu", async () => {
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);
      await openMenu("Agent 1");

      expect(await screen.findByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
    });

    it("hides Edit without a2a.update", async () => {
      mockHasPermission.mockImplementation((perm) => perm === "a2a.delete");
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);
      await openMenu("Agent 1");

      expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Edit" })).not.toBeInTheDocument();
    });

    it("edits an agent, sends only what changed and shows the new name in the list", async () => {
      // The gateway holds the agent, so the refetch after saving returns what was saved.
      let stored = createMockAgent(1);
      const bodies: unknown[] = [];
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([stored])),
        http.put("/api/v1/a2a/:id", async ({ request }) => {
          const body = (await request.json()) as Record<string, unknown>;
          bodies.push(body);
          stored = { ...stored, ...body } as typeof stored;
          return HttpResponse.json(stored);
        }),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Edit" }));

      const name = await screen.findByPlaceholderText("Add an agent name");
      expect(name).toHaveValue("Agent 1");
      await user.clear(name);
      await user.type(name, "Renamed");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Saved Renamed."));
      expect(bodies).toEqual([{ name: "Renamed" }]);
      expect(await screen.findByText("Renamed")).toBeInTheDocument();
      expect(screen.queryByPlaceholderText("Add an agent name")).not.toBeInTheDocument();
    });

    it("starts the edit form from a fresh read of the agent, not the older list entry", async () => {
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])),
        http.get("/api/v1/a2a/:id", () =>
          HttpResponse.json({ ...createMockAgent(1), name: "Agent 1 (changed elsewhere)" }),
        ),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Edit" }));

      expect(await screen.findByPlaceholderText("Add an agent name")).toHaveValue(
        "Agent 1 (changed elsewhere)",
      );
    });

    it("falls back to the list entry when the fresh read fails", async () => {
      server.use(
        http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])),
        http.get("/api/v1/a2a/:id", () => new HttpResponse(null, { status: 500 })),
      );

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Edit" }));

      expect(await screen.findByPlaceholderText("Add an agent name")).toHaveValue("Agent 1");
    });

    it("returns to the list without saving when the edit is cancelled", async () => {
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);
      const user = await openMenu("Agent 1");
      await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
      await user.click(await screen.findByRole("button", { name: "Cancel" }));

      expect(await screen.findByText("Agent 1")).toBeInTheDocument();
      expect(screen.queryByPlaceholderText("Add an agent name")).not.toBeInTheDocument();
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("hides each action the user lacks permission for", async () => {
      mockHasPermission.mockImplementation((perm) => perm === "a2a.update");
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);
      await openMenu("Agent 1");

      expect(await screen.findByRole("menuitem", { name: "Disable" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
    });

    it("offers only View details without update or delete permission", async () => {
      mockHasPermission.mockImplementation(() => false);
      server.use(http.get("/api/v1/a2a", () => HttpResponse.json([createMockAgent(1)])));

      renderWithProviders(<Agents />);
      await openMenu("Agent 1");

      expect(await screen.findByRole("menuitem", { name: "View details" })).toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Disable" })).not.toBeInTheDocument();
      expect(screen.queryByRole("menuitem", { name: "Delete" })).not.toBeInTheDocument();
    });
  });
});
