/**
 * OAuth transaction binding through the BFF (mcp-context-forge#7833).
 *
 * mcpgateway binds each authorization-code transaction to the initiating
 * browser with an `oauth_bind_<sha256(state)>` cookie. The BFF keeps that
 * secret in Redis under the initiating BFF session and replays it on
 * /oauth/callback (server/src/lib/oauth-binding.ts).
 *
 * Fully real: the Servers page's Authorize popup, the BFF, mcpgateway, and
 * docker-compose.e2e.yml's Keycloak as the OAuth provider (`mcp-oauth-e2e`
 * client in e2e/keycloak/realm-export.json). Real backend only.
 */
import { test, expect, type Browser, type Page } from "@playwright/test";

import { realLogin } from "./fixtures/real-login";
import { realSsoLogin } from "./fixtures/real-sso-login";
import { APP } from "./utils/paths";

const IS_REAL_API = process.env.E2E_REAL_API === "true";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
// Browser-facing Keycloak (KC_HOSTNAME) vs. the gateway's view on the compose network.
const KEYCLOAK_URL = process.env.E2E_KEYCLOAK_URL ?? "http://localhost:8180";
const OIDC_PATH = "/realms/mcp-gateway/protocol/openid-connect";

async function createOAuthServer(page: Page, csrfToken: string) {
  const unique = `${Date.now()}-${test.info().workerIndex}`;
  const name = `oauth-binding-${unique}`;
  const response = await page.request.post("/api/v1/mcp-servers", {
    headers: { "x-csrf-token": csrfToken },
    data: {
      name,
      // Never contacted by this test; unique because mcpgateway dedupes on URL.
      url: `http://gateway:4444/e2e/${unique}/mcp`,
      transport: "STREAMABLEHTTP",
      authType: "oauth",
      oauth_config: {
        grant_type: "authorization_code",
        client_id: "mcp-oauth-e2e",
        client_secret: "mcp-oauth-e2e-secret", // pragma: allowlist secret
        authorization_url: `${KEYCLOAK_URL}${OIDC_PATH}/auth`,
        token_url: `http://keycloak:8080${OIDC_PATH}/token`,
        redirect_uri: `${BASE_URL}/oauth/callback`,
        scopes: ["openid"],
      },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return { id: ((await response.json()) as { id: string }).id, name };
}

// Clicks Authorize on the Servers page; returns the popup parked on Keycloak's login form.
async function openAuthorizePopup(page: Page, name: string): Promise<Page> {
  await page.goto(APP.SERVERS);
  const popupPromise = page.context().waitForEvent("page");
  await page.getByRole("button", { name: `Authorize ${name}` }).click();
  const popup = await popupPromise;
  await popup.waitForURL((url) => url.href.startsWith(`${KEYCLOAK_URL}${OIDC_PATH}/auth`));
  await expect(popup.locator("#username")).toBeVisible();
  return popup;
}

async function loggedInPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await realLogin(page);
  return page;
}

test.describe("OAuth transaction binding", () => {
  test.skip(!IS_REAL_API, "Needs the real BFF, gateway and Keycloak (npm run e2e:docker).");

  let server: { id: string; name: string };
  let csrfToken: string;

  test.beforeEach(async ({ page }) => {
    ({ csrfToken } = await realLogin(page));
    server = await createOAuthServer(page, csrfToken);
  });

  test.afterEach(async ({ page }) => {
    await page.request.delete(`/api/v1/mcp-servers/${server.id}`, {
      headers: { "x-csrf-token": csrfToken },
    });
  });

  test("authorizing through Keycloak completes in the initiating browser", async ({ page }) => {
    const popup = await openAuthorizePopup(page, server.name);
    const callback = popup.waitForResponse((r) =>
      r.url().startsWith(`${BASE_URL}/oauth/callback?`),
    );
    // The UI discovers components after authorizing; let it finish before afterEach deletes the server.
    const discovery = page.waitForResponse(`**/api/oauth/fetch-tools/${server.id}`);
    await realSsoLogin(popup);

    // The popup closes itself on success, so its body is gone; a failed binding check is a 400.
    const response = await callback;
    expect(response.status()).toBe(200);
    expect(response.headers()["set-cookie"]).toBeUndefined();
    expect(
      (await page.context().cookies()).filter((c) => c.name.startsWith("oauth_bind_")),
    ).toEqual([]);

    await expect(page.getByRole("button", { name: `Authorize ${server.name}` })).toBeHidden();
    await discovery;
    // mcpgateway exchanged the real Keycloak code and stored the token.
    const status = await page.request.get(`/api/oauth/status?gateway_ids=${server.id}`);
    const statuses = (await status.json()) as Record<
      string,
      { user_token_status?: { authorized?: boolean } }
    >;
    expect(statuses[server.id]?.user_token_status?.authorized).toBe(true);
  });

  test("the callback is rejected in another browser session", async ({ page, browser }) => {
    const popup = await openAuthorizePopup(page, server.name);
    const state = new URL(popup.url()).searchParams.get("state");
    expect(state).toBeTruthy();

    const other = await loggedInPage(browser);
    try {
      const response = await other.goto(
        `/oauth/callback?code=forged&state=${encodeURIComponent(state!)}`,
      );
      const body = await response!.text();
      expect(body).toContain('"errorCode": "invalid_state"');
    } finally {
      await other.context().close();
    }
  });
});
