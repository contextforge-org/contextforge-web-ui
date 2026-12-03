import { test, expect, MOCK_CSRF_TOKEN } from "./fixtures/api-mock";
import { APP } from "./utils/paths";
import type { CatalogServer } from "../src/generated/types";

const CATALOG_ROUTE = (url: URL) => /^(?:\/api)?\/v1\/catalog$/.test(url.pathname);
const REGISTER_ROUTE = (url: URL) =>
  /^(?:\/api)?\/v1\/catalog\/open-notes\/register$/.test(url.pathname);

const OPEN_CONNECTED: CatalogServer = {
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
};

const OPEN_AVAILABLE: CatalogServer = {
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

const OPEN_SERVER = {
  id: "open-notes",
  name: "Public Notes",
  category: "Productivity",
  url: "https://notes.example/mcp",
  auth_type: "Open",
  provider: "Example",
  description: "Search public notes and documents",
  tags: ["search", "documents"],
  transport: "STREAMABLEHTTP",
  is_available: true,
  is_registered: false,
};

const API_KEY_SERVER: CatalogServer = {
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

async function mockCatalog(page: import("@playwright/test").Page, servers: CatalogServer[]) {
  await page.route("**/v1/catalog*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ servers, total: servers.length }),
    });
  });
}

test.describe("Server catalog page", () => {
  test.beforeEach(async ({ page, apiMock }) => {
    await apiMock.mockSession();
    await apiMock.mockPermissions();

    await page.addInitScript(() => {
      sessionStorage.setItem("mcpgateway_token", "mock-token-12345");
    });
  });

  for (const width of [1440, 390]) {
    test(`OAuth registration form supports keyboard and cancellation at ${width}px`, async ({
      page,
      context,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await mockCatalog(page, [
        {
          ...API_KEY_SERVER,
          id: "github",
          name: "GitHub",
          provider: "GitHub",
          auth_type: "OAuth2.1",
        },
      ]);
      let callbackAvailable = false;
      await page.route("**/oauth/callback-url", async (route) => {
        await route.fulfill({
          status: callbackAvailable ? 200 : 503,
          contentType: "application/json",
          body: JSON.stringify(
            callbackAvailable
              ? { redirectUri: "https://web.example.com/oauth/callback" }
              : { detail: "Unavailable" },
          ),
        });
      });
      await page.goto(APP.SERVER_CATALOG + "?search=GitHub&provider=GitHub");
      const catalogUrl = page.url();
      await page.getByRole("button", { name: "Add GitHub" }).click();
      const form = page.getByRole("form", { name: "Add GitHub" });
      await expect(page.getByRole("heading", { name: "Add GitHub" })).toBeFocused();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("list", { name: "Catalog servers" })).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(form.getByLabel("Custom name (optional)")).toBeFocused();
      await expect(form.getByRole("alert")).toContainText("Couldn't load the default redirect URI");
      await expect(form.getByRole("button", { name: "Save" })).toBeDisabled();
      callbackAvailable = true;
      await form.getByRole("button", { name: "Retry" }).click();
      await expect(form.getByRole("button", { name: "Save" })).toBeEnabled();
      await form.getByRole("button", { name: "Copy Redirect URI" }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "https://web.example.com/oauth/callback",
      );
      await form.getByRole("button", { name: "Save" }).click();
      await expect(form.getByLabel(/Issuer URL/)).toHaveAttribute("aria-invalid", "true");
      // Client ID/secret are optional: blank means the gateway registers a client itself (DCR).
      // The submit above failed only on Issuer URL, so they must not be flagged, and each
      // carries the automatic-registration hint.
      await expect(form.getByLabel(/^Client ID/)).not.toHaveAttribute("aria-invalid", "true");
      await expect(form.getByLabel(/^Client Secret/)).not.toHaveAttribute("aria-invalid", "true");
      await expect(
        form.getByText("Optional. Some authorization servers issue these automatically", {
          exact: false,
        }),
      ).toHaveCount(2);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`oauth-form-${width}.png`),
        fullPage: true,
      });
      await form.getByLabel(/^Client Secret/).fill("temporary-secret");
      await form.getByRole("button", { name: "Cancel" }).click();
      await expect(page).toHaveURL(catalogUrl);
      await expect(page.getByRole("button", { name: "Add GitHub" })).toBeFocused();
      await page.getByRole("button", { name: "Add GitHub" }).click();
      await expect(form.getByLabel(/^Client Secret/)).toHaveValue("");
    });
  }

  test("lists supported catalog servers and marks registered ones connected", async ({ page }) => {
    await mockCatalog(page, [OPEN_CONNECTED, OPEN_AVAILABLE, API_KEY_SERVER]);

    await page.goto(APP.SERVER_CATALOG);

    await expect(page.getByRole("heading", { name: "Server catalog" })).toBeVisible();
    const catalogList = page.getByRole("list", { name: "Catalog servers" });
    await expect(catalogList.getByRole("listitem")).toHaveCount(3);
    await expect(page.getByRole("heading", { name: "Globalping" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Public Notes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Secret Service" })).toBeVisible();
    await expect(catalogList.getByText("Connected")).toBeVisible();
    await expect(page.getByText("3 servers shown")).toBeVisible();
  });

  test("filters servers by search text and reflects it in the URL", async ({ page }) => {
    await mockCatalog(page, [OPEN_CONNECTED, OPEN_AVAILABLE]);

    await page.goto(APP.SERVER_CATALOG);

    // ListSearch collapses to an icon; the button shares the input's aria-label
    // and its click handler focuses (and thereby expands) the input.
    await page.getByRole("button", { name: "Search MCP servers" }).click();
    await page.getByRole("searchbox", { name: "Search MCP servers" }).fill("notes");

    await expect(page.getByRole("heading", { name: "Public Notes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Globalping" })).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.get("search")).toBe("notes");
  });

  test("filters servers by category through the filters popover", async ({ page }) => {
    await mockCatalog(page, [OPEN_CONNECTED, OPEN_AVAILABLE]);

    await page.goto(APP.SERVER_CATALOG);

    await page.getByRole("button", { name: /^Filters(, \d+ active)?$/ }).click();
    const popover = page.getByRole("dialog", { name: "Filters" });
    await expect(popover).toBeVisible();

    const categorySection = popover.getByRole("group", { name: "Categories" });
    await categorySection.getByRole("radio", { name: "Select" }).click();
    await categorySection.getByRole("checkbox", { name: "Productivity" }).check();

    // Filters commit as they are ticked, so the popover stays open over a grid
    // that has already narrowed.
    await expect(popover).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get("category")).toBe("Productivity");
    await expect(page.getByRole("heading", { name: "Public Notes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Globalping" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Filters, 1 active" })).toBeVisible();
  });

  test("toggles between all servers and connected-only view", async ({ page }) => {
    await mockCatalog(page, [OPEN_CONNECTED, OPEN_AVAILABLE]);

    await page.goto(APP.SERVER_CATALOG);

    const viewToggle = page.getByRole("group", { name: "Catalog view" });
    await viewToggle.getByRole("button", { name: "Connected" }).click();

    await expect
      .poll(() => new URL(page.url()).searchParams.get("show_registered_only"))
      .toBe("true");
    await expect(page.getByRole("heading", { name: "Globalping" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Public Notes" })).toHaveCount(0);

    await viewToggle.getByRole("button", { name: "All" }).click();
    await expect(page.getByRole("heading", { name: "Public Notes" })).toBeVisible();
  });

  test("opens the read-only server details dialog and returns focus on close", async ({ page }) => {
    await mockCatalog(page, [OPEN_CONNECTED, OPEN_AVAILABLE]);

    await page.goto(APP.SERVER_CATALOG);

    const actionsButton = page.getByRole("button", { name: "Actions for Globalping" });
    await actionsButton.click();
    await page.getByRole("menuitem", { name: "View details" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Globalping" })).toBeVisible();
    await expect(dialog.getByText("jsDelivr", { exact: true })).toBeVisible();
    // exact: true — "Monitoring" is otherwise a substring of the server description.
    await expect(dialog.getByText("Monitoring", { exact: true })).toBeVisible();
    await expect(dialog.getByText("STREAMABLEHTTP", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Connected", { exact: true })).toBeVisible();
    await expect(dialog.getByText("observability", { exact: true })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(actionsButton).toBeFocused();

    await page.getByRole("button", { name: "View Public Notes" }).click();
    await expect(page.getByRole("dialog").getByText("Not connected")).toBeVisible();
  });

  test("shows the disabled state when the catalog endpoint is unavailable", async ({ page }) => {
    await page.route("**/v1/catalog*", async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Not found" }),
      });
    });

    await page.goto(APP.SERVER_CATALOG);

    await expect(page.getByText("Server catalog is disabled for this gateway.")).toBeVisible();
  });

  test("shows a generic error state and retries the request", async ({ page }) => {
    // A flag (not a request counter) survives React StrictMode's double-invoked
    // effect on first mount, which would otherwise fire two initial requests.
    let shouldFail = true;

    await page.route("**/v1/catalog*", async (route) => {
      if (shouldFail) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ detail: "Internal server error" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers: [OPEN_CONNECTED], total: 1 }),
      });
    });

    await page.goto(APP.SERVER_CATALOG);

    await expect(page.getByRole("alert")).toHaveText("Unable to load server catalog. Try again.");

    shouldFail = false;
    await page.getByRole("button", { name: "Retry" }).click();

    await expect(page.getByRole("heading", { name: "Globalping" })).toBeVisible();
  });

  test("adds an open server then refreshes its gateway id", async ({ page, apiMock }) => {
    let registered = false;
    let catalogCalls = 0;
    let registerCalls = 0;

    await page.route(CATALOG_ROUTE, async (route) => {
      catalogCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          servers: [
            {
              ...OPEN_SERVER,
              is_registered: registered,
              gateway_id: registered ? "gateway-public-notes" : null,
            },
          ],
          total: 1,
          categories: ["Productivity"],
          auth_types: ["Open"],
          providers: ["Example"],
          all_tags: ["search", "documents"],
        }),
      });
    });

    await page.route(REGISTER_ROUTE, async (route) => {
      expect(route.request().method()).toBe("POST");
      // Real mode gets a real, randomly-generated token from the real login.
      expect(route.request().headers()["x-csrf-token"]).toBe(
        (await apiMock.getRealCsrfToken()) ?? MOCK_CSRF_TOKEN,
      );
      registerCalls += 1;
      registered = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          server_id: "gateway-public-notes",
          message: "Server registered successfully",
        }),
      });
    });

    await page.goto(APP.SERVER_CATALOG);
    await expect(page.getByRole("heading", { name: "Public Notes" })).toBeVisible();
    const catalogCallsBeforeAdd = catalogCalls;

    await page.getByRole("button", { name: "Add Public Notes" }).click();

    await expect.poll(() => registerCalls).toBe(1);
    await expect(
      page.getByRole("region", { name: "Expose components", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    const catalog = page.getByRole("list", { name: "Catalog servers" });
    await expect(catalog.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add Public Notes" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "View Public Notes" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Actions for Public Notes" })).toBeVisible();
    await expect.poll(() => catalogCalls).toBe(catalogCallsBeforeAdd + 1);
    await page.getByRole("button", { name: "Actions for Public Notes" }).click();
    await expect(page.getByRole("menuitem", { name: "Disconnect" })).toBeVisible();
  });

  test("keeps rejected API-key settings visible on a registration conflict", async ({ page }) => {
    const entry = { ...API_KEY_SERVER, gateway_id: null as string | null };
    await mockCatalog(page, [entry]);
    let sourceReads = 0;
    await page.route("**/v1/catalog/api-key/register", async (route) => {
      entry.is_registered = true;
      entry.gateway_id = "existing-source";
      await route.fulfill({ status: 409, json: { detail: "Already registered" } });
    });
    await page.route("**/v1/gateways/existing-source/impact-preview", async (route) =>
      route.fulfill({ json: { gatewayId: "existing-source", servers: [] } }),
    );
    await page.route("**/v1/mcp-servers/existing-source", async (route) => {
      sourceReads++;
      await route.fulfill({
        json: {
          id: "existing-source",
          name: "Secret Service",
          visibility: "private",
          authType: "bearer",
        },
      });
    });
    await page.goto(APP.SERVER_CATALOG);
    await page.getByRole("button", { name: "Add Secret Service" }).click();
    const dialog = page.getByRole("dialog", { name: "Add Secret Service" });
    await dialog.getByLabel(/^API key/).fill("rejected-api-key"); // pragma: allowlist secret
    await dialog.getByRole("button", { name: "Add server" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Your submitted settings were not saved");
    await expect(dialog.getByLabel(/^API key/)).toHaveValue("rejected-api-key");
    await expect(
      page.getByRole("heading", { name: "Expose MCP tools, resources, and prompts" }),
    ).toHaveCount(0);
    expect(sourceReads).toBe(0);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Actions for Secret Service" }).click();
    await expect(page.getByRole("menuitem", { name: "Expose components" })).toBeVisible();
  });

  for (const width of [1440, 390]) {
    test(`catalog registration, skip, reload, and exposure at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      let registered = false;
      let exposed = false;
      let registerCalls = 0;
      let createCalls = 0;
      let associationCalls = 0;
      const gatewayId = "catalog-notes";
      const savedSource = {
        id: gatewayId,
        name: "Public Notes",
        url: OPEN_SERVER.url,
        enabled: true,
        reachable: true,
        visibility: "private",
        teamId: null,
      };
      await page.route(CATALOG_ROUTE, async (route) =>
        route.fulfill({
          json: {
            servers: [
              {
                ...OPEN_SERVER,
                is_registered: registered,
                gateway_id: registered ? gatewayId : null,
              },
            ],
            total: 1,
          },
        }),
      );
      await page.route(REGISTER_ROUTE, async (route) => {
        registered = true;
        registerCalls++;
        await route.fulfill({
          json: { success: true, server_id: gatewayId, message: "Registered" },
        });
      });
      await page.route("**/v1/mcp-servers/catalog-notes", async (route) =>
        route.fulfill({ json: savedSource }),
      );
      await page.route("**/v1/mcp-servers?*", async (route) =>
        route.fulfill({ json: { gateways: [savedSource], nextCursor: null } }),
      );
      await page.route("**/v1/gateways/catalog-notes/impact-preview", async (route) => {
        associationCalls++;
        await route.fulfill({
          json: {
            gatewayId,
            servers: exposed ? [{ id: "virtual-notes", name: "Public Notes" }] : [],
          },
        });
      });
      await page.route(/\/api\/(tools|resources|prompts)\?/, async (route) => {
        expect(new URL(route.request().url()).searchParams.get("gateway_id")).toBe(gatewayId);
        await route.fulfill({
          json: route.request().url().includes("/tools?")
            ? [{ id: "search-tool", name: "search", displayName: "Search" }]
            : [],
        });
      });
      await page.route("**/v1/virtual-servers*", async (route) => {
        if (route.request().method() === "POST") {
          createCalls++;
          expect(route.request().postDataJSON()).toMatchObject({
            server: {
              name: "Public Notes",
              visibility: "private",
              associated_tools: ["search-tool"],
            },
            visibility: "private",
          });
          exposed = true;
          await route.fulfill({ json: { id: "virtual-notes" } });
        } else await route.fulfill({ json: { servers: [], nextCursor: null } });
      });
      await page.goto(APP.SERVER_CATALOG);
      await page.getByRole("button", { name: "Add Public Notes" }).click();
      await expect(
        page.getByRole("heading", { name: "Expose MCP tools, resources, and prompts" }),
      ).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Expose components", exact: true }),
      ).toBeFocused();
      expect(registerCalls).toBe(1);
      expect(createCalls).toBe(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.screenshot({ path: testInfo.outputPath("catalog-exposure.png"), fullPage: true });
      await page.getByRole("button", { name: "Skip", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/gateways$/);
      expect(createCalls).toBe(0);
      await page.goto(APP.SERVER_CATALOG);
      await page.getByRole("button", { name: "Actions for Public Notes" }).click();
      await page.getByRole("menuitem", { name: "Expose components" }).click();
      await expect(page.getByRole("checkbox", { name: /select search/i })).toBeVisible();
      expect(registerCalls).toBe(1);
      // Resumed exposure cancels back to its own page; only registration offers Skip.
      await expect(page.getByRole("button", { name: "Skip", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Public Notes", exact: true })).toBeVisible();
      // The MCP Servers list offers the same continuation after a full page load.
      await page.goto(APP.SERVERS);
      const resume = page.getByRole("button", { name: "Expose components for Public Notes" });
      await expect(resume).toBeVisible();
      const checksBeforeExposure = associationCalls;
      await resume.click();
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(resume).toBeFocused();
      expect(associationCalls).toBe(checksBeforeExposure);
      await resume.click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(resume).toBeFocused();
      // Focus returns by script, so the tooltip must not read that as a hover.
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await resume.hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await resume.click();
      await page.getByRole("checkbox", { name: /select search/i }).check();
      await page.getByRole("button", { name: "Expose components", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/gateways$/);
      expect(createCalls).toBe(1);
      expect(registerCalls).toBe(1);
      await page.goto(APP.SERVER_CATALOG);
      await expect(page.getByRole("heading", { name: "Public Notes", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Actions for Public Notes" }).click();
      await expect(page.getByRole("menuitem", { name: "Expose components" })).toHaveCount(0);
    });
  }

  test("removes a stale server and moves focus to its 404 notification", async ({ page }) => {
    let registrationAttempted = false;

    await page.route(CATALOG_ROUTE, async (route) => {
      const servers = registrationAttempted ? [] : [OPEN_SERVER];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ servers, total: servers.length }),
      });
    });

    await page.route(REGISTER_ROUTE, async (route) => {
      registrationAttempted = true;
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Catalog server not found" }),
      });
    });

    await page.goto(APP.SERVER_CATALOG);
    await expect(page.getByRole("heading", { name: "Public Notes" })).toBeVisible();

    await page.getByRole("button", { name: "Add Public Notes" }).click();

    const notification = page.getByRole("alert");
    await expect(notification).toHaveText("Public Notes is no longer available in the catalog.");
    await expect(notification).toBeFocused();
    await expect(page.getByRole("heading", { name: "Public Notes" })).toHaveCount(0);

    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(page.getByRole("heading", { name: "Server catalog" })).toBeFocused();
  });

  test("scrolls the filter options without also scrolling the panel", async ({ page }) => {
    // 700px is where the panel used to start scrolling behind the already
    // scrolling options grid, putting two scrollbars on screen at once.
    await page.setViewportSize({ width: 1400, height: 700 });
    await mockCatalog(
      page,
      Array.from({ length: 40 }, (_, index) => ({
        ...OPEN_AVAILABLE,
        id: `overflow-${index}`,
        name: `Server ${index}`,
        provider: `Provider ${String(index).padStart(2, "0")}`,
      })),
    );

    await page.goto(APP.SERVER_CATALOG);
    await page.getByRole("button", { name: /^Filters(, \d+ active)?$/ }).click();
    await page.getByRole("group", { name: "Providers" }).waitFor();

    const scrollState = await page.evaluate(() => {
      const panel = document.querySelector("[data-slot=popover-content]") as HTMLElement;
      const grid = panel.querySelector("[role=group] > div:last-child") as HTMLElement;
      const scrolls = (el: HTMLElement) => el.scrollHeight > el.clientHeight;
      return { panel: scrolls(panel), grid: scrolls(grid) };
    });

    expect(scrollState.grid).toBe(true);
    expect(scrollState.panel).toBe(false);
  });
});
