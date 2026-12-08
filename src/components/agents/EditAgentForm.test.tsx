import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/auth/AuthContext", () => ({
  useAuthContext: () => ({
    user: { email: "test@example.com", is_admin: true, is_active: true },
    isAuthenticated: true,
    isLoading: false,
    selectedTeamId: null,
    login: vi.fn(),
    logout: vi.fn(),
    setSelectedTeamId: vi.fn(),
    hasPermission: () => true,
    permissionsLoading: false,
  }),
}));

import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { renderWithProviders } from "@/test/test-utils";
import { EditAgentForm } from "./EditAgentForm";
import type { Agent } from "@/types/agent";

const NAME_PLACEHOLDER = "Add an agent name";
const ENDPOINT_PLACEHOLDER = "https://agents.example.com/a2a";

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "agent-1",
    name: "Alpha",
    slug: "alpha",
    description: "Answers questions",
    endpointUrl: "https://agent.example.com/a2a",
    agentType: "generic",
    protocolVersion: "1.0",
    capabilities: { streaming: true },
    config: {},
    enabled: true,
    reachable: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    lastInteraction: null,
    tags: [{ label: "support" }],
    visibility: "public",
    authType: null,
    ...overrides,
  } as Agent;
}

/** Captures the body of the `PUT` the form sends, and answers with the agent as stored. */
function mockUpdate(agent: Agent, respond?: (body: Record<string, unknown>) => Response) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  server.use(
    http.put("/api/v1/a2a/:id", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      calls.push({ url: new URL(request.url).pathname, body });
      return respond ? respond(body) : HttpResponse.json({ ...agent, ...body });
    }),
  );
  return calls;
}

function renderForm(agent: Agent, handlers: { onSaved?: () => void; onCancel?: () => void } = {}) {
  const onSaved = handlers.onSaved ?? vi.fn();
  const onCancel = handlers.onCancel ?? vi.fn();
  renderWithProviders(<EditAgentForm agent={agent} onSaved={onSaved} onCancel={onCancel} />);
  return { onSaved, onCancel, user: userEvent.setup() };
}

describe("EditAgentForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts from the agent's current values", () => {
    renderForm(makeAgent());

    expect(screen.getByRole("heading", { name: "Edit Alpha" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(NAME_PLACEHOLDER)).toHaveValue("Alpha");
    expect(screen.getByPlaceholderText(ENDPOINT_PLACEHOLDER)).toHaveValue(
      "https://agent.example.com/a2a",
    );
    expect(screen.getByText("Answers questions")).toBeInTheDocument();
    expect(screen.getByText("support")).toBeInTheDocument();
  });

  it("sends only the fields that changed", async () => {
    const agent = makeAgent();
    const calls = mockUpdate(agent);
    const { user, onSaved } = renderForm(agent);

    const name = screen.getByPlaceholderText(NAME_PLACEHOLDER);
    await user.clear(name);
    await user.type(name, "Beta");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/v1/a2a/agent-1");
    expect(calls[0].body).toEqual({ name: "Beta" });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: "Beta" }));
  });

  it("does not call the gateway when nothing was touched", async () => {
    const calls = mockUpdate(makeAgent());
    const { user, onSaved } = renderForm(makeAgent());

    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
    expect(calls).toHaveLength(0);
  });

  it("shows the protocol binding as read-only, with a note on why it cannot change", async () => {
    const { user } = renderForm(makeAgent({ protocolBinding: "jsonrpc" }));

    expect(screen.getByText("JSON-RPC")).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "JSON-RPC" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "HTTP+JSON" })).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /More information about Protocol binding/ }),
    );
    expect(await screen.findByText("HTTP+JSON is not available")).toBeInTheDocument();
    expect(screen.getByText("Protocol binding")).not.toHaveTextContent("(required)");
    expect(screen.queryByText(/JSON-RPC is recommended/)).not.toBeInTheDocument();
  });

  it("warns that moving an HTTP+JSON agent to JSON-RPC cannot be undone", () => {
    renderForm(makeAgent({ protocolBinding: "http_json" }));

    expect(
      screen.getByText(
        "JSON-RPC is recommended. This cannot be changed back after saving changes.",
      ),
    ).toBeInTheDocument();
  });

  it("lets an agent already on HTTP+JSON switch to JSON-RPC and back", async () => {
    const agent = makeAgent({ protocolBinding: "http_json" });
    const { user } = renderForm(agent);

    expect(screen.getByText("Protocol binding")).toHaveTextContent("(required)");
    expect(screen.getByRole("radio", { name: "HTTP+JSON" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: /More information about Protocol binding/ }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "JSON-RPC" }));
    await user.click(screen.getByRole("radio", { name: "HTTP+JSON" }));
    expect(screen.getByRole("radio", { name: "HTTP+JSON" })).toBeChecked();
  });

  it("selects an agent's stored HTTP+JSON binding", () => {
    renderForm(makeAgent({ protocolBinding: "http_json" }));
    expect(screen.getByRole("radio", { name: "HTTP+JSON" })).toBeChecked();
  });

  it("preselects JSON-RPC for an agent with no binding and a generic type, and leaves it alone", async () => {
    const calls = mockUpdate(makeAgent({ protocolBinding: null }));
    const { user, onSaved } = renderForm(makeAgent({ protocolBinding: null }));

    expect(screen.getByText("JSON-RPC")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
    expect(calls).toHaveLength(0);
  });

  it("preselects what the gateway resolves for an agent with a custom type", () => {
    renderForm(makeAgent({ protocolBinding: null, agentType: "custom" }));
    expect(screen.getByRole("radio", { name: "HTTP+JSON" })).toBeChecked();
  });

  it("treats a trailing slash as JSON-RPC, as the gateway does", () => {
    renderForm(
      makeAgent({
        protocolBinding: null,
        agentType: "custom",
        endpointUrl: "https://agent.example.com/a2a/",
      }),
    );
    expect(screen.getByText("JSON-RPC")).toBeInTheDocument();
  });

  it("lets an agent with no binding be set to JSON-RPC on purpose", async () => {
    const agent = makeAgent({ protocolBinding: null, agentType: "custom" });
    const calls = mockUpdate(agent);
    const { user, onSaved } = renderForm(agent);

    await user.click(screen.getByRole("radio", { name: "JSON-RPC" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls[0].body).toEqual({ protocol_binding: "jsonrpc" });
  });

  it("never sends capabilities or skills", async () => {
    const agent = makeAgent();
    const calls = mockUpdate(agent);
    const { user, onSaved } = renderForm(agent);

    const endpoint = screen.getByPlaceholderText(ENDPOINT_PLACEHOLDER);
    await user.clear(endpoint);
    await user.type(endpoint, "https://other.example.com/a2a");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(calls[0].body).toEqual({ endpoint_url: "https://other.example.com/a2a" });
    expect(calls[0].body).not.toHaveProperty("capabilities");
    expect(calls[0].body).not.toHaveProperty("skills");
  });

  it("asks for a name and a valid endpoint before sending anything", async () => {
    const calls = mockUpdate(makeAgent());
    const { user, onSaved } = renderForm(makeAgent());

    await user.clear(screen.getByPlaceholderText(NAME_PLACEHOLDER));
    const endpoint = screen.getByPlaceholderText(ENDPOINT_PLACEHOLDER);
    await user.clear(endpoint);
    await user.type(endpoint, "not a url");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Enter a name for the agent.")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid http or https endpoint URL.")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("shows a name conflict from the gateway on the name field and stays open", async () => {
    const agent = makeAgent();
    mockUpdate(agent, () =>
      HttpResponse.json(
        { detail: "Public A2A Agent already exists with name: beta" },
        { status: 409 },
      ),
    );
    const { user, onSaved } = renderForm(agent);

    const name = screen.getByPlaceholderText(NAME_PLACEHOLDER);
    await user.clear(name);
    await user.type(name, "Beta");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("Public A2A Agent already exists with name: beta"),
    ).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(NAME_PLACEHOLDER)).toHaveValue("Beta");
  });

  it("reports any other failure above the buttons", async () => {
    const agent = makeAgent();
    mockUpdate(agent, () => HttpResponse.json({}, { status: 500 }));
    const { user } = renderForm(agent);

    const endpoint = screen.getByPlaceholderText(ENDPOINT_PLACEHOLDER);
    await user.clear(endpoint);
    await user.type(endpoint, "https://other.example.com/a2a");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The agent could not be saved.");
  });

  it("calls Cancel without saving", async () => {
    const calls = mockUpdate(makeAgent());
    const { user, onCancel } = renderForm(makeAgent());

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
  });

  describe("credentials", () => {
    it("never shows a stored credential, and keeps it by default", async () => {
      // The gateway masks these on read; whatever it returns must not reach the page.
      const agent = makeAgent({
        authType: "bearer",
        authToken: "*****", // pragma: allowlist secret
      });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      expect(screen.getByText("A bearer token is stored for this agent.")).toBeInTheDocument();
      expect(screen.queryByDisplayValue("*****")).not.toBeInTheDocument();

      const name = screen.getByPlaceholderText(NAME_PLACEHOLDER);
      await user.clear(name);
      await user.type(name, "Beta");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(Object.keys(calls[0].body)).toEqual(["name"]);
    });

    it("titles the section Authentication type, once, whether or not credentials are being changed", async () => {
      const { user } = renderForm(makeAgent({ authType: "bearer" }));

      expect(screen.getAllByText("Authentication type")).toHaveLength(1);
      expect(screen.queryByText("Authentication")).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Replace token" }));

      expect(screen.getAllByText("Authentication type")).toHaveLength(1);
      expect(screen.queryByText("Authentication")).not.toBeInTheDocument();
    });

    it("says an agent without a credential has no authentication", () => {
      renderForm(makeAgent({ authType: null }));
      expect(screen.getByText("This agent has no authentication.")).toBeInTheDocument();
    });

    it("shows the credential tabs with the stored type selected, and the stored message", () => {
      renderForm(makeAgent({ authType: "basic" }));

      expect(screen.getByRole("radio", { name: "Basic", checked: true })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Bearer token" })).toBeInTheDocument();
      expect(screen.getByText("Basic credentials are stored for this agent.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Replace credentials" })).toBeInTheDocument();
      expect(screen.queryByPlaceholderText("Add username...")).not.toBeInTheDocument();
    });

    it("sets Cancel beside the basic credential fields", async () => {
      const { user } = renderForm(makeAgent({ authType: "basic" }));

      await user.click(screen.getByRole("button", { name: "Replace credentials" }));

      const username = screen.getByPlaceholderText("Add username...");
      const cancel = screen.getAllByRole("button", { name: "Cancel" })[0];
      expect(cancel.closest("div.items-end")).toContainElement(username);
    });

    it("starts replacing when another tab is picked, and sends that type", async () => {
      const agent = makeAgent({ authType: "bearer" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      await user.click(screen.getByRole("radio", { name: "Basic" }));
      await user.type(screen.getByPlaceholderText("Add username..."), "ada");
      await user.type(screen.getByPlaceholderText("Add password..."), "pw");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(calls[0].body).toMatchObject({ auth_type: "basic" });
    });

    it("offers no Replace button for an agent without authentication", () => {
      renderForm(makeAgent({ authType: null }));
      expect(screen.getByRole("radio", { name: "None", checked: true })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Replace/ })).not.toBeInTheDocument();
    });

    it("replaces the credential with a new one, sent with its auth type", async () => {
      const agent = makeAgent({ authType: "bearer" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      await user.click(screen.getByRole("button", { name: "Replace token" }));
      await user.click(screen.getByRole("radio", { name: "Bearer token" }));
      await user.type(screen.getByPlaceholderText("Add token..."), "new-token");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(calls[0].body).toEqual({ auth_type: "bearer", auth_token: "new-token" });
    });

    it("requires the credential once the user chooses to change it", async () => {
      const agent = makeAgent({ authType: "bearer" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      await user.click(screen.getByRole("button", { name: "Replace token" }));
      await user.click(screen.getByRole("radio", { name: "Bearer token" }));
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      expect(
        await screen.findByText("Enter the credentials the agent requires."),
      ).toBeInTheDocument();
      expect(calls).toHaveLength(0);
      expect(onSaved).not.toHaveBeenCalled();
    });

    it("clears the stored credential when None is chosen", async () => {
      const agent = makeAgent({ authType: "bearer" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      await user.click(screen.getByRole("radio", { name: "None" }));
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(calls[0].body).toEqual({ auth_type: "none" });
    });

    it("opens on the stored type, so saving without new values does not clear it", async () => {
      const agent = makeAgent({ authType: "bearer" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      await user.click(screen.getByRole("button", { name: "Replace token" }));
      expect(
        screen.getByRole("radio", { name: "Bearer token", checked: true }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      expect(
        await screen.findByText("Enter the credentials the agent requires."),
      ).toBeInTheDocument();
      expect(calls).toHaveLength(0);
      expect(onSaved).not.toHaveBeenCalled();
    });

    it("does not offer to change the credential of an OAuth agent, and keeps it on save", async () => {
      const agent = makeAgent({ authType: "oauth" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      expect(screen.queryByRole("button", { name: "Replace token" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Change credentials" })).not.toBeInTheDocument();
      expect(screen.getByText("Authentication type")).toBeInTheDocument();
      expect(screen.getByText("OAuth2")).toBeInTheDocument();
      expect(screen.queryByRole("radio", { name: "Bearer token" })).not.toBeInTheDocument();
      expect(screen.queryByRole("radio", { name: "None" })).not.toBeInTheDocument();
      const name = screen.getByPlaceholderText(NAME_PLACEHOLDER);
      await user.clear(name);
      await user.type(name, "Beta");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(calls[0].body).toEqual({ name: "Beta" });
    });

    it("goes back to keeping the credential, dropping what was typed", async () => {
      const agent = makeAgent({ authType: "bearer" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      await user.click(screen.getByRole("button", { name: "Replace token" }));
      await user.click(screen.getByRole("radio", { name: "Bearer token" }));
      await user.type(screen.getByPlaceholderText("Add token..."), "typed");
      await user.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
      expect(calls).toHaveLength(0);
    });

    it("keeps a stored protocol version that matches no option when saving other changes", async () => {
      const agent = makeAgent({ protocolVersion: "0.2.9" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      const name = screen.getByPlaceholderText(NAME_PLACEHOLDER);
      await user.clear(name);
      await user.type(name, "Beta");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(calls[0].body).toEqual({ name: "Beta" });
    });

    it("does not offer OAuth as a replacement", async () => {
      const { user } = renderForm(makeAgent({ authType: "bearer" }));

      await user.click(screen.getByRole("button", { name: "Replace token" }));

      expect(screen.queryByRole("radio", { name: "OAuth 2.0" })).not.toBeInTheDocument();
    });
  });
  describe("while a save is pending and after the agent changes", () => {
    it("disables the fields and Back while the request is in flight", async () => {
      const agent = makeAgent();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.put("/api/v1/a2a/:id", async ({ request }) => {
          await gate;
          return HttpResponse.json({ ...agent, ...((await request.json()) as object) });
        }),
      );
      const { user, onCancel, onSaved } = renderForm(agent);

      await user.type(screen.getByPlaceholderText(NAME_PLACEHOLDER), " 2");
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(screen.getByPlaceholderText(NAME_PLACEHOLDER)).toBeDisabled());
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(onCancel).not.toHaveBeenCalled();

      release();
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
    });

    it("sends nothing for untouched inputs when the agent prop changes under it", async () => {
      const agent = makeAgent({ tags: [{ label: "support" }] });
      const calls = mockUpdate(agent);
      const onSaved = vi.fn();
      const onCancel = vi.fn();
      const view = renderWithProviders(
        <EditAgentForm agent={agent} onSaved={onSaved} onCancel={onCancel} />,
      );
      view.rerender(
        <EditAgentForm
          agent={{ ...agent, tags: [{ label: "support" }, { label: "new" }] }}
          onSaved={onSaved}
          onCancel={onCancel}
        />,
      );

      await userEvent.setup().click(screen.getByRole("button", { name: "Save changes" }));

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith(null));
      expect(calls).toHaveLength(0);
    });

    it("shows an auth type it does not know as stored, and will not clear it by default", async () => {
      const agent = makeAgent({ authType: "api_key" });
      const calls = mockUpdate(agent);
      const { user, onSaved } = renderForm(agent);

      expect(screen.getByText(/Uses api_key/)).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Change credentials" }));
      await user.click(screen.getByRole("button", { name: "Save changes" }));

      expect(onSaved).not.toHaveBeenCalled();
      expect(calls).toHaveLength(0);
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
  });
});
