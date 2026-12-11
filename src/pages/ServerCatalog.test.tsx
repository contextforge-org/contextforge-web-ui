import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  disconnectCatalogGateway,
  getGatewayImpactPreview,
  registerCatalogServer,
  testCatalogServer,
} from "@/api/catalog";
import { api, ApiError } from "@/api/client";
import { getOAuthStatuses, type OAuthTokenStatus } from "@/api/oauth";
import {
  OAuthAuthorizationError,
  OAuthCancelledError,
  OAuthTimeoutError,
  OAuthPopupBlockedError,
  serversApi,
} from "@/api/servers";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CatalogListResponse, CatalogServer } from "@/generated/types";
import { useGatewayExposureStatus } from "@/hooks/useGatewayExposureStatus";
import { useQuery } from "@/hooks/useQuery";
import en from "@/i18n/locales/en-US";
import es from "@/i18n/locales/es-ES";
import pt from "@/i18n/locales/pt-BR";
import { I18nProvider } from "@/i18n";
import { RouterProvider } from "@/router";
import type { Team } from "@/types/team";
import { ServerCatalog } from "./ServerCatalog";

vi.mock("@/components/gateways/GatewayExposureStep", () => ({
  GatewayExposureStep: ({
    gatewayId,
    onBack,
    onCancel,
  }: {
    gatewayId: string;
    onBack: () => void;
    onCancel?: () => void;
  }) => (
    <section aria-label="Expose components" data-gateway-id={gatewayId}>
      <button onClick={onBack}>Back to catalog</button>
      {onCancel && <button onClick={onCancel}>Cancel</button>}
    </section>
  ),
}));
vi.mock("@/hooks/useGatewayExposureStatus", () => ({ useGatewayExposureStatus: vi.fn() }));
vi.mock("@/hooks/useQuery", () => ({
  useQuery: vi.fn(),
}));
const authState = vi.hoisted(() => ({
  hasPermission: vi.fn<(permission: string) => boolean>(() => true),
  permissionsLoading: false,
}));
const teamScopeState = vi.hoisted(() => ({
  teams: [] as Team[],
  onTeamChange: vi.fn(),
}));
vi.mock("@/auth/useAuth", () => ({
  useAuth: () => authState,
}));
vi.mock("@/hooks/useTeams", () => ({
  useTeamScope: ({ onTeamIdChange }: { onTeamIdChange: (teamId: string) => void }) => ({
    teams: teamScopeState.teams,
    onTeamChange: (teamId: string) => {
      teamScopeState.onTeamChange(teamId);
      onTeamIdChange(teamId);
    },
  }),
}));
vi.mock("@/api/catalog", () => ({
  registerCatalogServer: vi.fn(),
  disconnectCatalogGateway: vi.fn(),
  getGatewayImpactPreview: vi.fn(),
  testCatalogServer: vi.fn(),
}));
vi.mock("@/api/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/oauth")>()),
  getOAuthStatuses: vi.fn(),
}));
vi.mock("@/api/servers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/servers")>()),
  serversApi: {
    testOAuthConnection: vi.fn(),
    openOAuthAuthorizationPopup: vi.fn(),
    triggerOAuthAuthorization: vi.fn(),
    toggleEnabled: vi.fn(),
    fetchToolsAfterOAuth: vi.fn(),
  },
}));

const mockUseQuery = vi.mocked(useQuery);
const mockRegisterCatalogServer = vi.mocked(registerCatalogServer);
const mockDisconnectCatalogGateway = vi.mocked(disconnectCatalogGateway);
const mockGetGatewayImpactPreview = vi.mocked(getGatewayImpactPreview);
const mockTestCatalogServer = vi.mocked(testCatalogServer);
const mockGetOAuthStatuses = vi.mocked(getOAuthStatuses);
const mockOpenOAuthAuthorizationPopup = vi.mocked(serversApi.openOAuthAuthorizationPopup);
const mockTriggerOAuthAuthorization = vi.mocked(serversApi.triggerOAuthAuthorization);
const mockToggleEnabled = vi.mocked(serversApi.toggleEnabled);
const mockFetchToolsAfterOAuth = vi.mocked(serversApi.fetchToolsAfterOAuth);

const openConnected: CatalogServer = {
  id: "open-connected",
  name: "Globalping",
  category: "Monitoring",
  url: "https://globalping.example/mcp",
  auth_type: "Open",
  provider: "jsDelivr",
  description: "Global network testing and monitoring",
  tags: ["network", "observability"],
  transport: "STREAMABLEHTTP",
  is_registered: true,
  gateway_id: "gateway-globalping",
};

const openAvailable: CatalogServer = {
  id: "open-available",
  name: "Public Notes",
  category: "Productivity",
  url: "https://notes.example/mcp",
  auth_type: "Open",
  provider: "Example",
  description: "Search public notes and documents",
  tags: ["search", "documents"],
  is_registered: false,
};

const apiKeyServer: CatalogServer = {
  id: "api-key",
  name: "Secret Service",
  category: "Security",
  url: "https://secret.example/mcp",
  auth_type: "API Key",
  provider: "SecureCo",
  description: "Requires a secret API key",
  tags: ["security"],
  is_registered: false,
};

const oauthServer: CatalogServer = {
  id: "oauth",
  name: "GitHub",
  category: "Developer Tools",
  url: "https://api.githubcopilot.com/mcp/",
  auth_type: "OAuth2.1",
  provider: "GitHub",
  description: "Requires user OAuth authorization",
  tags: ["developer-tools"],
  is_registered: false,
};

const response: CatalogListResponse = {
  servers: [openConnected, openAvailable, apiKeyServer, oauthServer],
  total: 4,
  categories: ["Developer Tools", "Monitoring", "Productivity", "Security"],
  auth_types: ["API Key", "OAuth2.1", "Open"],
  providers: ["Example", "GitHub", "jsDelivr", "SecureCo"],
  all_tags: ["developer-tools", "documents", "network", "observability", "search", "security"],
};

function queryResult(overrides: Partial<ReturnType<typeof useQuery>> = {}) {
  return {
    data: response,
    error: null,
    isLoading: false,
    execute: vi.fn(),
    refetch: vi.fn(),
    setData: vi.fn(),
    ...overrides,
  } as ReturnType<typeof useQuery>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

type UserEvent = ReturnType<typeof userEvent.setup>;

function getFilterSection(name: string): HTMLElement {
  return screen.getByRole("group", { name });
}

async function exposeFromCardMenu(user: UserEvent, name: string) {
  await user.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  await user.click(screen.getByRole("menuitem", { name: "Expose components" }));
}

async function openFilters(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: /^Filters(, \d+ active)?$/ }));
}

// Options are only on screen for the one expanded section that is also in Select
// mode. Clicking Select does both, so it is enough to press it whenever the
// option is not already rendered.
async function selectSectionOption(user: UserEvent, section: string, option: string) {
  if (!within(getFilterSection(section)).queryByRole("checkbox", { name: option })) {
    await user.click(within(getFilterSection(section)).getByRole("radio", { name: "Select" }));
  }
  await user.click(within(getFilterSection(section)).getByRole("checkbox", { name: option }));
}

function withProviders(ui: ReactElement) {
  return (
    <RouterProvider>
      <I18nProvider>
        <TooltipProvider>{ui}</TooltipProvider>
      </I18nProvider>
    </RouterProvider>
  );
}

function renderWithRouter(ui: ReactElement, path = "/app/server-catalog") {
  window.history.pushState({}, "", path);
  return render(withProviders(ui));
}

describe("ServerCatalog", () => {
  afterEach(() => {
    localStorage.removeItem("user-locale");
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    window.history.replaceState({}, "", "/app/");
    mockUseQuery.mockImplementation((path) =>
      queryResult({
        data:
          path === "/oauth/callback-url"
            ? { redirectUri: "http://localhost:3000/oauth/callback" }
            : response,
      }),
    );
    vi.mocked(useGatewayExposureStatus).mockReturnValue({});
    mockRegisterCatalogServer.mockReset();
    mockRegisterCatalogServer.mockResolvedValue({
      success: true,
      server_id: "registered-server",
      message: "Registered",
    });
    authState.hasPermission.mockReturnValue(true);
    authState.permissionsLoading = false;
    teamScopeState.teams = [];
    teamScopeState.onTeamChange.mockReset();
    mockDisconnectCatalogGateway.mockResolvedValue({
      status: 200,
      data: { status: "success" },
      headers: new Headers(),
    });
    mockGetGatewayImpactPreview.mockResolvedValue({ gatewayId: "gateway-globalping", servers: [] });
    mockTestCatalogServer.mockResolvedValue({ statusCode: 200, latencyMs: 12 });
    mockGetOAuthStatuses.mockReset();
    mockGetOAuthStatuses.mockResolvedValue({ statuses: {}, failures: {} });
    mockOpenOAuthAuthorizationPopup.mockReset();
    mockTriggerOAuthAuthorization.mockReset();
    mockToggleEnabled.mockReset();
    mockFetchToolsAfterOAuth.mockReset();
    vi.mocked(serversApi.testOAuthConnection).mockReset();
    mockOpenOAuthAuthorizationPopup.mockReturnValue({ close: vi.fn() } as unknown as Window);
    mockTriggerOAuthAuthorization.mockResolvedValue({ type: "oauth_callback", status: "success" });
    mockToggleEnabled.mockResolvedValue({ status: "success", message: "Activated" });
    mockFetchToolsAfterOAuth.mockResolvedValue({ success: true, message: "Tools fetched" });
  });

  it("keeps the exposure action in the card menu, clear of the card itself", async () => {
    vi.mocked(useGatewayExposureStatus).mockReturnValue({ "gateway-globalping": true });
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    expect(screen.queryByText("Expose components")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    expect(screen.getByRole("menuitem", { name: "Expose components" })).toBeVisible();
  });

  it("cancels a resumed exposure back to the catalog", async () => {
    vi.mocked(useGatewayExposureStatus).mockReturnValue({ "gateway-globalping": true });
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    await exposeFromCardMenu(user, "Globalping");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for Globalping" })).toBeVisible();
  });

  it("offers no cancel when exposure continues out of registration", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    expect(await screen.findByRole("region", { name: "Expose components" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("resumes exposure for a connected catalog entry without registering it again", async () => {
    vi.mocked(useGatewayExposureStatus).mockReturnValue({ "gateway-globalping": true });
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    await exposeFromCardMenu(user, "Globalping");
    expect(screen.getByRole("region", { name: "Expose components" })).toHaveAttribute(
      "data-gateway-id",
      "gateway-globalping",
    );
    expect(mockRegisterCatalogServer).not.toHaveBeenCalled();
  });

  it.each(["servers.create", "gateways.read"])(
    "does not offer exposure without %s",
    async (permission) => {
      authState.hasPermission.mockImplementation((value) => value !== permission);
      vi.mocked(useGatewayExposureStatus).mockReturnValue({ "gateway-globalping": true });
      const user = userEvent.setup();
      renderWithRouter(<ServerCatalog />);
      await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
      expect(screen.queryByRole("menuitem", { name: "Expose components" })).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
      await waitFor(() => expect(mockRegisterCatalogServer).toHaveBeenCalledOnce());
      expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
    },
  );

  it("does not automatically expose an existing gateway after a registration conflict", async () => {
    const user = userEvent.setup();
    const refreshedCatalog = {
      ...response,
      servers: [{ ...openAvailable, is_registered: true, gateway_id: "existing-gateway" }],
    };
    const refetch = vi.fn().mockResolvedValue(refreshedCatalog);
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockRegisterCatalogServer.mockRejectedValue(new ApiError(409, {}, "HTTP 409"));
    renderWithRouter(<ServerCatalog />);
    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
    expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
    expect(mockRegisterCatalogServer).toHaveBeenCalledOnce();
  });

  it.each(["credentials", "exposure"])(
    "does not let a late registration replace newer %s",
    async (destination) => {
      const user = userEvent.setup();
      const registration = deferred<Awaited<ReturnType<typeof registerCatalogServer>>>();
      mockRegisterCatalogServer.mockReturnValue(registration.promise);
      vi.mocked(useGatewayExposureStatus).mockReturnValue({ "gateway-globalping": true });
      renderWithRouter(<ServerCatalog />);
      await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
      if (destination === "credentials") {
        await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
        await user.type(screen.getByLabelText(/^API key/), "unsaved-key");
      } else {
        await exposeFromCardMenu(user, "Globalping");
      }
      await act(async () =>
        registration.resolve({ success: true, server_id: "late-source", message: "Registered" }),
      );
      if (destination === "credentials") {
        expect(screen.getByRole("dialog", { name: "Add Secret Service" })).toBeVisible();
        expect(screen.getByLabelText(/^API key/)).toHaveValue("unsaved-key");
        expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
      } else {
        expect(screen.getByRole("region", { name: "Expose components" })).toHaveAttribute(
          "data-gateway-id",
          "gateway-globalping",
        );
      }
    },
  );

  it("only lets the latest Open registration open exposure", async () => {
    const user = userEvent.setup();
    const first = deferred<Awaited<ReturnType<typeof registerCatalogServer>>>();
    const second = deferred<Awaited<ReturnType<typeof registerCatalogServer>>>();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [openAvailable, { ...openAvailable, id: "second", name: "Second" }],
        },
      }),
    );
    mockRegisterCatalogServer
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    renderWithRouter(<ServerCatalog />);
    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    await user.click(screen.getByRole("button", { name: "Add Second" }));
    await act(async () =>
      second.resolve({ success: true, server_id: "second-gateway", message: "Registered" }),
    );
    const exposure = screen.getByRole("region", { name: "Expose components" });
    await act(async () =>
      first.resolve({ success: true, server_id: "first-gateway", message: "Registered" }),
    );
    expect(screen.getByRole("region", { name: "Expose components" })).toBe(exposure);
    expect(exposure).toHaveAttribute("data-gateway-id", "second-gateway");
  });

  it.each(["rejected", "unsuccessful", "no-permission"])(
    "keeps discovery guidance visible after %s OAuth discovery",
    async (outcome) => {
      const user = userEvent.setup();
      if (outcome === "rejected")
        mockFetchToolsAfterOAuth.mockRejectedValue(new Error("Discovery failed"));
      if (outcome === "unsuccessful")
        mockFetchToolsAfterOAuth.mockResolvedValue({ success: false, message: "Discovery failed" });
      if (outcome === "no-permission")
        authState.hasPermission.mockImplementation(
          (permission) => permission !== "gateways.update",
        );
      renderWithRouter(<ServerCatalog />);
      await user.click(screen.getByRole("button", { name: "Add GitHub" }));
      const form = await screen.findByRole("form", { name: "Add GitHub" });
      await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
      await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
      await user.click(within(form).getByRole("button", { name: "Save" }));
      expect(
        await screen.findByText(
          outcome === "no-permission"
            ? /you do not have permission to discover/
            : /tools could not be fetched/,
        ),
      ).toBeVisible();
      expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Add GitHub" })).not.toBeInTheDocument();
      expect(mockTriggerOAuthAuthorization).toHaveBeenCalledOnce();
      if (outcome === "no-permission") expect(mockFetchToolsAfterOAuth).not.toHaveBeenCalled();
    },
  );

  it.each(["OAuth", "API key"])(
    "does not authorize or expose rejected mixed-auth %s settings",
    async (method) => {
      const user = userEvent.setup();
      const mixed = { ...oauthServer, auth_type: "OAuth2.1 & API Key" };
      mockUseQuery.mockImplementation((path) =>
        queryResult({
          data:
            path === "/oauth/callback-url"
              ? { redirectUri: "http://localhost:3000/oauth/callback" }
              : { ...response, servers: [mixed] },
        }),
      );
      mockRegisterCatalogServer.mockRejectedValue(new ApiError(409, {}, "HTTP 409"));
      renderWithRouter(<ServerCatalog />);
      await user.click(screen.getByRole("button", { name: "Add GitHub" }));
      const form = await screen.findByRole("form", { name: "Add GitHub" });
      if (method === "API key") {
        await user.click(within(form).getByRole("radio", { name: "API key" }));
        await user.type(within(form).getByPlaceholderText("Enter API key"), "rejected-key");
      } else {
        await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
        await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
      }
      await user.click(within(form).getByRole("button", { name: "Save" }));
      expect(await within(form).findByRole("alert")).toHaveTextContent(
        "Your submitted settings were not saved",
      );
      expect(form).toBeVisible();
      expect(mockTriggerOAuthAuthorization).not.toHaveBeenCalled();
      expect(mockToggleEnabled).not.toHaveBeenCalled();
      expect(mockFetchToolsAfterOAuth).not.toHaveBeenCalled();
      expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
    },
  );

  it.each([
    ["oauth", true],
    ["OAuth", true],
    ["oauth", false],
  ])("validates the freshly saved %s gateway only when enabled=%s", async (authType, enabled) => {
    const user = userEvent.setup();
    const catalogServer = {
      ...oauthServer,
      is_registered: true,
      gateway_id: "gateway-github",
      requires_oauth_config: false,
    };
    mockUseQuery.mockReturnValue(
      queryResult({ data: { ...response, servers: [catalogServer], total: 1 } }),
    );
    mockGetOAuthStatuses.mockResolvedValue({
      statuses: {
        "gateway-github": {
          oauth_enabled: true,
          grant_type: "authorization_code",
          user_token_status: { status: "valid", authorized: true },
        },
      },
      failures: {},
    });
    const gateway = {
      id: "gateway-github",
      name: "GitHub",
      url: "https://saved.example/mcp",
      enabled: true,
      authType,
      oauthConfig: { grant_type: "authorization_code" },
    };
    const savedGateway = deferred<typeof gateway>();
    const validation = deferred<Awaited<ReturnType<typeof serversApi.testOAuthConnection>>>();
    const get = vi
      .spyOn(api, "get")
      .mockReturnValueOnce(savedGateway.promise)
      .mockResolvedValue({ ...gateway, enabled });
    const testConnection = vi.spyOn(serversApi, "testOAuthConnection");
    testConnection.mockReturnValue(validation.promise);
    renderWithRouter(<ServerCatalog />);
    await act(async () => savedGateway.resolve(gateway));
    const button = screen.getByRole("button", { name: "Test connection GitHub" });
    expect(testConnection).not.toHaveBeenCalled();
    await user.click(button);
    if (!enabled) {
      expect(
        await screen.findByText(
          "The saved server is not eligible for this test or the request is invalid. Reload and check its configuration.",
        ),
      ).toBeVisible();
      expect(testConnection).not.toHaveBeenCalled();
      return;
    }
    expect(get).toHaveBeenCalledTimes(2);
    expect(testConnection).toHaveBeenCalledExactlyOnceWith(
      { gatewayId: "gateway-github", baseUrl: gateway.url },
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole("button", { name: "Testing stored authorization… GitHub" }),
    ).toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      validation.resolve({
        success: true,
        latencyMs: 1,
        stages: { token: "ok", negotiation: "ok", tools_list: "ok" },
        componentCounts: { tools: 0 },
      });
    });
    expect(screen.getByText("Stored authorization verified")).toBeVisible();
    expect(mockFetchToolsAfterOAuth).not.toHaveBeenCalled();
    expect(mockToggleEnabled).not.toHaveBeenCalled();
    expect(mockRegisterCatalogServer).not.toHaveBeenCalled();
    expect(mockTestCatalogServer).not.toHaveBeenCalled();
  });

  it("does not expose OAuth Test to read-only callers", async () => {
    const user = userEvent.setup();
    const catalogServer = { ...oauthServer, is_registered: true, gateway_id: "gateway-github" };
    mockUseQuery.mockReturnValue(
      queryResult({ data: { ...response, servers: [catalogServer], total: 1 } }),
    );
    authState.hasPermission.mockImplementation((permission) => permission === "gateways.read");
    renderWithRouter(<ServerCatalog />);
    await user.click(await screen.findByRole("button", { name: "Actions for GitHub" }));
    expect(screen.queryByRole("menuitem", { name: "Test connection" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Test connection GitHub" }),
    ).not.toBeInTheDocument();
  });

  it("reuses cached and pending gateway requests when the catalog ID list changes", async () => {
    const first = { ...oauthServer, is_registered: true, gateway_id: "gateway-first" };
    const second = { ...first, id: "second", name: "Second", gateway_id: "gateway-second" };
    const third = { ...first, id: "third", name: "Third", gateway_id: "gateway-third" };
    const gateway = { id: first.gateway_id, enabled: true, authType: "oauth" };
    const pending = deferred<typeof gateway>();
    const secondRequest = deferred<typeof gateway>();
    const get = vi
      .spyOn(api, "get")
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(secondRequest.promise);
    const show = (servers: CatalogServer[]) =>
      mockUseQuery.mockReturnValue(queryResult({ data: { ...response, servers } }));

    show([first]);
    const { rerender, unmount } = renderWithRouter(<ServerCatalog />);
    expect(get).toHaveBeenCalledTimes(1);
    const firstSignal = get.mock.calls[0][2] as AbortSignal;

    show([first, second]);
    rerender(withProviders(<ServerCatalog />));
    expect(get).toHaveBeenCalledTimes(2);
    expect(firstSignal.aborted).toBe(false);

    await act(async () => pending.resolve(gateway));
    expect(get).toHaveBeenCalledTimes(2);
    await act(async () => secondRequest.resolve({ ...gateway, id: second.gateway_id }));
    show([second]);
    rerender(withProviders(<ServerCatalog />));
    show([first, second]);
    rerender(withProviders(<ServerCatalog />));
    expect(get).toHaveBeenCalledTimes(2);

    const lastRequest = deferred<typeof gateway>();
    get.mockReturnValue(lastRequest.promise);
    show([first, second, third]);
    rerender(withProviders(<ServerCatalog />));
    expect(get).toHaveBeenCalledTimes(3);
    const thirdSignal = get.mock.calls[2][2] as AbortSignal;
    expect(thirdSignal.aborted).toBe(false);
    unmount();
    expect(thirdSignal.aborted).toBe(true);
    await act(async () => lastRequest.resolve({ ...gateway, id: third.gateway_id }));
  });

  it("clears cached gateways and aborts pending requests when read permission is revoked", async () => {
    const first = { ...oauthServer, is_registered: true, gateway_id: "gateway-first" };
    const second = { ...first, id: "second", name: "Second", gateway_id: "gateway-second" };
    const gateway = { id: first.gateway_id, enabled: true, authType: "oauth" };
    const firstRequest = deferred<typeof gateway>();
    const pending = deferred<typeof gateway>();
    const get = vi
      .spyOn(api, "get")
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValue(pending.promise);
    mockUseQuery.mockReturnValue(queryResult({ data: { ...response, servers: [first, second] } }));
    const { rerender } = renderWithRouter(<ServerCatalog />);
    await act(async () => firstRequest.resolve(gateway));
    expect(get).toHaveBeenCalledTimes(2);
    const signal = get.mock.calls[1][2] as AbortSignal;
    authState.hasPermission.mockReturnValue(false);
    rerender(withProviders(<ServerCatalog />));
    expect(signal.aborted).toBe(true);
    await act(async () => pending.resolve({ ...gateway, id: second.gateway_id }));
    const reloaded = deferred<typeof gateway>();
    get.mockReturnValue(reloaded.promise);
    authState.hasPermission.mockReturnValue(true);
    rerender(withProviders(<ServerCatalog />));
    expect(get).toHaveBeenCalledTimes(4);
    await act(async () => reloaded.resolve(gateway));
  });

  it("uses the catalog GET endpoint and shared loader", () => {
    mockUseQuery.mockReturnValue(queryResult({ data: undefined, isLoading: true }));

    renderWithRouter(<ServerCatalog />);

    expect(mockUseQuery).toHaveBeenCalledWith("/v1/catalog?limit=1000");
    expect(screen.getByRole("status", { name: "Loading..." })).toBeInTheDocument();
  });

  it("loads caller-scoped OAuth status in one batch for registered OAuth cards", async () => {
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [{ ...oauthServer, is_registered: true, gateway_id: "gateway-github" }],
          total: 1,
        },
      }),
    );

    renderWithRouter(<ServerCatalog />);

    await waitFor(() =>
      expect(mockGetOAuthStatuses).toHaveBeenCalledWith(
        ["gateway-github"],
        expect.any(AbortSignal),
      ),
    );
  });

  it("keeps cached catalog data visible during refreshes and refresh failures", () => {
    let currentQueryResult = queryResult({ isLoading: true });
    mockUseQuery.mockImplementation(() => currentQueryResult);
    const { rerender } = renderWithRouter(<ServerCatalog />);

    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading..." })).not.toBeInTheDocument();

    currentQueryResult = queryResult({ error: { message: "refresh failed", status: 500 } });
    rerender(withProviders(<ServerCatalog />));

    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.queryByText("Unable to load server catalog. Try again.")).not.toBeInTheDocument();
  });

  it("renders Open, API-key, and OAuth entries and marks registered servers connected", () => {
    renderWithRouter(<ServerCatalog />);

    expect(screen.getByRole("region", { name: "Server catalog" })).toBeInTheDocument();
    const catalogList = screen.getByRole("list", { name: "Catalog servers" });
    expect(within(catalogList).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Public Notes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Secret Service" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "GitHub" })).toBeInTheDocument();
    expect(within(catalogList).getByText("Connected")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("4 servers shown");
    expect(screen.getByRole("button", { name: "Actions for Globalping" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Public Notes" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Secret Service" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add GitHub" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View Globalping" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View Public Notes" })).toBeInTheDocument();
    expect(screen.queryByText(/registration coming soon/i)).not.toBeInTheDocument();
  });

  it("hides catalog servers with unsupported authentication", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [
            ...response.servers,
            {
              ...openAvailable,
              id: "mtls-server",
              name: "mTLS Server",
              auth_type: "mTLS",
            },
            {
              ...openAvailable,
              id: "basic-server",
              name: "Basic Server",
              auth_type: "Basic",
            },
          ],
          total: 6,
          auth_types: [...response.auth_types, "Basic", "mTLS"],
        },
      }),
    );

    renderWithRouter(<ServerCatalog />);

    expect(screen.queryByRole("heading", { name: "mTLS Server" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Basic Server" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add mTLS Server" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add Basic Server" })).not.toBeInTheDocument();

    await openFilters(user);
    await user.click(
      within(getFilterSection("Authentication")).getByRole("radio", { name: "Select" }),
    );
    expect(
      within(getFilterSection("Authentication")).queryByRole("checkbox", { name: "Basic" }),
    ).not.toBeInTheDocument();
    expect(
      within(getFilterSection("Authentication")).queryByRole("checkbox", { name: "mTLS" }),
    ).not.toBeInTheDocument();
  });

  it("collects OAuth credentials in the catalog form and registers them in one call", async () => {
    const user = userEvent.setup();
    const authWindow = { close: vi.fn() } as unknown as Window;
    const statusRefresh = deferred<Awaited<ReturnType<typeof getOAuthStatuses>>>();
    const componentRefresh =
      deferred<Awaited<ReturnType<typeof serversApi.fetchToolsAfterOAuth>>>();
    mockUseQuery.mockImplementation((path) => {
      if (path === "/v1/catalog?limit=1000") return queryResult();
      if (path === "/oauth/callback-url") {
        return queryResult({ data: { redirectUri: "http://localhost:3000/oauth/callback" } });
      }
      return queryResult({ data: undefined });
    });
    mockOpenOAuthAuthorizationPopup.mockReturnValue(authWindow);
    mockGetOAuthStatuses.mockReturnValue(statusRefresh.promise);
    mockFetchToolsAfterOAuth.mockReturnValue(componentRefresh.promise);
    mockRegisterCatalogServer.mockImplementation(async () => {
      expect(mockOpenOAuthAuthorizationPopup).toHaveBeenCalledOnce();
      return { success: true, server_id: "registered-server", message: "Registered" };
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    const form = await screen.findByRole("form", { name: "Add GitHub" });

    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "repo read:user");
    await user.type(within(form).getByLabelText(/^Client ID/i), "github-client");
    await user.type(within(form).getByLabelText(/^Client Secret/i), "github-secret");
    await user.type(
      within(form).getByLabelText(/^Authorization URL/i),
      "https://github.com/login/oauth/authorize",
    );
    await user.type(
      within(form).getByLabelText(/^Token URL/i),
      "https://github.com/login/oauth/access_token",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mockRegisterCatalogServer).toHaveBeenCalledWith("oauth", {
        name: null,
        visibility: "private",
        team_id: null,
        oauth_credentials: {
          grant_type: "authorization_code",
          issuer: "https://github.com",
          client_id: "github-client",
          client_secret: "github-secret", // pragma: allowlist secret
          authorization_url: "https://github.com/login/oauth/authorize",
          token_url: "https://github.com/login/oauth/access_token",
          redirect_uri: "http://localhost:3000/oauth/callback",
          scopes: ["repo", "read:user"],
        },
      }),
    );
    await waitFor(() =>
      expect(mockTriggerOAuthAuthorization).toHaveBeenCalledWith("registered-server", authWindow),
    );
    expect(mockToggleEnabled).toHaveBeenCalledWith("registered-server", true);
    await waitFor(() =>
      expect(mockGetOAuthStatuses).toHaveBeenCalledWith(
        ["registered-server"],
        expect.any(AbortSignal),
      ),
    );
    expect(mockFetchToolsAfterOAuth).toHaveBeenCalledWith("registered-server");
    expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();

    await act(async () => {
      statusRefresh.resolve({ statuses: {}, failures: {} });
      componentRefresh.resolve({ success: true, message: "Tools fetched" });
      await Promise.resolve();
    });
    expect(await screen.findByRole("region", { name: "Expose components" })).toHaveAttribute(
      "data-gateway-id",
      "registered-server",
    );
  });

  it("registers a mixed-auth entry with an API key without opening the OAuth popup", async () => {
    const user = userEvent.setup();
    const stripe: CatalogServer = {
      ...oauthServer,
      id: "stripe",
      name: "Stripe",
      auth_type: "OAuth2.1 & API Key",
    };
    mockUseQuery.mockImplementation((path) => {
      if (path === "/v1/catalog?limit=1000") {
        return queryResult({ data: { ...response, servers: [stripe], total: 1 } });
      }
      if (path === "/oauth/callback-url") {
        return queryResult({ data: { redirectUri: "http://localhost:3000/oauth/callback" } });
      }
      return queryResult({ data: undefined });
    });
    mockRegisterCatalogServer.mockResolvedValue({
      success: true,
      server_id: "stripe-gateway",
      message: "Registered",
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Stripe" }));
    const form = await screen.findByRole("form", { name: "Add Stripe" });
    await user.click(within(form).getByRole("radio", { name: "API key" }));
    await user.type(within(form).getByPlaceholderText("Enter API key"), "agent-key");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mockRegisterCatalogServer).toHaveBeenCalledWith("stripe", {
        name: null,
        api_key: "agent-key", // pragma: allowlist secret
        visibility: "private",
        team_id: null,
      }),
    );
    expect(mockOpenOAuthAuthorizationPopup).not.toHaveBeenCalled();
    expect(mockTriggerOAuthAuthorization).not.toHaveBeenCalled();
  });

  it("blocks switching to an API key after OAuth registration succeeded but authorization was cancelled", async () => {
    const user = userEvent.setup();
    const stripe: CatalogServer = {
      ...oauthServer,
      id: "stripe",
      name: "Stripe",
      auth_type: "OAuth2.1 & API Key",
    };
    mockUseQuery.mockImplementation((path) => {
      if (path === "/v1/catalog?limit=1000") {
        return queryResult({ data: { ...response, servers: [stripe], total: 1 } });
      }
      if (path === "/oauth/callback-url") {
        return queryResult({ data: { redirectUri: "http://localhost:3000/oauth/callback" } });
      }
      return queryResult({ data: undefined });
    });
    mockRegisterCatalogServer.mockResolvedValue({
      success: true,
      server_id: "stripe-gateway",
      message: "Registered",
    });
    mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthCancelledError());
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Stripe" }));
    const form = await screen.findByRole("form", { name: "Add Stripe" });
    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://stripe.example.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "read");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockTriggerOAuthAuthorization).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(mockRegisterCatalogServer).toHaveBeenCalledTimes(1);

    await user.click(within(form).getByRole("radio", { name: "API key" }));
    await user.type(within(form).getByPlaceholderText("Enter API key"), "agent-key");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    // No second registration (the gateway would 409, reported as success): the form stays
    // open and explains what to do instead of pretending the key was saved.
    expect(await within(form).findByText(/already registered with OAuth/)).toBeVisible();
    expect(mockRegisterCatalogServer).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("form", { name: "Add Stripe" })).toBeInTheDocument();
  });

  it("does not register OAuth credentials when popup creation is blocked", async () => {
    const user = userEvent.setup();
    mockOpenOAuthAuthorizationPopup.mockImplementation(() => {
      throw new OAuthPopupBlockedError();
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    const form = await screen.findByRole("form", { name: "Add GitHub" });
    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
    await user.type(within(form).getByLabelText(/^Client ID/i), "github-client");
    await user.type(within(form).getByLabelText(/^Client Secret/i), "github-secret");
    await user.type(
      within(form).getByLabelText(/^Authorization URL/i),
      "https://github.com/login/oauth/authorize",
    );
    await user.type(
      within(form).getByLabelText(/^Token URL/i),
      "https://github.com/login/oauth/access_token",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(await within(form).findByText(/blocked by your browser/i)).toBeVisible();
    expect(within(form).queryByText(/Try again\.$/)).not.toBeInTheDocument();
    expect(mockRegisterCatalogServer).not.toHaveBeenCalled();
  });

  it("keeps authorization successful when component refresh fails", async () => {
    const user = userEvent.setup();
    const registeredOAuthServer = {
      ...oauthServer,
      is_registered: true,
      gateway_id: "gateway-github",
    };
    mockUseQuery.mockReturnValue(
      queryResult({
        data: { ...response, servers: [registeredOAuthServer], total: 1 },
      }),
    );
    mockGetOAuthStatuses.mockResolvedValue({
      statuses: {
        "gateway-github": {
          oauth_enabled: true,
          grant_type: "authorization_code",
          user_token_status: { status: "missing", authorized: false },
        },
      },
      failures: {},
    });
    mockFetchToolsAfterOAuth.mockRejectedValue(new Error("component refresh failed"));
    renderWithRouter(<ServerCatalog />);

    await user.click(await screen.findByRole("button", { name: "Authorize GitHub" }));

    expect(
      await screen.findByText(
        "GitHub is authorized, but tools could not be fetched. Try again from the server actions.",
      ),
    ).toBeVisible();
    expect(mockTriggerOAuthAuthorization).toHaveBeenCalledWith("gateway-github");
    expect(mockGetOAuthStatuses).toHaveBeenCalledTimes(2);
  });

  it("stays quiet on the page when authorization is cancelled from the card actions", async () => {
    const user = userEvent.setup();
    const registeredOAuthServer = {
      ...oauthServer,
      is_registered: true,
      gateway_id: "gateway-github",
    };
    mockUseQuery.mockReturnValue(
      queryResult({
        data: { ...response, servers: [registeredOAuthServer], total: 1 },
      }),
    );
    mockGetOAuthStatuses.mockResolvedValue({
      statuses: {
        "gateway-github": {
          oauth_enabled: true,
          grant_type: "authorization_code",
          user_token_status: { status: "missing", authorized: false },
        },
      },
      failures: {},
    });
    mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthCancelledError());
    renderWithRouter(<ServerCatalog />);

    await user.click(await screen.findByRole("button", { name: "Authorize GitHub" }));

    await waitFor(() =>
      expect(mockTriggerOAuthAuthorization).toHaveBeenCalledWith("gateway-github"),
    );
    await act(async () => {});
    // Closing the popup is deliberate: no page-level cancellation notice,
    // and the success chain (enable toggle, status refetch) is skipped.
    expect(screen.queryByText(/OAuth authorization was cancelled/)).not.toBeInTheDocument();
    expect(mockToggleEnabled).not.toHaveBeenCalled();
    expect(mockGetOAuthStatuses).toHaveBeenCalledTimes(1);
  });

  it("renews a near-expiry token without enabling the source, and returns focus", async () => {
    const user = userEvent.setup();
    const registeredOAuthServer = {
      ...oauthServer,
      is_registered: true,
      gateway_id: "gateway-github",
    };
    mockUseQuery.mockReturnValue(
      queryResult({
        data: { ...response, servers: [registeredOAuthServer], total: 1 },
      }),
    );
    const statusesWith = (status: OAuthTokenStatus) => ({
      statuses: {
        "gateway-github": {
          oauth_enabled: true,
          grant_type: "authorization_code",
          user_token_status: { status, authorized: true },
        },
      },
      failures: {},
    });
    mockGetOAuthStatuses
      .mockResolvedValueOnce(statusesWith("near_expiry"))
      .mockResolvedValue(statusesWith("valid"));
    renderWithRouter(<ServerCatalog />);

    await user.click(await screen.findByRole("button", { name: "Reauthorize GitHub" }));

    await waitFor(() =>
      expect(mockTriggerOAuthAuthorization).toHaveBeenCalledWith("gateway-github"),
    );
    expect(mockToggleEnabled).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Actions for GitHub" })).toHaveFocus(),
    );
  });

  it("refreshes caller OAuth status without gateway mutations when update is forbidden", async () => {
    const user = userEvent.setup();
    const registeredOAuthServer = {
      ...oauthServer,
      is_registered: true,
      gateway_id: "gateway-github",
    };
    authState.hasPermission.mockImplementation((permission) => permission === "gateways.read");
    mockUseQuery.mockReturnValue(
      queryResult({
        data: { ...response, servers: [registeredOAuthServer], total: 1 },
      }),
    );
    mockGetOAuthStatuses.mockResolvedValue({
      statuses: {
        "gateway-github": {
          oauth_enabled: true,
          grant_type: "authorization_code",
          user_token_status: { status: "missing", authorized: false },
        },
      },
      failures: {},
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(await screen.findByRole("button", { name: "Authorize GitHub" }));

    await waitFor(() =>
      expect(mockTriggerOAuthAuthorization).toHaveBeenCalledWith("gateway-github"),
    );
    await waitFor(() => expect(mockGetOAuthStatuses).toHaveBeenCalledTimes(2));
    expect(mockToggleEnabled).not.toHaveBeenCalled();
    expect(mockFetchToolsAfterOAuth).not.toHaveBeenCalled();
    expect(
      screen.queryByText(
        "GitHub is authorized, but tools could not be fetched. Try again from the server actions.",
      ),
    ).not.toBeInTheDocument();
  });

  it("keeps the OAuth form open after a cancelled authorization so it can retry", async () => {
    const user = userEvent.setup();
    mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthCancelledError());
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    const form = await screen.findByRole("form", { name: "Add GitHub" });
    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
    await user.type(within(form).getByLabelText(/^Client ID/i), "github-client");
    await user.type(within(form).getByLabelText(/^Client Secret/i), "github-secret");
    await user.type(
      within(form).getByLabelText(/^Authorization URL/i),
      "https://github.com/login/oauth/authorize",
    );
    await user.type(
      within(form).getByLabelText(/^Token URL/i),
      "https://github.com/login/oauth/access_token",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockTriggerOAuthAuthorization).toHaveBeenCalledTimes(1));
    await act(async () => {});
    // Cancelling the popup is a deliberate user action: no cancellation
    // notice anywhere, and the form stays open so the user can retry.
    expect(within(form).queryByText("OAuth authorization was cancelled")).not.toBeInTheDocument();
    expect(screen.queryByText(/OAuth authorization was cancelled/)).not.toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(mockRegisterCatalogServer).toHaveBeenCalledTimes(1);
    mockTriggerOAuthAuthorization.mockResolvedValue({ type: "oauth_callback", status: "success" });
    mockUseQuery.mockImplementation((path) =>
      queryResult({
        data:
          path === "/oauth/callback-url"
            ? { redirectUri: "http://localhost:3000/oauth/callback" }
            : {
                ...response,
                servers: response.servers.map((server) =>
                  server.id === "oauth"
                    ? { ...server, is_registered: true, gateway_id: "registered-server" }
                    : server,
                ),
              },
      }),
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Add GitHub" })).not.toBeInTheDocument(),
    );
    expect(mockRegisterCatalogServer).toHaveBeenCalledTimes(1);
    expect(mockOpenOAuthAuthorizationPopup).toHaveBeenCalledTimes(2);
    expect(mockTriggerOAuthAuthorization).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("region", { name: "Expose components" })).toHaveAttribute(
      "data-gateway-id",
      "registered-server",
    );
    await user.click(screen.getByRole("button", { name: "Back to catalog" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Actions for GitHub" })).toHaveFocus(),
    );
  });

  it.each([
    ["en-US", en],
    ["es-ES", es],
    ["pt-BR", pt],
  ] as const)(
    "localizes a catalog form timeout in %s without closing the active popup",
    async (locale, messages) => {
      localStorage.setItem("user-locale", locale);
      const user = userEvent.setup();
      const popup = { close: vi.fn() } as unknown as Window;
      mockOpenOAuthAuthorizationPopup.mockReturnValue(popup);
      mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthTimeoutError());
      renderWithRouter(<ServerCatalog />);
      const add = messages["mcpServer.catalog.addServer"].replace("{name}", "GitHub");
      await user.click(screen.getByRole("button", { name: add }));
      const form = await screen.findByRole("form", { name: add });
      for (const [label, value] of [
        ["issuerUrlLabel", "https://github.com"],
        ["scopesLabel", "repo"],
        ["clientIdLabel", "github-client"],
        ["clientSecretLabel", "github-secret"],
        ["authorizationUrlLabel", "https://github.com/login/oauth/authorize"],
        ["tokenUrlLabel", "https://github.com/login/oauth/access_token"],
      ] as const) {
        await user.type(
          within(form).getByLabelText(messages[`mcpServer.auth.oauth.${label}`], { exact: false }),
          value,
        );
      }
      await user.click(within(form).getByRole("button", { name: messages["common.button.save"] }));
      expect(await within(form).findByText(messages["mcpServer.oauth.setupTimeout"])).toBeVisible();
      expect(popup.close).not.toHaveBeenCalled();
      expect(
        within(form).getByRole("button", { name: messages["common.button.save"] }),
      ).toBeEnabled();
      expect(mockToggleEnabled).not.toHaveBeenCalled();
      mockTriggerOAuthAuthorization.mockResolvedValue({
        type: "oauth_callback",
        status: "success",
      });
      await user.click(within(form).getByRole("button", { name: messages["common.button.save"] }));
      await waitFor(() =>
        expect(mockToggleEnabled).toHaveBeenCalledWith("registered-server", true),
      );
      expect(mockFetchToolsAfterOAuth).toHaveBeenCalledWith("registered-server");
      expect(mockRegisterCatalogServer).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["en-US", en],
    ["es-ES", es],
    ["pt-BR", pt],
  ] as const)("localizes a catalog card timeout in %s", async (locale, messages) => {
    localStorage.setItem("user-locale", locale);
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [{ ...oauthServer, is_registered: true, gateway_id: "gateway-github" }],
          total: 1,
        },
      }),
    );
    mockGetOAuthStatuses.mockResolvedValue({
      statuses: {
        "gateway-github": {
          oauth_enabled: true,
          grant_type: "authorization_code",
          user_token_status: { status: "missing", authorized: false },
        },
      },
      failures: {},
    });
    mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthTimeoutError());
    renderWithRouter(<ServerCatalog />);
    const button = await screen.findByRole("button", {
      name: messages["mcpServer.status.authorizeTrigger"].replace("{name}", "GitHub"),
    });
    await user.click(button);
    expect(await screen.findByText(messages["mcpServer.oauth.timeout"])).toBeVisible();
    expect(button).toBeEnabled();
    expect(mockToggleEnabled).not.toHaveBeenCalled();
  });

  it("shows localized guidance with the provider description", async () => {
    const user = userEvent.setup();
    mockTriggerOAuthAuthorization.mockRejectedValue(
      new OAuthAuthorizationError("access_denied", "Provider denied the request"),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    const form = await screen.findByRole("form", { name: "Add GitHub" });
    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
    await user.type(within(form).getByLabelText(/^Client ID/i), "github-client");
    await user.type(within(form).getByLabelText(/^Client Secret/i), "github-secret");
    await user.type(
      within(form).getByLabelText(/^Authorization URL/i),
      "https://github.com/login/oauth/authorize",
    );
    await user.type(
      within(form).getByLabelText(/^Token URL/i),
      "https://github.com/login/oauth/access_token",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(
      await within(form).findByText(
        "The provider denied authorization. Authorize this server again. Provider message: Provider denied the request",
      ),
    ).toBeVisible();
    expect(within(form).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("falls back to the localized message when the provider sends no details", async () => {
    const user = userEvent.setup();
    mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthAuthorizationError());
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    const form = await screen.findByRole("form", { name: "Add GitHub" });
    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
    await user.type(within(form).getByLabelText(/^Client ID/i), "github-client");
    await user.type(within(form).getByLabelText(/^Client Secret/i), "github-secret");
    await user.type(
      within(form).getByLabelText(/^Authorization URL/i),
      "https://github.com/login/oauth/authorize",
    );
    await user.type(
      within(form).getByLabelText(/^Token URL/i),
      "https://github.com/login/oauth/access_token",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(
      await within(form).findByText(
        "OAuth connection failed. Check the configuration and try again.",
      ),
    ).toBeVisible();
    expect(within(form).queryByText("OAuth authorization failed")).not.toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("does not show a raw OAuth error code when the provider sends no description", async () => {
    const user = userEvent.setup();
    mockTriggerOAuthAuthorization.mockRejectedValue(new OAuthAuthorizationError("access_denied"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    const form = await screen.findByRole("form", { name: "Add GitHub" });
    await user.type(within(form).getByLabelText(/Issuer URL/i), "https://github.com");
    await user.type(within(form).getByLabelText(/^Scopes/i), "repo");
    await user.type(within(form).getByLabelText(/^Client ID/i), "github-client");
    await user.type(within(form).getByLabelText(/^Client Secret/i), "github-secret");
    await user.type(
      within(form).getByLabelText(/^Authorization URL/i),
      "https://github.com/login/oauth/authorize",
    );
    await user.type(
      within(form).getByLabelText(/^Token URL/i),
      "https://github.com/login/oauth/access_token",
    );
    await user.click(within(form).getByRole("button", { name: "Save" }));

    expect(
      await within(form).findByText(
        "The provider denied authorization. Authorize this server again.",
      ),
    ).toBeVisible();
    expect(within(form).queryByText("OAuth authorization failed")).not.toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("preserves filters, restores focus on cancel, and clears credentials on reopening", async () => {
    const user = userEvent.setup();
    const path = "/app/server-catalog?search=GitHub&provider=GitHub";
    renderWithRouter(<ServerCatalog />, path);
    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    expect(screen.getByRole("heading", { name: "Add GitHub" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^Filters/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for GitHub" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Client Secret/i), "temporary-secret");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(window.location.pathname + window.location.search).toBe(path);
    expect(screen.getByRole("button", { name: "Add GitHub" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    expect(screen.getByLabelText(/^Client Secret/i)).toHaveValue("");
  });

  it("focuses the catalog heading when the selected server disappears", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    await user.click(screen.getByRole("button", { name: "Add GitHub" }));
    mockUseQuery.mockImplementation((path) =>
      queryResult({
        data:
          path === "/oauth/callback-url"
            ? { redirectUri: "http://localhost:3000/oauth/callback" }
            : { ...response, servers: response.servers.filter((server) => server.id !== "oauth") },
      }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Server catalog" })).toHaveFocus();
  });

  it("offers API auth entries through the API-key add flow", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [{ ...apiKeyServer, id: "api", name: "API Service", auth_type: "API" }],
          total: 1,
        },
      }),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add API Service" }));
    expect(await screen.findByRole("dialog", { name: "Add API Service" })).toBeInTheDocument();
  });

  it("opens a read-only server details dialog", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    const actionsButton = screen.getByRole("button", { name: "Actions for Globalping" });
    await user.click(actionsButton);
    await user.click(screen.getByRole("menuitem", { name: "View details" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(within(dialog).getByText("jsDelivr")).toBeInTheDocument();
    expect(within(dialog).getByText("STREAMABLEHTTP")).toBeInTheDocument();
    expect(within(dialog).getByText("observability")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(actionsButton).toHaveFocus());

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    expect(mockRegisterCatalogServer).toHaveBeenCalledWith("open-available");
  });

  it("tests a connected catalog server and reports status plus latency", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Test connection" }));

    await waitFor(() =>
      expect(mockTestCatalogServer).toHaveBeenCalledWith("https://globalping.example/mcp"),
    );
    expect(
      await screen.findByText("Globalping connection succeeded with status 200 in 12 ms."),
    ).toBeVisible();
  });

  it("reports a failed connection distinctly from a successful connection", async () => {
    const user = userEvent.setup();
    mockTestCatalogServer.mockResolvedValue({ statusCode: 503, latencyMs: 12 });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Test connection" }));

    expect(
      await screen.findByText("Globalping connection failed with status 503 in 12 ms."),
    ).toBeVisible();
  });

  it("reports an empty connectivity response as a test error", async () => {
    const user = userEvent.setup();
    mockTestCatalogServer.mockResolvedValue(null);
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Test connection" }));

    expect(await screen.findByText("Unable to test Globalping. Try again.")).toBeVisible();
    expect(screen.queryByText(/status 0/i)).not.toBeInTheDocument();
  });

  it("keeps notifications from independent server mutations", async () => {
    const user = userEvent.setup();
    mockTestCatalogServer.mockResolvedValue({ statusCode: 503, latencyMs: 12 });
    mockRegisterCatalogServer.mockRejectedValue(new Error("Network error"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Test connection" }));
    await screen.findByText("Globalping connection failed with status 503 in 12 ms.");

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    expect(
      await screen.findByRole("button", {
        name: "Public Notes status: error adding server. Show details",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("Globalping connection failed with status 503 in 12 ms."),
    ).toBeVisible();
  });

  it("disables Test when OAuth configuration remains incomplete", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [{ ...openConnected, requires_oauth_config: true }],
          total: 1,
        },
      }),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));

    expect(screen.getByRole("menuitem", { name: "Test connection" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("hides connected-server mutations without their permissions", async () => {
    const user = userEvent.setup();
    authState.hasPermission.mockReturnValue(false);
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));

    expect(screen.queryByRole("menuitem", { name: "Test connection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Disconnect" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "View details" })).toBeInTheDocument();
  });

  it("loads disconnect impact for a caller allowed to delete but not test", async () => {
    const user = userEvent.setup();
    authState.hasPermission.mockImplementation((permission) => permission === "gateways.delete");
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    expect(screen.queryByRole("menuitem", { name: "Test connection" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));

    await waitFor(() =>
      expect(mockGetGatewayImpactPreview).toHaveBeenCalledWith("gateway-globalping"),
    );
  });

  it("confirms disconnect, shows affected virtual servers, then refetches catalog", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue(response);
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockGetGatewayImpactPreview.mockResolvedValue({
      gatewayId: "gateway-globalping",
      servers: [{ id: "virtual-1", name: "Production assistant" }],
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Production assistant")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    await waitFor(() =>
      expect(mockDisconnectCatalogGateway).toHaveBeenCalledWith("gateway-globalping"),
    );
    expect(refetch).toHaveBeenCalledOnce();
    expect(await screen.findByText("Globalping disconnected.")).toBeInTheDocument();
  });

  it("announces impact-preview loading to screen readers", async () => {
    const user = userEvent.setup();
    let resolvePreview: (preview: { gatewayId: string; servers: never[] }) => void;
    mockGetGatewayImpactPreview.mockReturnValue(
      new Promise((resolve) => {
        resolvePreview = resolve;
      }),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));

    const impactAnnouncement = screen.getByText("Checking affected virtual servers…", {
      selector: "[aria-live]",
    });
    expect(impactAnnouncement).toHaveAttribute("aria-live", "polite");
    expect(impactAnnouncement).toHaveAttribute("aria-atomic", "true");
    resolvePreview!({ gatewayId: "gateway-globalping", servers: [] });
  });

  it("distinguishes an empty impact preview from a failed preview", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    expect(await screen.findByText("No affected virtual servers found.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    mockGetGatewayImpactPreview.mockRejectedValue(new Error("Preview unavailable"));
    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));

    expect(
      await screen.findByText(
        "Could not check affected virtual servers. You can still disconnect this server.",
      ),
    ).toBeVisible();
  });

  it("waits for catalog state after an async disconnect", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue({
      ...response,
      servers: [{ ...openConnected, is_registered: false, gateway_id: null }],
    });
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockDisconnectCatalogGateway.mockResolvedValue({
      status: 202,
      data: { status: "deleting" },
      headers: new Headers({ "Retry-After": "0.001" }),
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    await waitFor(() => expect(refetch).toHaveBeenCalledOnce(), { timeout: 1_000 });
    expect(await screen.findByText("Globalping disconnected.")).toBeInTheDocument();
  });

  it("closes an accepted async disconnect and marks the card as disconnecting", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn(() => new Promise<CatalogListResponse>(() => {}));
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockDisconnectCatalogGateway.mockResolvedValue({
      status: 202,
      data: { status: "deleting" },
      headers: new Headers({ "Retry-After": "0.001" }),
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    const acceptedNotification = await screen.findByText("Globalping is disconnecting.");
    expect(acceptedNotification.closest('[role="status"]')).toBeVisible();
    expect(screen.getByText("Disconnecting…")).toHaveAttribute("role", "status");
  });

  it("retries async disconnect status without sending DELETE again", async () => {
    const user = userEvent.setup();
    const refetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("Temporary catalog failure"))
      .mockResolvedValue(response);
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockDisconnectCatalogGateway.mockClear();
    mockDisconnectCatalogGateway.mockResolvedValue({
      status: 202,
      data: { status: "deleting" },
      headers: new Headers({ "Retry-After": "0.001" }),
    });

    renderWithRouter(<ServerCatalog />);
    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");

    vi.useFakeTimers();
    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));

      await act(async () => {
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(
        screen.getByText("Globalping is still disconnecting. You can retry shortly."),
      ).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(
        screen.getByText("Globalping is still disconnecting. You can retry shortly."),
      ).toBeVisible();
      refetch.mockResolvedValue({
        ...response,
        servers: [{ ...openConnected, is_registered: false, gateway_id: null }],
      });
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });

      expect(screen.getByText("Globalping disconnected.")).toBeVisible();
      expect(mockDisconnectCatalogGateway).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports persistent catalog polling failures as errors", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockRejectedValue(new ApiError(500, null, "HTTP 500"));
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockDisconnectCatalogGateway.mockResolvedValue({
      status: 202,
      data: { status: "deleting" },
      headers: new Headers({ "Retry-After": "0.001" }),
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");

    vi.useFakeTimers();
    try {
      fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));
      await act(async () => {
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(screen.getByText("Unable to disconnect Globalping. Try again.")).toBeVisible();
      expect(refetch).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps catalog state unchanged when backend rejects disconnect ownership", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockDisconnectCatalogGateway.mockRejectedValue(
      new ApiError(403, { detail: "Only the owner can delete this gateway" }, "HTTP 403"),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Actions for Globalping" }));
    await user.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    expect(await screen.findByText("Unable to disconnect Globalping. Try again.")).toBeVisible();
    expect(refetch).not.toHaveBeenCalled();
    expect(screen.getAllByText("Connected")).toHaveLength(2);
  });

  it("reports catalog registration failures on the card that failed", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockRejectedValue(new Error("network detail must not leak"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    const indicator = await screen.findByRole("button", {
      name: "Public Notes status: error adding server. Show details",
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Public Notes" })).toBeEnabled();

    await user.click(indicator);

    expect(await screen.findByText("Unable to add this server. Try again.")).toBeVisible();
    expect(screen.queryByText(/network detail/i)).not.toBeInTheDocument();
  });

  it("shows the reason a rejected registration gives on the card that failed", async () => {
    const user = userEvent.setup();
    // server_id is empty rather than absent on every backend rejection.
    mockRegisterCatalogServer.mockResolvedValue({
      success: false,
      server_id: "",
      message: "Remote server error - the MCP server is experiencing issues",
    });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    const indicator = await screen.findByRole("button", {
      name: "Public Notes status: error adding server. Show details",
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await user.click(indicator);

    expect(
      await screen.findByText("Remote server error - the MCP server is experiencing issues"),
    ).toBeVisible();
  });

  it("falls back to generic copy where a rejected registration carries no message", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockResolvedValue({ success: false, server_id: "", message: "" });
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    await user.click(
      await screen.findByRole("button", {
        name: "Public Notes status: error adding server. Show details",
      }),
    );

    expect(await screen.findByText("Unable to add this server. Try again.")).toBeVisible();
  });

  it("announces an add failure with the reason the card indicator only shows silently", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockRejectedValue(new Error("network"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    const announcement = await screen.findByText(
      "Error adding Public Notes. Unable to add this server. Try again.",
    );
    expect(announcement).toHaveAttribute("aria-live", "polite");
  });

  it("reannounces a repeat failure and drops the announcement once the add succeeds", async () => {
    const user = userEvent.setup();
    let failSecondAttempt: (error: Error) => void = () => {};
    mockRegisterCatalogServer.mockRejectedValueOnce(new Error("network")).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failSecondAttempt = reject;
        }),
    );
    renderWithRouter(<ServerCatalog />);
    const liveRegion = () => document.querySelector("p[aria-live='polite']:not([role])");

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Error adding Public Notes"));

    // The second failure repeats the first message, so the region has to empty
    // while the attempt is in flight for there to be a change to announce.
    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    expect(liveRegion()).toBeEmptyDOMElement();

    failSecondAttempt(new Error("network"));
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Error adding Public Notes"));

    mockRegisterCatalogServer.mockResolvedValue({
      success: true,
      message: "Registered",
      server_id: "gw-public-notes",
    });
    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    await screen.findByRole("region", { name: "Expose components" });
    await user.click(screen.getByRole("button", { name: "Back to catalog" }));
    await waitFor(() => expect(liveRegion()).toBeEmptyDOMElement());
  });

  it("keeps a failure announced while an unrelated server is added", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [...response.servers, { ...openAvailable, id: "open-other", name: "Team Wiki" }],
          total: 5,
        },
      }),
    );
    mockRegisterCatalogServer
      .mockRejectedValueOnce(new Error("network"))
      .mockImplementationOnce(() => new Promise(() => {}));
    renderWithRouter(<ServerCatalog />);
    const liveRegion = () => document.querySelector("p[aria-live='polite']:not([role])");

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    await waitFor(() => expect(liveRegion()).toHaveTextContent("Error adding Public Notes"));

    // Every add flow clears, but the announcement belongs to the server that failed.
    await user.click(screen.getByRole("button", { name: "Add Team Wiki" }));

    expect(liveRegion()).toHaveTextContent("Error adding Public Notes");
  });

  it("retires the card error once the reason has been read", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockRejectedValueOnce(new Error("network"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    const indicator = await screen.findByRole("button", {
      name: "Public Notes status: error adding server. Show details",
    });

    await user.click(indicator);
    expect(await screen.findByRole("dialog")).toBeVisible();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(
      screen.queryByRole("button", {
        name: "Public Notes status: error adding server. Show details",
      }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add Public Notes" })).toHaveFocus(),
    );
  });

  it("clears the card error when the add is retried", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockRejectedValueOnce(new Error("first attempt failed"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));
    await screen.findByRole("button", {
      name: "Public Notes status: error adding server. Show details",
    });

    mockRegisterCatalogServer.mockResolvedValue({
      success: true,
      message: "Registered",
      server_id: "gw-public-notes",
    });
    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: "Public Notes status: error adding server. Show details",
        }),
      ).not.toBeInTheDocument(),
    );
  });

  it("registers an available server then refetches authoritative gateway state", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue(undefined);
    const setData = vi.fn();
    mockUseQuery.mockReturnValue(queryResult({ refetch, setData }));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    await waitFor(() => expect(mockRegisterCatalogServer).toHaveBeenCalledWith("open-available"));
    expect(setData).toHaveBeenCalledOnce();
    const updateCatalog = setData.mock.calls[0][0] as (
      current: CatalogListResponse | undefined,
    ) => CatalogListResponse | undefined;
    expect(
      updateCatalog(response)?.servers.find((server) => server.id === openAvailable.id),
    ).toMatchObject({ is_registered: true, gateway_id: "registered-server" });
    expect(refetch).toHaveBeenCalledOnce();
    expect(screen.getByRole("region", { name: "Expose components" })).toHaveAttribute(
      "data-gateway-id",
      "registered-server",
    );
  });

  it("opens an API-key dialog and submits catalog registration fields", async () => {
    const user = userEvent.setup();
    const setData = vi.fn();
    mockUseQuery.mockReturnValue(queryResult({ setData }));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));

    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.type(within(dialog).getByLabelText("Custom name (optional)"), "My Secret Service");
    await user.type(within(dialog).getByLabelText(/^API key/), "test-api-key"); // pragma: allowlist secret
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    await waitFor(() =>
      expect(mockRegisterCatalogServer).toHaveBeenCalledWith("api-key", {
        name: "My Secret Service",
        api_key: "test-api-key", // pragma: allowlist secret
        visibility: "private",
        team_id: null,
      }),
    );
    expect(setData).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Add Secret Service" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Expose components" })).toHaveAttribute(
      "data-gateway-id",
      "registered-server",
    );
  });

  it("requires an API key before registration", async () => {
    const user = userEvent.setup();
    const registrationCallCount = mockRegisterCatalogServer.mock.calls.length;
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    expect(await within(dialog).findByText("API key is required.")).toBeInTheDocument();
    expect(mockRegisterCatalogServer).toHaveBeenCalledTimes(registrationCallCount);
  });

  it("closes the API-key dialog when cancelled", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("dialog", { name: "Add Secret Service" })).not.toBeInTheDocument();
  });

  it("keeps the API-key dialog open while registration is submitting", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockImplementation(() => new Promise(() => {}));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.type(within(dialog).getByLabelText(/^API key/), "test-api-key"); // pragma: allowlist secret
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    expect(within(dialog).getByRole("button", { name: "Adding…" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Add Secret Service" })).toBeInTheDocument();
  });

  it("surfaces a registration failure inside the API-key dialog rather than behind it", async () => {
    const user = userEvent.setup();
    mockRegisterCatalogServer.mockRejectedValue(new Error("network detail must not leak"));
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.type(within(dialog).getByLabelText(/^API key/), "test-api-key"); // pragma: allowlist secret
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Unable to add this server. Try again.",
    );
    expect(screen.getByRole("dialog", { name: "Add Secret Service" })).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("keeps rejected API-key settings visible with inline conflict feedback", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue(undefined);
    mockUseQuery.mockReturnValue(queryResult({ refetch }));
    mockRegisterCatalogServer.mockRejectedValue(
      new ApiError(409, { detail: "Server already registered" }, "HTTP 409"),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.type(within(dialog).getByLabelText(/^API key/), "test-api-key"); // pragma: allowlist secret
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Your submitted settings were not saved",
    );
    expect(screen.getByRole("dialog", { name: "Add Secret Service" })).toBeVisible();
    expect(within(dialog).getByLabelText(/^API key/)).toHaveValue("test-api-key");
    expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
    expect(refetch).toHaveBeenCalled();
  });

  it("requires a team before submitting team-visible catalog registration", async () => {
    const user = userEvent.setup();
    const registrationCallCount = mockRegisterCatalogServer.mock.calls.length;
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.click(within(dialog).getByRole("combobox", { name: "Visibility" }));
    await user.click(screen.getByRole("option", { name: "Team" }));
    await user.type(within(dialog).getByLabelText(/^API key/), "test-api-key"); // pragma: allowlist secret
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    expect(await within(dialog).findByText("Select a team.")).toBeInTheDocument();
    expect(mockRegisterCatalogServer).toHaveBeenCalledTimes(registrationCallCount);
  });

  it("submits selected team for team-visible catalog registration", async () => {
    const user = userEvent.setup();
    teamScopeState.teams = [
      { id: "team-alpha", name: "Alpha team" },
      { id: "team-beta", name: "Beta team" },
    ] as Team[];
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Secret Service" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Secret Service" });
    await user.click(within(dialog).getByRole("combobox", { name: "Visibility" }));
    await user.click(screen.getByRole("option", { name: "Team" }));
    await user.click(within(dialog).getByRole("combobox", { name: /^Team/ }));
    await user.click(screen.getByRole("option", { name: "Alpha team" }));
    await user.type(within(dialog).getByLabelText(/^API key/), "test-api-key"); // pragma: allowlist secret
    await user.click(within(dialog).getByRole("button", { name: "Add server" }));

    await waitFor(() =>
      expect(mockRegisterCatalogServer).toHaveBeenCalledWith("api-key", {
        name: null,
        api_key: "test-api-key", // pragma: allowlist secret
        visibility: "team",
        team_id: "team-alpha",
      }),
    );
    expect(teamScopeState.onTeamChange).toHaveBeenCalledWith("team-alpha");
  });

  it("refreshes the catalog on an Open conflict without opening exposure or a success banner", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue(undefined);
    const setData = vi.fn();
    mockUseQuery.mockReturnValue(queryResult({ refetch, setData }));
    mockRegisterCatalogServer.mockRejectedValue(
      new ApiError(409, { detail: "Server already registered" }, "HTTP 409"),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
    expect(screen.queryByText("Public Notes is already connected.")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Expose components" })).not.toBeInTheDocument();
    expect(setData).not.toHaveBeenCalled();
    expect(refetch).toHaveBeenCalledOnce();
    expect(screen.queryByText("Server already registered")).not.toBeInTheDocument();
  });

  it("removes a stale catalog entry after a registration 404 and refreshes", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue(undefined);
    const setData = vi.fn();
    mockUseQuery.mockReturnValue(queryResult({ refetch, setData }));
    mockRegisterCatalogServer.mockRejectedValue(
      new ApiError(404, { detail: "Catalog server not found" }, "HTTP 404"),
    );
    renderWithRouter(<ServerCatalog />);

    await user.click(screen.getByRole("button", { name: "Add Public Notes" }));

    const notification = await screen.findByRole("alert");
    expect(notification).toHaveTextContent("Public Notes is no longer available in the catalog.");
    await waitFor(() => expect(notification).toHaveFocus());
    expect(setData).toHaveBeenCalledOnce();
    const updateCatalog = setData.mock.calls[0][0] as (
      current: CatalogListResponse | undefined,
    ) => CatalogListResponse | undefined;
    expect(updateCatalog(response)?.servers).not.toContainEqual(openAvailable);
    expect(updateCatalog(response)?.total).toBe(3);
    expect(refetch).toHaveBeenCalledOnce();
    expect(screen.queryByText("Catalog server not found")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Server catalog" })).toHaveFocus(),
    );
  });

  it("tracks concurrent registrations independently", async () => {
    const user = userEvent.setup();
    const secondAvailable = {
      ...openAvailable,
      id: "open-weather",
      name: "Public Weather",
    };
    let resolveNotes!: (value: Awaited<ReturnType<typeof registerCatalogServer>>) => void;
    let resolveWeather!: (value: Awaited<ReturnType<typeof registerCatalogServer>>) => void;
    mockRegisterCatalogServer.mockImplementation(
      (id) =>
        new Promise((resolve) => {
          if (id === openAvailable.id) resolveNotes = resolve;
          if (id === secondAvailable.id) resolveWeather = resolve;
        }),
    );
    const refetch = vi.fn();
    const setData = vi.fn();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: { ...response, servers: [openAvailable, secondAvailable], total: 2 },
        refetch,
        setData,
      }),
    );
    renderWithRouter(<ServerCatalog />);

    const notesCard = screen.getByRole("heading", { name: "Public Notes" }).closest("article")!;
    const weatherCard = screen.getByRole("heading", { name: "Public Weather" }).closest("article")!;
    await user.click(within(notesCard).getByRole("button", { name: "Add Public Notes" }));
    await user.click(within(weatherCard).getByRole("button", { name: "Add Public Weather" }));

    expect(within(notesCard).getByRole("button", { name: "Adding Public Notes…" })).toBeDisabled();
    expect(
      within(weatherCard).getByRole("button", { name: "Adding Public Weather…" }),
    ).toBeDisabled();

    resolveWeather({ success: true, server_id: "weather", message: "Registered" });
    await waitFor(() => expect(setData).toHaveBeenCalledTimes(1));
    expect(within(notesCard).getByRole("button", { name: "Adding Public Notes…" })).toBeDisabled();

    resolveNotes({ success: true, server_id: "notes", message: "Registered" });
    await waitFor(() => expect(setData).toHaveBeenCalledTimes(2));
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("shows connected status in details opened from the action menu", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({ data: { ...response, servers: [{ ...openAvailable, is_registered: true }] } }),
    );
    renderWithRouter(<ServerCatalog />);

    const actionsButton = screen.getByRole("button", { name: "Actions for Public Notes" });
    await user.click(actionsButton);
    await user.click(screen.getByRole("menuitem", { name: "View details" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Connected")).toBeInTheDocument();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it("renders safe remote logos and falls back when loading fails", () => {
    const logoUrl = "https://cdn.example/globalping.svg";
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [{ ...openConnected, logo_url: logoUrl }],
          total: 1,
        },
      }),
    );

    const { container } = renderWithRouter(<ServerCatalog />);
    const logo = container.querySelector(`img[src="${logoUrl}"]`);

    expect(logo).toBeInTheDocument();
    fireEvent.error(logo!);
    expect(container.querySelector(`img[src="${logoUrl}"]`)).not.toBeInTheDocument();
    expect(container.querySelector(".bg-catalog-icon-tile svg")).toBeInTheDocument();
  });

  it("rejects non-HTTPS catalog logos", () => {
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [{ ...openConnected, logo_url: "http://tracking.example/logo.svg" }],
          total: 1,
        },
      }),
    );

    const { container } = renderWithRouter(<ServerCatalog />);

    expect(container.querySelector("img")).not.toBeInTheDocument();
    expect(container.querySelector(".bg-catalog-icon-tile svg")).toBeInTheDocument();
  });

  it("uses a labelled pressed-button group for catalog views", () => {
    renderWithRouter(<ServerCatalog />);

    const viewOptions = screen.getByRole("group", { name: "Catalog view" });
    expect(within(viewOptions).getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(viewOptions).getByRole("button", { name: "Connected" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("restores search and installed state from the URL", () => {
    renderWithRouter(
      <ServerCatalog />,
      "/app/server-catalog?search=global&show_registered_only=true",
    );

    expect(screen.getByRole("button", { name: "Connected" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("searchbox", { name: "Search MCP servers" })).toHaveValue("global");
    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Public Notes" })).not.toBeInTheDocument();
  });

  it("updates URL state for search and tabs", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    const pushState = vi.spyOn(window.history, "pushState");
    const replaceState = vi.spyOn(window.history, "replaceState");

    await user.type(screen.getByRole("searchbox", { name: "Search MCP servers" }), "notes");
    expect(replaceState).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Public Notes" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Globalping" })).not.toBeInTheDocument();

    await waitFor(() => expect(window.location.search).toContain("search=notes"));
    expect(replaceState).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Connected" }));
    expect(window.location.search).toContain("show_registered_only=true");
    expect(
      screen.getByText("No MCP servers match the active search and filters."),
    ).toBeInTheDocument();
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalled();

    pushState.mockRestore();
    replaceState.mockRestore();
  });

  it("filters by category and reflects it in the URL", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();

    await selectSectionOption(user, "Categories", "Productivity");
    expect(screen.getByRole("checkbox", { name: "Security" })).toBeInTheDocument();

    await waitFor(() => expect(window.location.search).toContain("category=Productivity"));
    expect(screen.getByRole("heading", { name: "Public Notes" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Globalping" })).not.toBeInTheDocument();
  });

  it("opens with Providers expanded and the other sections on All", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);

    const providers = getFilterSection("Providers");
    expect(within(providers).getByRole("radio", { name: "Select" })).toBeChecked();
    expect(within(providers).getByRole("checkbox", { name: "jsDelivr" })).toBeInTheDocument();

    const categories = getFilterSection("Categories");
    expect(within(categories).getByRole("radio", { name: "All" })).toBeChecked();
    expect(within(categories).queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("still shows Providers on All after reopening the popover", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Providers", "jsDelivr");

    // All drops the provider filter, so what it commits is indistinguishable
    // from never having chosen: only the section's own mode remembers.
    await user.click(within(getFilterSection("Providers")).getByRole("radio", { name: "All" }));
    await waitFor(() => expect(window.location.search).not.toContain("provider="));

    await user.keyboard("{Escape}");
    await openFilters(user);

    const providers = getFilterSection("Providers");
    expect(within(providers).getByRole("radio", { name: "All" })).toBeChecked();
    expect(within(providers).queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("keeps the popover open and the grid live while options are ticked", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Categories", "Productivity");

    // A non-modal popover leaves the grid behind it visible, so the filtered
    // results are queryable straight away.
    expect(screen.getByRole("dialog", { name: "Filters" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Public Notes" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Globalping" })).not.toBeInTheDocument();
  });

  it("drops every section at once with Clear all", async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <ServerCatalog />,
      "/app/server-catalog?provider=jsDelivr&tags=network&category=Monitoring&search=ping",
    );

    await openFilters(user);
    await user.click(screen.getByRole("button", { name: "Clear all" }));

    const params = new URLSearchParams(window.location.search);
    expect(params.has("provider")).toBe(false);
    expect(params.has("tags")).toBe(false);
    expect(params.has("category")).toBe(false);
    // Search sits outside the popover, so Clear all leaves it alone.
    expect(params.get("search")).toBe("ping");
    expect(screen.getByRole("button", { name: /^Filters$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear all" })).not.toBeInTheDocument();
  });

  it("hides Clear all until a section filter is set", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    expect(screen.queryByRole("button", { name: "Clear all" })).not.toBeInTheDocument();

    await selectSectionOption(user, "Providers", "jsDelivr");
    expect(screen.getByRole("button", { name: "Clear all" })).toBeInTheDocument();
  });

  it("expands one section at a time and reopens a collapsed one on Select", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Providers", "jsDelivr");

    // Opening Categories collapses Providers down to its Select row and count.
    await user.click(within(getFilterSection("Categories")).getByRole("radio", { name: "Select" }));
    const providers = getFilterSection("Providers");
    expect(within(providers).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(providers).getByRole("radio", { name: "Select" })).toBeChecked();
    expect(
      within(getFilterSection("Categories")).getByRole("checkbox", { name: "Productivity" }),
    ).toBeInTheDocument();

    // Clicking the already-checked Select radio reopens the collapsed section.
    await user.click(within(getFilterSection("Providers")).getByRole("radio", { name: "Select" }));
    expect(
      within(getFilterSection("Providers")).getByRole("checkbox", { name: "jsDelivr" }),
    ).toBeChecked();
    expect(within(getFilterSection("Categories")).queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("announces how many options a collapsed section has selected", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Providers", "jsDelivr");
    await selectSectionOption(user, "Providers", "Example");

    // Collapse Providers by expanding another section: its count badge is the
    // only thing left on screen saying it is filtered.
    await user.click(within(getFilterSection("Categories")).getByRole("radio", { name: "Select" }));
    const select = within(getFilterSection("Providers")).getByRole("radio", { name: "Select" });
    expect(select).toHaveAccessibleDescription("2 selected");
  });

  it("supports repeatable OR tag filters", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Tags", "network");
    await selectSectionOption(user, "Tags", "documents");

    const params = new URLSearchParams(window.location.search);
    expect(params.getAll("tags")).toEqual(["network", "documents"]);
    expect(screen.getByRole("button", { name: "Filters, 2 active" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Public Notes" })).toBeInTheDocument();
  });

  it("offers filters owned by API-key catalog servers", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    // Providers opens expanded, so its options are on screen straight away.
    expect(screen.getByRole("checkbox", { name: "SecureCo" })).toBeInTheDocument();

    await user.click(within(getFilterSection("Tags")).getByRole("radio", { name: "Select" }));
    expect(screen.getByRole("checkbox", { name: "security" })).toBeInTheDocument();
  });

  it("filters by several providers at once", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Providers", "jsDelivr");

    let params = new URLSearchParams(window.location.search);
    expect(params.getAll("provider")).toEqual(["jsDelivr"]);
    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Public Notes" })).not.toBeInTheDocument();

    await selectSectionOption(user, "Providers", "Example");

    params = new URLSearchParams(window.location.search);
    expect(params.getAll("provider")).toEqual(["jsDelivr", "Example"]);
    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Public Notes" })).toBeInTheDocument();
  });

  it("filters by authentication type and reflects it in the URL", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Authentication", "API Key");

    expect(
      within(getFilterSection("Authentication")).getByRole("checkbox", { name: "Open" }),
    ).toBeInTheDocument();
    expect(
      within(getFilterSection("Authentication")).getByRole("checkbox", { name: "API Key" }),
    ).toBeChecked();
    // "API" and "API Key" both mean API-key auth and collapse into one option, so
    // there is no separate "API" checkbox to find here.
    expect(
      within(getFilterSection("Authentication")).queryByRole("checkbox", { name: "API" }),
    ).not.toBeInTheDocument();
    expect(new URLSearchParams(window.location.search).getAll("auth_type")).toEqual(["apiKey"]);
    expect(screen.getByRole("heading", { name: "Secret Service" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Globalping" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Public Notes" })).not.toBeInTheDocument();
  });

  it("groups raw 'API' servers under the same API Key filter option", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({
        data: {
          ...response,
          servers: [
            openConnected,
            openAvailable,
            { ...apiKeyServer, id: "api", name: "API Service", auth_type: "API" },
          ],
          total: 3,
        },
      }),
    );
    renderWithRouter(<ServerCatalog />);

    await openFilters(user);
    await selectSectionOption(user, "Authentication", "API Key");

    expect(screen.getByRole("heading", { name: "API Service" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Globalping" })).not.toBeInTheDocument();
  });

  it("restores repeated category and provider params from the URL", async () => {
    const user = userEvent.setup();
    renderWithRouter(
      <ServerCatalog />,
      "/app/server-catalog?category=Monitoring&category=Productivity&provider=jsDelivr",
    );

    expect(screen.getByRole("button", { name: "Filters, 3 active" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Globalping" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Public Notes" })).not.toBeInTheDocument();

    await openFilters(user);
    expect(
      within(getFilterSection("Providers")).getByRole("checkbox", { name: "jsDelivr" }),
    ).toBeChecked();
    expect(
      within(getFilterSection("Providers")).getByRole("checkbox", { name: "Example" }),
    ).not.toBeChecked();

    // Categories restores its selections too, but only once expanded: the panel
    // shows one section's options at a time.
    await user.click(within(getFilterSection("Categories")).getByRole("radio", { name: "Select" }));
    expect(
      within(getFilterSection("Categories")).getByRole("checkbox", { name: "Monitoring" }),
    ).toBeChecked();
    expect(
      within(getFilterSection("Categories")).getByRole("checkbox", { name: "Productivity" }),
    ).toBeChecked();
  });

  it("clears only the section switched back to All", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />, "/app/server-catalog?provider=jsDelivr&tags=network");

    await openFilters(user);
    await user.click(within(getFilterSection("Providers")).getByRole("radio", { name: "All" }));

    const params = new URLSearchParams(window.location.search);
    expect(params.has("provider")).toBe(false);
    expect(params.getAll("tags")).toEqual(["network"]);
    expect(screen.getByRole("button", { name: "Filters, 1 active" })).toBeInTheDocument();
  });

  it("shows no active filter count on a fresh page", () => {
    renderWithRouter(<ServerCatalog />);

    expect(screen.getByRole("button", { name: /^Filters$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Filters, \d+ active/ })).not.toBeInTheDocument();
  });

  it("commits each section as it is ticked, without adding history entries", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />);
    const pushState = vi.spyOn(window.history, "pushState");
    const replaceState = vi.spyOn(window.history, "replaceState");

    await openFilters(user);
    await selectSectionOption(user, "Providers", "jsDelivr");
    await selectSectionOption(user, "Categories", "Monitoring");
    await selectSectionOption(user, "Authentication", "Open");
    await selectSectionOption(user, "Tags", "network");

    expect(replaceState).toHaveBeenCalledTimes(4);
    expect(pushState).not.toHaveBeenCalled();

    const params = new URLSearchParams(window.location.search);
    expect(params.getAll("provider")).toEqual(["jsDelivr"]);
    expect(params.getAll("category")).toEqual(["Monitoring"]);
    expect(params.getAll("auth_type")).toEqual(["open"]);
    expect(params.getAll("tags")).toEqual(["network"]);

    pushState.mockRestore();
    replaceState.mockRestore();
  });

  it("restores auth-type filters from the URL and preserves them on navigation", async () => {
    const user = userEvent.setup();
    renderWithRouter(<ServerCatalog />, "/app/server-catalog?auth_type=API+Key");

    await openFilters(user);
    await user.click(
      within(getFilterSection("Authentication")).getByRole("radio", { name: "Select" }),
    );

    expect(
      within(getFilterSection("Authentication")).getByRole("checkbox", { name: "API Key" }),
    ).toBeChecked();
    expect(screen.getByRole("heading", { name: "Secret Service" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Public Notes" })).not.toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search MCP servers" }), "secret");

    await waitFor(() => expect(window.location.search).toContain("search=secret"));
    expect(new URLSearchParams(window.location.search).getAll("auth_type")).toEqual(["API Key"]);
  });

  it("shows explicit disabled and generic error states with retry", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({ data: undefined, error: { message: "HTTP 404", status: 404 } }),
    );
    const { unmount } = renderWithRouter(<ServerCatalog />);

    expect(screen.getByText("Server catalog is disabled for this gateway.")).toBeInTheDocument();

    unmount();
    const refetch = vi.fn().mockResolvedValue(response);
    mockUseQuery.mockReturnValue(
      queryResult({ data: undefined, error: { message: "HTTP 500", status: 500 }, refetch }),
    );
    renderWithRouter(<ServerCatalog />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unable to load server catalog. Try again.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("shows API-key catalog entries", () => {
    mockUseQuery.mockReturnValue(
      queryResult({ data: { ...response, servers: [apiKeyServer], total: 1 } }),
    );

    renderWithRouter(<ServerCatalog />);

    expect(screen.getByRole("heading", { name: "Secret Service" })).toBeInTheDocument();
  });

  it("shows a dedicated empty state when no Open servers are connected", async () => {
    const user = userEvent.setup();
    mockUseQuery.mockReturnValue(
      queryResult({ data: { ...response, servers: [openAvailable, apiKeyServer], total: 2 } }),
    );

    renderWithRouter(<ServerCatalog />);
    await user.click(screen.getByRole("button", { name: "Connected" }));

    expect(screen.getByText("No MCP server catalog options are connected.")).toBeInTheDocument();
    expect(
      screen.queryByText("No MCP servers match the active search and filters."),
    ).not.toBeInTheDocument();
  });
});
