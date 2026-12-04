import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ServersTable } from "./ServersTable";
import { I18nProvider } from "@/i18n";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { MCPServer } from "../../types/server";
import type { ReactElement } from "react";

function renderTable(ui: ReactElement) {
  return render(
    <I18nProvider>
      <TooltipProvider>{ui}</TooltipProvider>
    </I18nProvider>,
  );
}

// Minimal server factory
function makeServer(overrides: Partial<MCPServer> = {}): MCPServer {
  return {
    id: "server-uuid-1",
    name: "Test Server",
    url: "http://localhost:9000",
    transport: "SSE",
    enabled: true,
    reachable: true,
    visibility: "public",
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

const noop = vi.fn();

describe("ServersTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers exposure for a source with no virtual-server associations", async () => {
    const user = userEvent.setup();
    const onExpose = vi.fn();
    const server = makeServer();
    renderTable(
      <ServersTable
        servers={[server]}
        isLoading={false}
        unexposedGatewayIds={{ [server.id]: true }}
        onExpose={onExpose}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Expose components for Test Server" }));
    expect(onExpose).toHaveBeenCalledWith(server.id);
  });

  it("places the exposure action with the component counts, clear of the status cell", () => {
    const server = makeServer();
    const { container } = renderTable(
      <ServersTable
        servers={[server]}
        isLoading={false}
        unexposedGatewayIds={{ [server.id]: true }}
        onExpose={vi.fn()}
      />,
    );
    const action = screen.getByRole("button", { name: "Expose components for Test Server" });
    expect(action.closest("td")).toHaveTextContent("0 components");
    expect(container.querySelector("[data-server-status]")).not.toContainElement(action);
  });

  it("describes the exposure action on hover", async () => {
    const user = userEvent.setup();
    const server = makeServer();
    renderTable(
      <ServersTable
        servers={[server]}
        isLoading={false}
        unexposedGatewayIds={{ [server.id]: true }}
        onExpose={vi.fn()}
      />,
    );
    await user.hover(screen.getByRole("button", { name: "Expose components for Test Server" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Expose components to a virtual server.",
    );
  });

  it.each(["unreachable", "connecting", "inactive"])(
    "allows saved components to be exposed while the source is %s",
    async (state) => {
      const user = userEvent.setup();
      const server = makeServer({
        reachable: false,
        enabled: state !== "inactive",
        lastSeen: state === "unreachable" ? "2026-11-30T00:00:00Z" : undefined,
      });
      const onExpose = vi.fn();
      renderTable(
        <ServersTable
          servers={[server]}
          isLoading={false}
          unexposedGatewayIds={{ [server.id]: true }}
          onExpose={onExpose}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Expose components for Test Server" }));
      expect(onExpose).toHaveBeenCalledWith(server.id);
    },
  );

  it.each(["missing", "expired", "unknown", "loading", "unavailable"])(
    "does not expose an OAuth source with %s authorization",
    (state) => {
      const server = makeServer({ authType: "oauth" });
      const oauthStatus: import("@/api/oauth").OAuthStatusEntry =
        state === "loading"
          ? { state: "loading" }
          : state === "unavailable"
            ? { state: "unavailable", retryable: true }
            : {
                state: "ready",
                tokenStatus: state as "missing" | "expired" | "unknown",
                status: { oauth_enabled: true },
              };
      renderTable(
        <ServersTable
          servers={[server]}
          isLoading={false}
          unexposedGatewayIds={{ [server.id]: true }}
          onExpose={vi.fn()}
          oauthStatuses={{ [server.id]: oauthStatus }}
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Expose components for Test Server" }),
      ).not.toBeInTheDocument();
    },
  );

  it.each(["exposed", "unknown", "no-permission", "needs-auth"])(
    "does not offer exposure for %s sources",
    (state) => {
      const server = makeServer(state === "needs-auth" ? { authType: "oauth" } : {});
      renderTable(
        <ServersTable
          servers={[server]}
          isLoading={false}
          unexposedGatewayIds={state === "unknown" ? {} : { [server.id]: state !== "exposed" }}
          onExpose={state === "no-permission" ? undefined : vi.fn()}
          oauthStatuses={
            state === "needs-auth"
              ? {
                  [server.id]: {
                    state: "ready",
                    tokenStatus: "missing",
                    status: { oauth_enabled: true },
                  },
                }
              : {}
          }
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Expose components for Test Server" }),
      ).not.toBeInTheDocument();
    },
  );

  // ── Loading state ────────────────────────────────────────────────────────────

  it("renders a loading indicator when isLoading is true", () => {
    renderTable(<ServersTable servers={[]} isLoading onEdit={noop} onDelete={noop} />);
    // The Loading component should be present; the table must not
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  // ── Column headers ──────────────────────────────────────────────────────────

  it("renders all expected column headers", () => {
    renderTable(
      <ServersTable servers={[makeServer()]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Components")).toBeInTheDocument();
    expect(screen.getByText("Last response")).toBeInTheDocument();
    expect(screen.getByText("UUID")).toBeInTheDocument();
    expect(screen.getByText("Visibility")).toBeInTheDocument();
    expect(screen.getByText("Status")).toBeInTheDocument();
    expect(screen.getByText("Actions")).toBeInTheDocument();
  });

  // ── Components cell ─────────────────────────────────────────────────────────

  it("shows toolCount from server data", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ toolCount: 7 })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("7 tools")).toBeInTheDocument();
  });

  it("shows resourceCount and promptCount", () => {
    const server = makeServer({
      resourceCount: 3,
      promptCount: 2,
    });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    expect(screen.getByText("3 resources")).toBeInTheDocument();
    expect(screen.getByText("2 prompts")).toBeInTheDocument();
  });

  it("omits the component types a server has none of", () => {
    const server = makeServer({ toolCount: 0, resourceCount: 2, promptCount: 1 });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    const row = screen.getByRole("row", { name: /Test Server/ });
    expect(row).toHaveTextContent("2 resources•1 prompt");
    expect(screen.queryByText("0 tools")).not.toBeInTheDocument();
  });

  it("shows a single total when every count is zero or absent", () => {
    renderTable(
      <ServersTable servers={[makeServer({})]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    expect(screen.getByText("0 components")).toBeInTheDocument();
    expect(screen.queryByText("0 tools")).not.toBeInTheDocument();
  });

  // ── Last seen cell ──────────────────────────────────────────────────────────

  it("shows 'Never used' when lastSeen is absent", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ lastSeen: undefined })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("Never used")).toBeInTheDocument();
  });

  it("shows 'Never used' for an invalid date string", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ lastSeen: "not-a-date" })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("Never used")).toBeInTheDocument();
  });

  it("formats a valid lastSeen date in ISO-like sv-SE format", () => {
    const server = makeServer({ lastSeen: "2024-06-15T14:05:30Z" });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    // sv-SE locale produces "YYYY-MM-DD HH:MM:SS" which is then converted to "YYYY-MM-DDTHH:MM:SS"
    expect(screen.getByText(/2024-06-15T/)).toBeInTheDocument();
  });

  // ── UUID copy cell ──────────────────────────────────────────────────────────

  it("renders the server UUID in the UUID cell", () => {
    const server = makeServer({ id: "abc-123-xyz" });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    expect(screen.getByText("abc-123-xyz")).toBeInTheDocument();
  });

  it("copies UUID to clipboard on button click", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      writable: true,
      configurable: true,
    });

    const server = makeServer({ id: "copy-me-uuid" });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );

    const copyBtn = screen.getByRole("button", { name: /copy uuid for test server/i });
    await user.click(copyBtn);

    expect(writeText).toHaveBeenCalledWith("copy-me-uuid");
  });

  it("shows the copied indicator, re-copies, and clears it after the timeout", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      writable: true,
      configurable: true,
    });

    const server = makeServer({ id: "copy-timeout" });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );

    const copyBtn = screen.getByRole("button", { name: /copy uuid for test server/i });

    fireEvent.click(copyBtn);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("status")).toHaveTextContent("Copied!");

    // A second copy before the timeout clears the pending timer first.
    fireEvent.click(copyBtn);
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledTimes(2);

    // After the feedback duration, the copied indicator resets.
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("shows a failed indicator instead of throwing when copying to the clipboard fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      writable: true,
      configurable: true,
    });

    const server = makeServer({ id: "copy-fail" });
    renderTable(
      <ServersTable servers={[server]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /copy uuid for test server/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Copy failed");
    });
  });

  // ── Visibility cell ─────────────────────────────────────────────────────────

  it.each([
    ["public" as const, "Internal"],
    ["team" as const, "Team"],
    ["private" as const, "Private"],
  ])("shows '%s' visibility label for visibility='%s'", (visibility, label) => {
    renderTable(
      <ServersTable
        servers={[makeServer({ visibility })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  // ── Status cell ─────────────────────────────────────────────────────────────

  it("shows 'Inactive' when server is disabled", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ enabled: false })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("Inactive")).toBeInTheDocument();
  });

  it("shows 'Connecting' when enabled, not reachable, and never seen", () => {
    renderTable(
      <ServersTable
        servers={[
          makeServer({
            enabled: true,
            reachable: false,
            lastSeen: undefined,
          }),
        ]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("Connecting")).toBeInTheDocument();
  });

  it("shows 'Offline' when enabled, not reachable, but was seen before", () => {
    renderTable(
      <ServersTable
        servers={[
          makeServer({ enabled: true, reachable: false, lastSeen: "2024-01-01T00:00:00Z" }),
        ]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("Offline")).toBeInTheDocument();
  });

  it("shows the authorization status when the caller cannot authorize", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ enabled: true, reachable: true, authType: "oauth" })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
        oauthStatuses={{
          "server-uuid-1": {
            state: "ready",
            tokenStatus: "missing",
            status: {
              oauth_enabled: true,
              grant_type: "authorization_code",
              user_token_status: { status: "missing", authorized: false },
            },
          },
        }}
      />,
    );
    expect(screen.getByText("Auth")).toBeInTheDocument();
    expect(screen.getByText("Authorization required")).toBeInTheDocument();
  });

  it("starts authorization from the status rather than explaining it", async () => {
    const user = userEvent.setup();
    const onAuthorize = vi.fn().mockResolvedValue(undefined);
    renderTable(
      <ServersTable
        servers={[makeServer({ enabled: true, reachable: true, authType: "oauth" })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
        oauthStatuses={{
          "server-uuid-1": {
            state: "ready",
            tokenStatus: "missing",
            status: {
              oauth_enabled: true,
              grant_type: "authorization_code",
              user_token_status: { status: "missing", authorized: false },
            },
          },
        }}
        onAuthorize={onAuthorize}
      />,
    );

    await user.click(screen.getByRole("button", { name: /^Authorize / }));

    expect(onAuthorize).toHaveBeenCalledWith("server-uuid-1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("explains a status the caller cannot act on", async () => {
    const user = userEvent.setup();
    renderTable(
      <ServersTable
        servers={[
          makeServer({ enabled: true, reachable: false, lastSeen: "2026-04-16T13:23:12Z" }),
        ]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );

    await user.click(screen.getByRole("button", { name: /status: Offline/i }));

    expect(await screen.findByText(/This server is offline/)).toBeInTheDocument();
  });

  it("shows 'Active' when enabled and reachable", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ enabled: true, reachable: true })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("offers authorization for a missing caller token when permission allows it", async () => {
    const user = userEvent.setup();
    const onAuthorize = vi.fn().mockResolvedValue(undefined);
    renderTable(
      <ServersTable
        servers={[makeServer({ authType: "oauth" })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
        onAuthorize={onAuthorize}
        oauthStatuses={{
          "server-uuid-1": {
            state: "ready",
            tokenStatus: "missing",
            status: {
              oauth_enabled: true,
              grant_type: "authorization_code",
              user_token_status: { status: "missing", authorized: false },
            },
          },
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Authorize Test Server" }));

    expect(onAuthorize).toHaveBeenCalledWith("server-uuid-1");
  });

  it("does not offer authorization when the caller lacks the action", () => {
    renderTable(
      <ServersTable
        servers={[makeServer({ authType: "oauth" })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
        oauthStatuses={{
          "server-uuid-1": {
            state: "ready",
            tokenStatus: "expired",
            status: {
              oauth_enabled: true,
              grant_type: "authorization_code",
              user_token_status: { status: "expired", authorized: false },
            },
          },
        }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Authorize Test Server" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Test Server status: Authorization expired. Show details",
      }),
    ).toBeInTheDocument();
  });

  // ── onViewDetails wiring ────────────────────────────────────────────────────

  it("shows View Details menu item when onViewDetails is provided", async () => {
    const user = userEvent.setup();
    renderTable(
      <ServersTable
        servers={[makeServer()]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
        onViewDetails={noop}
      />,
    );
    await user.click(screen.getByRole("button", { name: /actions for/i }));
    expect(await screen.findByRole("menuitem", { name: /view details/i })).toBeInTheDocument();
  });

  it("hides View Details menu item when onViewDetails is not provided", async () => {
    const user = userEvent.setup();
    renderTable(
      <ServersTable servers={[makeServer()]} isLoading={false} onEdit={noop} onDelete={noop} />,
    );
    await user.click(screen.getByRole("button", { name: /actions for/i }));
    await screen.findByRole("menuitem", { name: /edit/i });
    expect(screen.queryByRole("menuitem", { name: /view details/i })).not.toBeInTheDocument();
  });

  it("calls onViewDetails with the server id when View Details is clicked", async () => {
    const user = userEvent.setup();
    const onViewDetails = vi.fn();
    renderTable(
      <ServersTable
        servers={[makeServer({ id: "srv-42" })]}
        isLoading={false}
        onEdit={noop}
        onDelete={noop}
        onViewDetails={onViewDetails}
      />,
    );
    await user.click(screen.getByRole("button", { name: /actions for/i }));
    await user.click(await screen.findByRole("menuitem", { name: /view details/i }));
    expect(onViewDetails).toHaveBeenCalledWith("srv-42");
    expect(onViewDetails).toHaveBeenCalledTimes(1);
  });

  // ── Multiple rows ───────────────────────────────────────────────────────────

  it("renders one row per server", () => {
    const servers = [
      makeServer({ id: "s1", name: "Alpha" }),
      makeServer({ id: "s2", name: "Beta" }),
      makeServer({ id: "s3", name: "Gamma" }),
    ];
    renderTable(<ServersTable servers={servers} isLoading={false} onEdit={noop} onDelete={noop} />);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();
    expect(screen.getByText("Gamma")).toBeInTheDocument();
  });
});
