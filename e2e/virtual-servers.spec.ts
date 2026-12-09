import { test, expect } from "./fixtures/api-mock";
import { APP } from "./utils/paths";
import type { VirtualServer } from "../src/types/server";
import type { Tool } from "../src/types/tool";
import type { Page } from "@playwright/test";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface PreviewRequest {
  arguments?: Record<string, unknown>;
  server_id?: string;
}

const MOCK_VIRTUAL_SERVER: VirtualServer = {
  id: "76c7b637dafc4d7197f14817ddffeda9", // pragma: allowlist secret
  name: "testVS",
  description: "Test virtual server",
  icon: "",
  createdAt: "2026-04-28T15:41:31.233166",
  updatedAt: "2026-04-28T15:41:31.233168",
  enabled: true,
  associatedTools: [],
  associatedToolIds: ["tool1", "tool2"],
  associatedResources: ["resource1"],
  associatedPrompts: ["prompt1"],
  associatedA2aAgents: [],
  metrics: null,
  tags: ["public", "enabled"],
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
  teamId: "0a9b06bd22974fe386dcacb18548ed61", // pragma: allowlist secret
  team: "Platform Administrator's Team",
  ownerEmail: "admin@example.com",
  visibility: "public",
  oauthEnabled: false,
  oauthConfig: null,
};

const MOCK_VIRTUAL_SERVER_DETAILS: VirtualServer = {
  ...MOCK_VIRTUAL_SERVER,
  description: "Virtual server endpoint: developer tooling server exposing repository workflows.",
  associatedTools: ["Get Repo Issues", "Create New Issue"],
  associatedToolIds: ["GITHUB_GET_REPO_ISSUES", "GITHUB_CREATE_ISSUE"],
  associatedResources: ["github://repo/{owner}/{repo}"],
  associatedPrompts: ["summarize_pull_request"],
  tags: [{ id: "tag-development", label: "development" }],
};

const MOCK_MCP_SERVER = {
  id: "mcp-gateway-1",
  name: "github-mcp",
  url: "http://localhost:9000",
  transport: "SSE",
  enabled: true,
  reachable: true,
  visibility: "public",
  tool_count: 1,
  resource_count: 1,
  prompt_count: 1,
  created_at: "2026-04-28T15:41:31.233166",
  updated_at: "2026-04-28T15:41:31.233168",
};

const MOCK_MCP_SERVER_2 = {
  ...MOCK_MCP_SERVER,
  id: "mcp-gateway-2",
  name: "slack-mcp",
  url: "http://localhost:9001",
  visibility: "team",
  tool_count: 2,
  resource_count: 1,
  prompt_count: 1,
};

function makeTryItTool(overrides: Partial<Tool> = {}): Tool {
  return {
    id: "tool-search",
    name: "github.search_issues",
    originalName: "search_issues",
    description: "Search repository issues",
    originalDescription: "Search repository issues",
    title: "Search issues",
    displayName: "Search issues",
    gatewayId: "mcp-gateway-1",
    gatewaySlug: "github-mcp",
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
    createdAt: "2026-04-10T10:00:00Z",
    updatedAt: "2026-04-10T10:00:00Z",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string" },
        limit: { type: "integer" },
      },
    },
    outputSchema: { type: "object" },
    ...overrides,
  };
}

async function routeVirtualServerTryIt(page: Page, tools: Tool[]) {
  await page.route("**/v1/virtual-servers?*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
    });
  });
  await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
    });
  });
  await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}/tools?*`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ tools }),
    });
  });
  await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}/resources?*`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ resources: [] }),
    });
  });
  await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}/prompts?*`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ prompts: [] }),
    });
  });
  await page.route("**/v1/mcp-servers?*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ gateways: [MOCK_MCP_SERVER] }),
    });
  });
}

async function openVirtualServerToolTest(page: Page) {
  await page.getByRole("button", { name: "Actions for testVS" }).click();
  await page.getByRole("menuitem", { name: "View details" }).click();

  const panel = page.getByRole("region", { name: "testVS details" });
  await expect(panel.getByRole("tab", { name: "Try it" })).toHaveAttribute("aria-selected", "true");
  await panel.getByRole("tab", { name: "Components" }).click();
  await panel.getByRole("button", { name: "Actions for Search issues" }).click();
  const testAction = page.getByRole("menuitem", { name: "Test" });
  await expect(testAction.locator("svg")).toHaveCount(0);
  await testAction.click();
  await expect(panel.getByRole("heading", { name: "Test tool" })).toBeFocused();
  return panel;
}

test.describe("Virtual Servers page", () => {
  test.beforeEach(async ({ page, apiMock }) => {
    // Mock authentication
    await apiMock.mockSession();
    await apiMock.mockPermissions();

    // The server form lists gateway-less (REST) tools; default to none.
    await page.route("**/tools?*gateway_id=null*", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });

    // Set auth token in sessionStorage
    await page.addInitScript(() => {
      sessionStorage.setItem("mcpgateway_token", "mock-token-12345");
    });
  });

  test("shows connect source card when no virtual servers exist", async ({ page }) => {
    // Mock empty servers response
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await expect(page.getByRole("heading", { name: "Virtual servers" })).toBeVisible();
    const mainContent = page.getByRole("main");
    await expect(
      mainContent.getByRole("button", { name: /Create server Make external sources/i }),
    ).toBeVisible();
    await expect(page.getByTestId("virtual-server-card")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Connect a source" })).toHaveCount(0);
    await expect(mainContent.getByText("MCP server", { exact: true })).toHaveCount(0);
    await expect(mainContent.getByText("Virtual Server", { exact: true })).toHaveCount(0);
  });

  test("hides connect source card when the caller lacks servers.create", async ({
    page,
    apiMock,
  }) => {
    await apiMock.mockPermissions({ permissions: ["servers.read"] });
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await expect(page.getByRole("heading", { name: "Virtual servers" })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Create server Make external sources/i }),
    ).not.toBeVisible();
  });

  test("navigates to create server UI when connect source card is clicked", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: /Create server Make external sources/i }).click();

    await expect(page).toHaveURL(/\/app\/gateways\/create-server$/);
  });

  test("validates required fields before continuing from create server details", async ({
    page,
  }) => {
    await page.goto("/app/gateways/create-server");

    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByText("Server name is required.")).toBeVisible();
    await expect(page).toHaveURL(/\/app\/gateways\/create-server$/);
  });

  test("creates a virtual server when source selection is skipped", async ({ page }) => {
    let createPayload: unknown = null;

    await page.route("**/v1/virtual-servers", async (route) => {
      expect(route.request().method()).toBe("POST");
      createPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...MOCK_VIRTUAL_SERVER,
          id: "created-without-sources",
          name: "Private workflow server",
          visibility: "private",
          oauthEnabled: true,
          associatedToolIds: [],
          associatedResources: [],
          associatedPrompts: [],
        }),
      });
    });

    await page.goto("/app/gateways/create-server");
    await page.getByText("Private", { exact: true }).click();
    await expect(page.getByRole("radio", { name: "Private" })).toBeChecked();
    await page.getByLabel("Name").fill("Private workflow server");
    await page.getByRole("switch", { name: "Require OAuth for inbound clients" }).click();
    await page.getByRole("button", { name: "Optional configuration" }).click();
    await page.getByLabel("Tags").fill("security, qa");
    await page.getByLabel("Virtual server description").fill("Routes secured workflow tools.");
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page.getByRole("heading", { name: "Connect a source" })).toBeVisible();
    await page.getByRole("button", { name: "Skip for now" }).click();

    await expect.poll(() => createPayload).not.toBeNull();
    expect(createPayload).toMatchObject({
      server: {
        name: "Private workflow server",
        description: "Routes secured workflow tools.",
        tags: ["security", "qa"],
        associated_tools: [],
        associated_resources: [],
        associated_prompts: [],
        visibility: "private",
        oauth_enabled: true,
        oauth_config: {},
      },
      visibility: "private",
    });
    await expect(page).toHaveURL(/\/app\/gateways$/);
  });

  test("shows create API errors and allows retry from source selection", async ({ page }) => {
    let requestCount = 0;

    await page.route("**/v1/virtual-servers", async (route) => {
      expect(route.request().method()).toBe("POST");
      requestCount += 1;
      if (requestCount === 1) {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Virtual server name already exists" }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...MOCK_VIRTUAL_SERVER, id: "retry-created" }),
      });
    });

    await page.goto("/app/gateways/create-server");
    await page.getByLabel("Name").fill("Duplicate server");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Skip for now" }).click();

    await expect(page.getByRole("alert")).toHaveText("Virtual server name already exists");

    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect.poll(() => requestCount).toBe(2);
    await expect(page).toHaveURL(/\/app\/gateways$/);
  });

  test("shows empty and failed MCP source states during source selection", async ({ page }) => {
    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [] }),
      });
    });

    await page.goto("/app/gateways/create-server");
    await page.getByLabel("Name").fill("No source server");
    await page.getByRole("button", { name: "Continue" }).click();
    await page
      .getByRole("button", {
        name: "Add tools, resources, prompts, and agents from connected sources",
      })
      .click();

    await expect(page.getByText("No MCP servers or agents found.")).toBeVisible();

    await page.unroute("**/v1/mcp-servers?*");
    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Unable to load MCP servers" }),
      });
    });

    await page.reload();
    await page.getByLabel("Name").fill("Failed source server");
    await page.getByRole("button", { name: "Continue" }).click();
    await page
      .getByRole("button", {
        name: "Add tools, resources, prompts, and agents from connected sources",
      })
      .click();

    await expect(page.getByRole("alert")).toHaveText("HTTP 500");
  });

  test("shows component fetch errors before creating from selected MCP sources", async ({
    page,
  }) => {
    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [MOCK_MCP_SERVER] }),
      });
    });
    await page.route("**/tools?*", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Unable to load tools" }),
      });
    });
    await page.route("**/resources?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ resources: [] }),
      });
    });
    await page.route("**/prompts?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ prompts: [] }),
      });
    });

    await page.goto("/app/gateways/create-server");
    await page.getByLabel("Name").fill("Broken component server");
    await page.getByRole("button", { name: "Continue" }).click();
    await page
      .getByRole("button", {
        name: "Add tools, resources, prompts, and agents from connected sources",
      })
      .click();
    await page.getByRole("checkbox", { name: "Select github-mcp" }).check();
    await page.getByRole("button", { name: "Submit" }).click();

    await expect(page.getByRole("alert")).toHaveText("github-mcp: Unable to load tools");
    await expect(page).toHaveURL(/\/app\/gateways\/create-server$/);
  });

  test("shows virtual servers list when servers exist", async ({ page }) => {
    // Mock servers response with data
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    // Check for virtual servers heading
    await expect(page.getByRole("heading", { name: "Virtual servers" })).toBeVisible();

    // Check for create server card
    await expect(
      page.getByRole("button", { name: /Create server Make external sources/i }),
    ).toBeVisible();

    // Check for virtual server card
    await expect(page.getByText("testVS")).toBeVisible();
  });

  test("displays server details correctly", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await expect(page.getByText("testVS")).toBeVisible();

    const card = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });
    await expect(card.getByTestId("status-indicator")).toHaveClass(/bg-tool-status-active/);
    await expect(card.getByLabel("Enabled")).toBeVisible();

    await expect(card.getByTestId("tool-count")).toHaveText("2 tools");
    await expect(card.getByTestId("resource-count")).toHaveText("1 resource");
    await expect(card.getByTestId("prompt-count")).toHaveText("1 prompt");

    await expect(card.getByText("public")).toBeVisible();
    await expect(card.getByText("enabled")).toBeVisible();

    await expect(card.getByTestId("last-updated")).toBeVisible();
  });

  test("opens server actions dropdown menu with state action", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();

    const viewDetails = page.getByRole("menuitem", { name: "View details" });
    await expect(viewDetails).toBeVisible();
    await expect(viewDetails).not.toHaveAttribute("data-disabled", "");

    const editServer = page.getByRole("menuitem", { name: "Edit server" });
    await expect(editServer).toBeVisible();
    await expect(editServer).not.toHaveAttribute("data-disabled", "");
    const deactivateItem = page.getByRole("menuitem", { name: "Deactivate" });
    await expect(deactivateItem).toBeVisible();
    await expect(deactivateItem).not.toHaveAttribute("data-disabled", "");
    const deleteItem = page.getByRole("menuitem", { name: "Delete" });
    await expect(deleteItem).toBeVisible();
    await expect(deleteItem).not.toHaveAttribute("data-disabled", "");
  });

  test("activates a disabled virtual server without confirmation", async ({ page }) => {
    const disabledServer = { ...MOCK_VIRTUAL_SERVER, enabled: false };
    let stateRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [disabledServer] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}/state?*`, async (route) => {
      expect(route.request().method()).toBe("POST");
      expect(new URL(route.request().url()).searchParams.get("activate")).toBe("true");
      stateRequestCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...disabledServer, enabled: true }),
      });
    });

    await page.goto(APP.GATEWAYS);

    const card = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });
    await expect(card.getByTestId("status-indicator")).toHaveClass(/bg-tool-status-inactive/);
    await expect(card.getByLabel("Disabled")).toBeVisible();

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Activate" }).click();

    await expect.poll(() => stateRequestCount).toBe(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card.getByTestId("status-indicator")).toHaveClass(/bg-tool-status-active/);
    await expect(card.getByLabel("Enabled")).toBeVisible();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS activated." }),
    ).toBeVisible();
  });

  test("requires confirmation to deactivate and supports cancellation", async ({ page }) => {
    let stateRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}/state?*`, async (route) => {
      expect(route.request().method()).toBe("POST");
      expect(new URL(route.request().url()).searchParams.get("activate")).toBe("false");
      stateRequestCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...MOCK_VIRTUAL_SERVER, enabled: false }),
      });
    });

    await page.goto(APP.GATEWAYS);

    const card = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });
    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Deactivate virtual server" });
    await expect(dialog).toContainText("Are you sure you want to deactivate testVS?");
    expect(stateRequestCount).toBe(0);

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect(stateRequestCount).toBe(0);
    await expect(card.getByTestId("status-indicator")).toHaveClass(/bg-tool-status-active/);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Deactivate" }).click();
    await page
      .getByRole("alertdialog", { name: "Deactivate virtual server" })
      .getByRole("button", { name: "Deactivate" })
      .click();

    await expect.poll(() => stateRequestCount).toBe(1);
    await expect(dialog).toHaveCount(0);
    await expect(card.getByTestId("status-indicator")).toHaveClass(/bg-tool-status-inactive/);
    await expect(card.getByLabel("Disabled")).toBeVisible();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deactivated." }),
    ).toBeVisible();
  });

  test("optimistically removes the card before the API responds", async ({ page }) => {
    let releaseDelete!: () => void;
    const deleteCanFinish = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleteRequestCount += 1;
      await deleteCanFinish;
      await route.fulfill({ status: 204 });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );

    await expect.poll(() => deleteRequestCount).toBe(1);
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toHaveCount(0);

    releaseDelete();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toBeVisible();
  });

  test("dialog and form state are cleared immediately on confirm", async ({ page }) => {
    let releaseDelete!: () => void;
    const deleteCanFinish = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      await deleteCanFinish;
      await route.fulfill({ status: 204 });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Delete" }).click();

    // Dialog is gone before the API resolves
    await expect(dialog).toHaveCount(0);

    releaseDelete();
  });

  test("confirms and deletes a virtual server", async ({ page }) => {
    let isDeleted = false;
    let listRequestCount = 0;
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      listRequestCount += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: isDeleted ? [] : [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleteRequestCount += 1;
      isDeleted = true;
      await route.fulfill({ status: 204 });
    });

    await page.goto(APP.GATEWAYS);

    await expect(page.getByText("testVS")).toBeVisible();

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("Are you sure you want to delete testVS? This action cannot be undone."),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );

    await expect.poll(() => deleteRequestCount).toBe(1);
    await expect.poll(() => listRequestCount).toBeGreaterThan(1);
  });

  test("shows delete progress while a virtual server delete is pending", async ({ page }) => {
    let deleteRequestCount = 0;
    let releaseDelete: () => void;
    const deleteCanFinish = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleteRequestCount += 1;
      await deleteCanFinish;
      await route.fulfill({ status: 204 });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );

    await expect.poll(() => deleteRequestCount).toBe(1);
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toHaveCount(0);

    releaseDelete!();
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toBeVisible();
    await expect.poll(() => deleteRequestCount).toBe(1);
  });

  test("rolls back the card to the grid when the API returns an error", async ({ page }) => {
    let releaseDelete!: () => void;
    const deleteCanFinish = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleteRequestCount += 1;
      await deleteCanFinish;
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Forbidden" }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );

    releaseDelete();
    await expect.poll(() => deleteRequestCount).toBe(1);

    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "testVS" }),
    ).toBeVisible();

    await expect(page.getByText("Error deleting virtual server")).toBeVisible();
    await expect(page.getByText("You don't have permission to perform this action.")).toBeVisible();
    await expect(page.getByRole("main").getByText("Error deleting virtual server")).toHaveCount(0);
  });

  test("shows delete failures in a toast instead of the page content", async ({ page }) => {
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleteRequestCount += 1;
      await route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Forbidden" }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect.poll(() => deleteRequestCount).toBe(1);
    await expect(page.getByText("Error deleting virtual server")).toBeVisible();
    await expect(page.getByText("You don't have permission to perform this action.")).toBeVisible();
    await expect(page.getByRole("main").getByText("Error deleting virtual server")).toHaveCount(0);
    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "testVS" }),
    ).toBeVisible();
  });

  test("cancels delete dialog and keeps the virtual server card visible", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "testVS" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "Cancel" }).click();

    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "testVS" }),
    ).toBeVisible();
  });

  test("removes only the deleted card while sibling servers remain visible", async ({ page }) => {
    const SIBLING: VirtualServer = {
      ...MOCK_VIRTUAL_SERVER,
      id: "sibling-server-id",
      name: "siblingVS",
    };
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER, SIBLING] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      expect(route.request().method()).toBe("DELETE");
      deleteRequestCount += 1;
      await route.fulfill({ status: 204 });
    });

    await page.goto(APP.GATEWAYS);

    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "testVS" }),
    ).toBeVisible();
    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "siblingVS" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect.poll(() => deleteRequestCount).toBe(1);

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );
    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "siblingVS" }),
    ).toBeVisible();

    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toBeVisible();
  });

  test("closes the details panel immediately when its virtual server is deleted", async ({
    page,
  }) => {
    let releaseDelete!: () => void;
    const deleteCanFinish = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      if (route.request().method() === "DELETE") {
        deleteRequestCount += 1;
        await deleteCanFinish; // hold the response
        await route.fulfill({ status: 204 });
      } else {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
        });
      }
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const detailsPanel = page.getByRole("region", { name: "testVS details" });
    await expect(detailsPanel).toBeVisible();

    await page.keyboard.press("Escape"); // drawer is a full-height overlay; must close it before clicking table row actions
    await expect(detailsPanel).toHaveCount(0);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );
    await expect(dialog).toHaveCount(0);

    releaseDelete();
    await expect.poll(() => deleteRequestCount).toBe(1);
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toBeVisible();
  });

  test("rolls back the details panel when delete fails", async ({ page }) => {
    let releaseDelete!: () => void;
    const deleteCanFinish = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      if (route.request().method() === "DELETE") {
        deleteRequestCount += 1;
        await deleteCanFinish;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Internal Server Error" }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
        });
      }
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const detailsPanel = page.getByRole("region", { name: "testVS details" });
    await expect(detailsPanel).toBeVisible();

    await page.keyboard.press("Escape"); // drawer is a full-height overlay; must close it before clicking table row actions
    await expect(detailsPanel).toHaveCount(0);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );

    releaseDelete();
    await expect.poll(() => deleteRequestCount).toBe(1);
    await expect(
      page.getByTestId("virtual-server-card").filter({ hasText: "testVS" }),
    ).toBeVisible();
    await expect(page.getByText("Error deleting virtual server")).toBeVisible();
  });

  test("closes the details panel when its virtual server is deleted (via escape)", async ({
    page,
  }) => {
    let deleteRequestCount = 0;

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      if (route.request().method() === "DELETE") {
        deleteRequestCount += 1;
        await route.fulfill({ status: 204 });
      } else {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
        });
      }
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const detailsPanel = page.getByRole("region", { name: "testVS details" });
    await expect(detailsPanel).toBeVisible();

    await page.keyboard.press("Escape"); // drawer is a full-height overlay; must close it before clicking table row actions

    await expect(detailsPanel).toHaveCount(0);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();

    const dialog = page.getByRole("alertdialog", { name: "Delete virtual server" });
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect.poll(() => deleteRequestCount).toBe(1);

    await expect(page.getByTestId("virtual-server-card").filter({ hasText: "testVS" })).toHaveCount(
      0,
    );
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: "testVS deleted." }),
    ).toBeVisible();
  });

  test("opens virtual server details panel from row actions", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const detailsPanel = page.getByRole("region", { name: "testVS details" });
    await expect(detailsPanel).toBeVisible();
    await expect(
      detailsPanel.getByRole("heading", { name: "Virtual server details" }),
    ).toBeVisible();
    await expect(
      detailsPanel.getByText(
        "Virtual server endpoint: developer tooling server exposing repository workflows.",
      ),
    ).toBeVisible();
    await expect(detailsPanel.getByText("Status")).toBeVisible();
    await expect(detailsPanel.getByText("Active")).toBeVisible();
    await expect(detailsPanel.getByText("Visibility")).toBeVisible();
    await expect(detailsPanel.getByText("Internal")).toBeVisible();
    await expect(detailsPanel.getByText("development")).toBeVisible();

    // "Try it" is the default tab; switch to Components before asserting on the
    // component list.
    await detailsPanel.getByRole("tab", { name: "Components" }).click();
    await expect(detailsPanel.getByText("Get Repo Issues")).toBeVisible();
    await expect(detailsPanel.getByText("GITHUB_GET_REPO_ISSUES")).toBeVisible();
    await expect(detailsPanel.getByText("github://repo/{owner}/{repo}").first()).toBeVisible();
    await expect(detailsPanel.getByText("summarize_pull_request").first()).toBeVisible();

    const addSourcesButton = detailsPanel.getByRole("button", { name: "Add source" });
    await expect(addSourcesButton).toBeVisible();

    await detailsPanel.getByRole("tab", { name: "Tools" }).click();
    await expect(detailsPanel.getByText("Create New Issue")).toBeVisible();
    await expect(detailsPanel.getByText("github://repo/{owner}/{repo}")).toHaveCount(0);
    await expect(detailsPanel.getByText("summarize_pull_request")).toHaveCount(0);

    await detailsPanel.getByRole("tab", { name: "Resources" }).click();
    await expect(detailsPanel.getByText("github://repo/{owner}/{repo}")).toBeVisible();
    await expect(detailsPanel.getByText("Get Repo Issues")).toHaveCount(0);
    await expect(detailsPanel.getByText("summarize_pull_request")).toHaveCount(0);

    await detailsPanel.getByRole("tab", { name: "Prompts" }).click();
    await expect(detailsPanel.getByText("summarize_pull_request")).toBeVisible();
    await expect(detailsPanel.getByText("Get Repo Issues")).toHaveCount(0);
    await expect(detailsPanel.getByText("github://repo/{owner}/{repo}")).toHaveCount(0);
  });

  test("filters components by source in the details panel when there are several", async ({
    page,
  }) => {
    await routeVirtualServerTryIt(page, [
      makeTryItTool(),
      makeTryItTool({
        id: "tool-post",
        name: "slack.post_message",
        originalName: "post_message",
        gatewayId: MOCK_MCP_SERVER_2.id,
      }),
    ]);
    // Registered after the helper's route, so it takes precedence.
    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [MOCK_MCP_SERVER, MOCK_MCP_SERVER_2] }),
      });
    });

    await page.goto(APP.GATEWAYS);
    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const panel = page.getByRole("region", { name: "testVS details" });
    await panel.getByRole("tab", { name: "Components" }).click();

    await expect(panel.getByRole("heading", { name: "Sources" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "All sources" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "github-mcp" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "slack-mcp" })).toBeVisible();
    await expect(panel.getByText("search_issues")).toBeVisible();
    await expect(panel.getByText("post_message")).toBeVisible();

    await panel.getByRole("button", { name: "slack-mcp" }).click();
    await expect(panel.getByRole("button", { name: "slack-mcp" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(panel.getByText("post_message")).toBeVisible();
    await expect(panel.getByText("search_issues")).toHaveCount(0);
  });

  test("shows a tooltip with the full endpoint when it's truncated in the Try it tab", async ({
    page,
  }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const detailsPanel = page.getByRole("region", { name: "testVS details" });
    await expect(detailsPanel).toBeVisible();

    // "Try it" is the default tab, so the endpoint is visible without switching tabs.
    // Scope to the tabpanel — the sidebar's own "URL" field renders the same
    // endpoint value (via a different component), which would otherwise be an
    // ambiguous second match.
    // The endpoint is middle-truncated before render; the full value only lives
    // in a screen-reader-only span inside the hover trigger.
    const fullEndpoint = detailsPanel
      .getByRole("tabpanel")
      .getByText(new RegExp(`/servers/${MOCK_VIRTUAL_SERVER.id}/mcp$`));
    const fullEndpointText = (await fullEndpoint.textContent())?.trim();
    expect(fullEndpointText).toBeTruthy();

    const endpoint = fullEndpoint.locator("..");
    await expect(endpoint).toBeVisible();
    await expect(endpoint.locator('[aria-hidden="true"]')).toContainText("...");

    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await endpoint.hover();

    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText(fullEndpointText!);
  });

  test("copy buttons in the details panel copy the full untruncated value", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const detailsPanel = page.getByRole("region", { name: "testVS details" });
    await expect(detailsPanel).toBeVisible();

    // Each button must copy the full value, not its middle-truncated display text.
    const expectCopied = async (name: string, value: string) => {
      await detailsPanel.getByRole("button", { name, exact: true }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(value);
    };

    // Matches getVirtualServerEndpoint()'s window.location.origin fallback
    // (src/components/gateways/utils.ts) -- not hardcoded, so this passes
    // under any PLAYWRIGHT_BASE_URL (dev server, docker, TLS).
    const origin = new URL(page.url()).origin;
    const endpoint = `${origin}/servers/${MOCK_VIRTUAL_SERVER.id}/mcp`;
    await expectCopied("Copy Endpoint", endpoint);
    await expectCopied("Copy server ID", MOCK_VIRTUAL_SERVER.id);
    await expectCopied("Copy URL", endpoint);

    await detailsPanel.getByRole("tab", { name: "Components" }).click();
    await expectCopied("Copy tool name for Get Repo Issues", "GITHUB_GET_REPO_ISSUES");
    await expectCopied("Copy resource", "github://repo/{owner}/{repo}");
    await expectCopied("Copy prompt", "summarize_pull_request");
  });

  test("details panel add source button navigates to edit the virtual server", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_VIRTUAL_SERVER_DETAILS),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page.getByRole("button", { name: "Actions for testVS" }).click();
    await page.getByRole("menuitem", { name: "View details" }).click();
    await page
      .getByRole("region", { name: "testVS details" })
      .getByRole("button", {
        name: "Add source",
      })
      .click();

    await expect(page).toHaveURL(
      new RegExp(`/app/gateways/create-server\\?editServerId=${MOCK_VIRTUAL_SERVER.id}`),
    );
  });

  test.describe("virtual server resource testing", () => {
    async function openResourceTest(page: Page) {
      await routeVirtualServerTryIt(page, []);
      await page.route(
        `**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}/resources?*`,
        async (route) => {
          await route.fulfill({
            json: {
              resources: [
                {
                  id: "resource-readme",
                  name: "Project README",
                  title: "Project README",
                  uri: "github://project/readme",
                  gatewayId: MOCK_MCP_SERVER.id,
                  enabled: true,
                },
              ],
            },
          });
        },
      );
      await page.goto(APP.GATEWAYS);
      await page.getByRole("button", { name: "Actions for testVS" }).click();
      await page.getByRole("menuitem", { name: "View details" }).click();
      const panel = page.getByRole("region", { name: "testVS details" });
      await panel.getByRole("tab", { name: "Components" }).click();
      await panel.getByRole("tab", { name: "Resources" }).click();
      await panel.getByRole("button", { name: "Actions for Project README" }).click();
      await page.getByRole("menuitem", { name: "Test", exact: true }).click();
      await expect(panel.getByRole("heading", { name: "Test resource" })).toBeFocused();
      return panel;
    }

    test("reads an attached resource through its server and returns to the filtered list", async ({
      page,
    }) => {
      const requests: JsonRpcRequest[] = [];
      const unscopedRequests: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/resources/test/")) unscopedRequests.push(request.url());
      });
      await page.route("**/api/rpc", async (route) => {
        const body = route.request().postDataJSON() as JsonRpcRequest;
        requests.push(body);
        await route.fulfill({
          json: {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              contents: [
                {
                  uri: "github://project/readme",
                  mimeType: "text/plain",
                  text: "README from the selected virtual server",
                },
              ],
            },
          },
        });
      });
      const panel = await openResourceTest(page);
      await expect(panel.getByRole("switch")).toHaveCount(0);
      await expect(panel.locator("pre").first()).toContainText(
        '"server_id": "' + MOCK_VIRTUAL_SERVER.id + '"',
      );
      await panel.getByRole("button", { name: "Read resource", exact: true }).click();
      await expect(
        panel.getByText("README from the selected virtual server", { exact: true }),
      ).toBeVisible();
      await expect(panel.getByText("Source: github-mcp", { exact: true })).toHaveCount(1);
      expect(requests).toEqual([
        {
          jsonrpc: "2.0",
          id: expect.any(String),
          method: "resources/read",
          params: { uri: "github://project/readme", server_id: MOCK_VIRTUAL_SERVER.id },
        },
      ]);
      expect(unscopedRequests).toEqual([]);
      await panel
        .getByRole("button", { name: "Clear selected resource and return to components" })
        .click();
      await expect(panel.getByRole("tab", { name: "Resources" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(panel.getByRole("button", { name: "Actions for Project README" })).toBeFocused();
    });

    test("shows an RPC ambiguity error without an unscoped fallback", async ({ page }) => {
      const requests: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/resources/test/")) requests.push(request.url());
      });
      let readCount = 0;
      await page.route("**/api/rpc", async (route) => {
        readCount++;
        const body = route.request().postDataJSON() as JsonRpcRequest;
        await route.fulfill({
          json: {
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32000, message: "Multiple resources matched URI for this server." },
          },
        });
      });
      const panel = await openResourceTest(page);
      await panel.getByRole("button", { name: "Read resource", exact: true }).click();
      await expect(
        panel.getByText("Multiple resources matched URI for this server.", { exact: true }),
      ).toBeVisible();
      expect(readCount).toBe(1);
      expect(requests).toEqual([]);
    });
  });

  test.describe("virtual server tool testing", () => {
    test("previews then live invokes an attached tool through the virtual server", async ({
      page,
    }) => {
      const tool = makeTryItTool();
      let previewBody: PreviewRequest | null = null;
      let previewHeaders: Record<string, string> = {};
      let rpcBody: JsonRpcRequest | null = null;
      let rpcHeaders: Record<string, string> = {};

      await routeVirtualServerTryIt(page, [tool]);
      await page.route("**/api/v1/tools/preview/github.search_issues", async (route) => {
        previewBody = route.request().postDataJSON() as PreviewRequest;
        previewHeaders = route.request().headers();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            validated: true,
            target: { kind: "federated", gatewayName: "github-mcp" },
            resolvedArguments: previewBody.arguments ?? {},
            annotations: { readOnlyHint: true },
            preHooksRun: [],
            warnings: [],
          }),
        });
      });
      await page.route("**/api/rpc", async (route) => {
        rpcBody = route.request().postDataJSON() as JsonRpcRequest;
        rpcHeaders = route.request().headers();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: rpcBody.id ?? "invoke-1",
            result: {
              content: [
                {
                  type: "text",
                  text: "Scoped result from virtual server",
                  mimeType: "text/plain",
                },
              ],
            },
          }),
        });
      });

      await page.goto(APP.GATEWAYS);

      const panel = await openVirtualServerToolTest(page);
      await expect(panel.getByRole("button", { name: "Preview" })).toBeVisible();
      await expect(panel.getByRole("switch", { name: "Live invocation" })).not.toBeChecked();
      await expect(
        panel.getByText("Writes, external requests, and quota use happen immediately."),
      ).toBeVisible();
      await expect(panel.getByText(/Live invocation is enabled/)).toHaveCount(0);
      const liveLabelBounds = await panel
        .getByText("Live invocation", { exact: true })
        .boundingBox();
      const liveSwitchBounds = await panel
        .getByRole("switch", { name: "Live invocation" })
        .boundingBox();
      const liveCopyBounds = await panel
        .getByText("Writes, external requests, and quota use happen immediately.")
        .boundingBox();
      expect(liveLabelBounds).not.toBeNull();
      expect(liveSwitchBounds).not.toBeNull();
      expect(liveCopyBounds).not.toBeNull();
      expect(liveSwitchBounds!.y).toBeGreaterThan(liveLabelBounds!.y + liveLabelBounds!.height);
      expect(liveCopyBounds!.x).toBeGreaterThan(liveSwitchBounds!.x + liveSwitchBounds!.width);

      await panel.getByLabel("query").fill("cloudflare");
      await panel.getByLabel("limit").fill("5");
      await panel.getByRole("button", { name: "Add header" }).click();
      await panel.getByLabel("Header 1 name").fill("X-Tenant-Id");
      await panel.getByLabel("Header 1 value").fill("team-a");
      await panel.getByRole("button", { name: "Preview" }).click();

      await expect(panel.getByText("Preview 200")).toBeVisible();
      expect(previewBody).toEqual({
        arguments: { query: "cloudflare", limit: 5 },
        server_id: MOCK_VIRTUAL_SERVER.id,
      });
      expect(previewHeaders["x-tenant-id"]).toBe("team-a");

      await panel.getByRole("switch", { name: "Live invocation" }).click();
      await expect(panel.getByText(/Live invocation is enabled/)).toBeVisible();
      await expect(
        panel.getByRole("status").filter({ hasText: /Live invocation is enabled/ }),
      ).toBeVisible();
      await expect(panel.getByRole("button", { name: "Invoke tool" })).toBeVisible();
      await panel.getByRole("button", { name: "Invoke tool" }).click();

      await expect(panel.getByText("Live invoke 200")).toBeVisible();
      await expect(panel.getByText("Requested through testVS")).toBeVisible();
      await expect(panel.getByText(/Answered by/)).toHaveCount(0);
      await expect(panel.getByText("Scoped result from virtual server").first()).toBeVisible();
      expect(rpcBody).toMatchObject({
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          name: "github.search_issues",
          server_id: MOCK_VIRTUAL_SERVER.id,
          arguments: { query: "cloudflare", limit: 5 },
        },
      });
      expect(rpcHeaders["x-tenant-id"]).toBe("team-a");

      await panel
        .getByRole("button", { name: "Clear selected tool and return to components" })
        .click();
      await expect(panel.getByRole("button", { name: "Actions for Search issues" })).toBeFocused();
    });

    test("blocks live invoke without tools.execute", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["servers.read", "servers.use"] });
      await routeVirtualServerTryIt(page, [makeTryItTool()]);

      await page.goto(APP.GATEWAYS);
      const panel = await openVirtualServerToolTest(page);

      await expect(panel.getByRole("switch", { name: "Live invocation" })).toHaveCount(0);
      await expect(panel.getByText("Live invocation", { exact: true })).toHaveCount(0);
      await panel.getByLabel("query").fill("cloudflare");
      await expect(panel.getByRole("button", { name: "Preview" })).toBeEnabled();
    });

    test("restores focus after keyboard navigation through tool testing", async ({ page }) => {
      await routeVirtualServerTryIt(page, [makeTryItTool()]);
      await page.goto(APP.GATEWAYS);

      await page.getByRole("button", { name: "Actions for testVS" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "View details" }).press("Enter");

      const panel = page.getByRole("region", { name: "testVS details" });
      await panel.getByRole("tab", { name: "Components" }).focus();
      await page.keyboard.press("Enter");
      await panel.getByRole("button", { name: "Actions for Search issues" }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Test" }).press("Enter");
      await expect(panel.getByRole("heading", { name: "Test tool" })).toBeFocused();

      await panel
        .getByRole("button", { name: "Clear selected tool and return to components" })
        .focus();
      await page.keyboard.press("Enter");
      await expect(panel.getByRole("button", { name: "Actions for Search issues" })).toBeFocused();
    });

    test("blocks live invoke without servers.use", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["servers.read", "tools.execute"] });
      await routeVirtualServerTryIt(page, [makeTryItTool()]);

      await page.goto(APP.GATEWAYS);
      const panel = await openVirtualServerToolTest(page);

      await expect(panel.getByRole("switch", { name: "Live invocation" })).toHaveCount(0);
      await expect(panel.getByText("Live invocation", { exact: true })).toHaveCount(0);
      await panel.getByLabel("query").fill("cloudflare");
      await expect(panel.getByRole("button", { name: "Preview" })).toBeEnabled();
    });
  });

  test("shows only the actions menu in the virtual server card header", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);
    // networkidle: the absence check below is only meaningful once the page settles.
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("button", { name: /Open testVS \(coming soon\)/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Actions for testVS" })).toBeVisible();
  });

  test("navigates to create server UI from the create server card", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);
    // networkidle: the absence check below is only meaningful once the page settles.
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("button", { name: "Virtual server actions" })).toHaveCount(0);
    await page.getByRole("button", { name: /Create server Make external sources/i }).click();

    await expect(page).toHaveURL(/\/app\/gateways\/create-server/);
  });

  test("shows error state when API fails", async ({ page }) => {
    // Mock API error
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Internal server error" }),
      });
    });

    await page.goto(APP.GATEWAYS);

    // Check for error message
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByText("Error loading virtual servers")).toBeVisible();
  });

  test("handles disabled server correctly", async ({ page }) => {
    const disabledServer = { ...MOCK_VIRTUAL_SERVER, enabled: false, tags: ["public", "disabled"] };

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [disabledServer] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    const card = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });

    await expect(card.getByTestId("status-indicator")).toHaveClass(/bg-tool-status-inactive/);
    await expect(card.getByRole("img", { name: "Disabled" })).toBeVisible();

    await expect(card.getByText("disabled")).toBeVisible();
  });

  test("displays multiple servers correctly", async ({ page }) => {
    const server2 = {
      ...MOCK_VIRTUAL_SERVER,
      id: "server2-id",
      name: "Production Server",
      visibility: "private" as const,
      enabled: false,
      tags: ["private", "disabled"],
    };

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER, server2] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await expect(page.getByText("testVS")).toBeVisible();
    await expect(page.getByText("Production Server")).toBeVisible();

    const card1 = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });
    const card2 = page.getByTestId("virtual-server-card").filter({ hasText: "Production Server" });

    await expect(card1.getByText("public")).toBeVisible();
    await expect(card2.getByText("private")).toBeVisible();
  });

  test("renders virtual servers in the order the API returned them", async ({ page }) => {
    const emptyServer = {
      ...MOCK_VIRTUAL_SERVER,
      id: "empty-server-id",
      name: "peach-thistle-shark",
      enabled: false,
      associatedTools: [],
      associatedToolIds: [],
      associatedResources: [],
      associatedPrompts: [],
      tags: [],
    };

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [emptyServer, MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    // Cards are uniform now, so empty servers are no longer sorted to the end
    // to keep a full-width row from splitting the grid.
    const cards = page.getByTestId("virtual-server-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toHaveAttribute("data-server-name", "peach-thistle-shark");
    await expect(cards.nth(1)).toHaveAttribute("data-server-name", "testVS");
    await expect(cards.nth(0)).not.toHaveClass(/col-span-full/);
    await expect(
      cards.nth(0).getByRole("button", { name: "Add sources and components" }),
    ).toBeVisible();
  });

  test("connect source card is keyboard accessible", async ({ page }) => {
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [MOCK_VIRTUAL_SERVER] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    // Focus the create server card
    const connectCard = page.getByRole("button", {
      name: /Create server Make external sources/i,
    });
    await connectCard.focus();

    // Press Enter
    await page.keyboard.press("Enter");

    // Should navigate to the create server UI
    await expect(page).toHaveURL(/\/app\/gateways\/create-server/);
  });

  test("formats timestamps correctly", async ({ page }) => {
    const serverWithoutUpdate = {
      ...MOCK_VIRTUAL_SERVER,
      updatedAt: "",
    };

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [serverWithoutUpdate] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    const card = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });
    await expect(card.getByTestId("last-updated")).toBeVisible();
    await expect(card.getByTestId("last-updated")).not.toHaveText("");
  });

  test("handles empty associated arrays correctly", async ({ page }) => {
    const serverWithNoAssociations = {
      ...MOCK_VIRTUAL_SERVER,
      associatedToolIds: [],
      associatedResources: [],
      associatedPrompts: [],
    };

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [serverWithNoAssociations] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    const card = page.getByTestId("virtual-server-card").filter({ hasText: "testVS" });

    await expect(card).not.toHaveClass(/col-span-full/);
    await expect(card.getByRole("button", { name: "Add sources and components" })).toBeVisible();
    await expect(card.getByTestId("tool-count")).toHaveCount(0);
    await expect(card.getByTestId("resource-count")).toHaveCount(0);
    await expect(card.getByTestId("prompt-count")).toHaveCount(0);
  });

  test("empty virtual server add sources button navigates to edit the virtual server", async ({
    page,
  }) => {
    const serverWithNoAssociations = {
      ...MOCK_VIRTUAL_SERVER,
      associatedToolIds: [],
      associatedResources: [],
      associatedPrompts: [],
    };

    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [serverWithNoAssociations] }),
      });
    });

    await page.goto(APP.GATEWAYS);

    await page
      .getByTestId("virtual-server-card")
      .filter({ hasText: "testVS" })
      .getByRole("button", { name: "Add sources and components" })
      .click();

    await expect(page).toHaveURL(
      new RegExp(`/app/gateways/create-server\\?editServerId=${MOCK_VIRTUAL_SERVER.id}`),
    );
  });

  test("creates a virtual server with components from a selected MCP server", async ({ page }) => {
    let createPayload: unknown = null;

    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [MOCK_MCP_SERVER] }),
      });
    });
    await page.route("**/tools?*", async (route) => {
      const gatewayId = new URL(route.request().url()).searchParams.get("gateway_id");
      // Gateway-less REST tools are served by the beforeEach default.
      if (gatewayId === "null") return route.fallback();
      expect(gatewayId).toBe(MOCK_MCP_SERVER.id);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ tools: [{ id: "tool-from-mcp", name: "Tool from MCP" }] }),
      });
    });
    await page.route("**/resources?*", async (route) => {
      expect(new URL(route.request().url()).searchParams.get("gateway_id")).toBe(
        MOCK_MCP_SERVER.id,
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          resources: [{ id: "resource-from-mcp", name: "Resource from MCP" }],
        }),
      });
    });
    await page.route("**/prompts?*", async (route) => {
      expect(new URL(route.request().url()).searchParams.get("gateway_id")).toBe(
        MOCK_MCP_SERVER.id,
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ prompts: [{ id: "prompt-from-mcp", name: "Prompt from MCP" }] }),
      });
    });
    await page.route("**/v1/virtual-servers", async (route) => {
      expect(route.request().method()).toBe("POST");
      createPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ...MOCK_VIRTUAL_SERVER,
          id: "created-server-id",
          name: "MCP backed server",
          associatedToolIds: ["tool-from-mcp"],
          associatedResources: ["resource-from-mcp"],
          associatedPrompts: ["prompt-from-mcp"],
        }),
      });
    });
    await page.route("**/v1/virtual-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [] }),
      });
    });

    await page.goto("/app/gateways/create-server");

    await expect(page.getByRole("radio", { name: "Internal" })).toBeChecked();
    await page.getByLabel("Name").fill("MCP backed server");
    await page.getByRole("button", { name: "Continue" }).click();
    await page
      .getByRole("button", {
        name: "Add tools, resources, prompts, and agents from connected sources",
      })
      .click();
    await page.getByRole("checkbox", { name: "Select github-mcp" }).check();
    await expect(page.getByRole("button", { name: "Submit" })).toBeVisible();
    await page.getByRole("button", { name: "Submit" }).click();

    await expect.poll(() => createPayload).not.toBeNull();
    expect(createPayload).toMatchObject({
      server: {
        name: "MCP backed server",
        visibility: "public",
        associated_tools: ["tool-from-mcp"],
        associated_resources: ["resource-from-mcp"],
        associated_prompts: ["prompt-from-mcp"],
      },
      visibility: "public",
    });
    await expect(page).toHaveURL(/\/app\/gateways$/);
  });

  test("deduplicates components when creating from multiple selected MCP servers", async ({
    page,
  }) => {
    let createPayload: unknown = null;

    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [MOCK_MCP_SERVER, MOCK_MCP_SERVER_2] }),
      });
    });
    await page.route("**/tools?*", async (route) => {
      const gatewayId = new URL(route.request().url()).searchParams.get("gateway_id");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tools:
            gatewayId === MOCK_MCP_SERVER.id
              ? [
                  { id: "shared-tool", name: "Shared Tool" },
                  { id: "github-tool", name: "GitHub Tool" },
                ]
              : [
                  { id: "shared-tool", name: "Shared Tool" },
                  { id: "slack-tool", name: "Slack Tool" },
                ],
        }),
      });
    });
    await page.route("**/resources?*", async (route) => {
      const gatewayId = new URL(route.request().url()).searchParams.get("gateway_id");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          resources:
            gatewayId === MOCK_MCP_SERVER.id
              ? [{ id: "shared-resource", name: "Shared Resource" }]
              : [
                  { id: "shared-resource", name: "Shared Resource" },
                  { id: "slack-resource", name: "Slack Resource" },
                ],
        }),
      });
    });
    await page.route("**/prompts?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ prompts: [{ id: "shared-prompt", name: "Shared Prompt" }] }),
      });
    });
    await page.route("**/v1/virtual-servers", async (route) => {
      expect(route.request().method()).toBe("POST");
      createPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...MOCK_VIRTUAL_SERVER, id: "deduped-server" }),
      });
    });

    await page.goto("/app/gateways/create-server");
    await page.getByLabel("Name").fill("Deduped server");
    await page.getByRole("button", { name: "Continue" }).click();
    await page
      .getByRole("button", {
        name: "Add tools, resources, prompts, and agents from connected sources",
      })
      .click();
    await page.getByRole("checkbox", { name: "Select github-mcp" }).check();
    await page.getByRole("checkbox", { name: "Select slack-mcp" }).check();
    await page.getByRole("button", { name: "Submit" }).click();

    await expect.poll(() => createPayload).not.toBeNull();
    expect(createPayload).toMatchObject({
      server: {
        associated_tools: ["shared-tool", "github-tool", "slack-tool"],
        associated_resources: ["shared-resource", "slack-resource"],
        associated_prompts: ["shared-prompt"],
      },
    });
  });

  test("loads an existing virtual server and updates details with component selections", async ({
    page,
  }) => {
    let updatePayload: unknown = null;
    const editServer = {
      ...MOCK_VIRTUAL_SERVER,
      id: "edit-server-id",
      name: "Existing server",
      description: "Before edit",
      visibility: "team" as const,
      tags: [{ id: "tag-one", label: "existing" }],
      associatedToolIds: ["existing-tool-id"],
      associatedResources: ["existing-resource-id"],
      associatedPrompts: ["existing-prompt-id"],
      teamId: "team-1",
    };

    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [MOCK_MCP_SERVER] }),
      });
    });
    await page.route("**/tools?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tools: [
            { id: "existing-tool-id", name: "Existing Tool" },
            { id: "new-tool-id", name: "New Tool" },
          ],
        }),
      });
    });
    await page.route("**/resources?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          resources: [{ id: "existing-resource-id", name: "Existing Resource" }],
        }),
      });
    });
    await page.route("**/prompts?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ prompts: [{ id: "existing-prompt-id", name: "Existing Prompt" }] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${editServer.id}`, async (route) => {
      if (route.request().method() === "PUT") {
        updatePayload = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ...editServer, name: "Updated server" }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(editServer),
      });
    });

    await page.goto(`/app/gateways/create-server?editServerId=${editServer.id}`);
    await expect(page.getByRole("heading", { name: "Edit server" })).toBeVisible();
    await expect(page.getByLabel("Name")).toHaveValue("Existing server");
    await expect(page.getByRole("radio", { name: "Team" })).toBeChecked();

    await page.getByLabel("Name").fill("Updated server");
    await page.getByLabel("Virtual server description").fill("After edit");
    await page.getByRole("button", { name: /github-mcp/ }).click();
    await page.getByRole("checkbox", { name: "Select Existing Tool" }).uncheck();
    await page.getByRole("checkbox", { name: "Select New Tool" }).check();
    await page.getByRole("button", { name: "Submit" }).click();

    await expect.poll(() => updatePayload).not.toBeNull();
    expect(updatePayload).toMatchObject({
      name: "Updated server",
      description: "After edit",
      tags: ["existing"],
      visibility: "team",
      oauth_enabled: false,
      associated_tools: ["new-tool-id"],
      associated_resources: ["existing-resource-id"],
      associated_prompts: ["existing-prompt-id"],
    });
    await expect(page).toHaveURL(/\/app\/gateways$/);
  });

  test("shows edit load and update failures", async ({ page }) => {
    await page.route("**/v1/virtual-servers/missing-server", async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Virtual server not found" }),
      });
    });

    await page.goto("/app/gateways/create-server?editServerId=missing-server");
    await expect(page.getByRole("alert")).toHaveText("HTTP 404");

    await page.unroute("**/v1/virtual-servers/missing-server");
    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [] }),
      });
    });
    await page.route(`**/v1/virtual-servers/${MOCK_VIRTUAL_SERVER.id}`, async (route) => {
      if (route.request().method() === "PUT") {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Update rejected" }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_VIRTUAL_SERVER),
      });
    });

    await page.goto(`/app/gateways/create-server?editServerId=${MOCK_VIRTUAL_SERVER.id}`);
    await expect(page.getByRole("heading", { name: "Edit server" })).toBeVisible();
    await page.getByLabel("Name").fill("Rejected update");
    await page.getByRole("button", { name: "Submit" }).click();

    await expect(page.getByRole("alert")).toHaveText("Update rejected");
    await expect(page).toHaveURL(
      new RegExp(`/app/gateways/create-server\\?editServerId=${MOCK_VIRTUAL_SERVER.id}`),
    );
  });
});
