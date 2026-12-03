/**
 * OAuth authorization-code popup flow (mcp-context-forge#6458).
 *
 * The real round trip -- BFF proxies GET /oauth/authorize/{id} to mcpgateway,
 * which 302s to the OAuth provider; the provider redirects back to
 * /oauth/callback, which the BFF also proxies; that page posts the result to
 * window.opener and closes -- can't be driven through a real IdP in CI. What
 * *is* testable end to end through a real browser, without any backend, is
 * the client-side contract those two hops feed into: triggerOAuthAuthorization
 * (client/src/api/servers.ts) opens the popup, listens for a same-window
 * postMessage, and resolves/rejects the promise that drives the form's
 * pending/success/error states. This stubs the popup's very first navigation
 * (the oauth/authorize route) with the exact HTML shape mcpgateway's own
 * _popup_notification_script produces, so the assertion is: does the whole
 * chain from clicking "Connect server" to exposing discovered components actually
 * work, not just each piece in isolation (already covered by
 * src/api/servers.test.ts and server/test/oauth-*.test.ts).
 */
import { test, expect } from "./fixtures/auth";
import { APP } from "./utils/paths";

const GATEWAY_ID = "gw-oauth-1";
const GATEWAY_NAME = "GitHub OAuth Test";

test.describe("OAuth authorization-code popup flow", () => {
  test.beforeEach(async ({ page, apiMock }) => {
    await apiMock.mockPermissions();
    await page.route("**/v1/mcp-servers?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ gateways: [], nextCursor: null }),
      });
    });
    // Default happy-path stub for the redirect_uri default fetch (see the
    // dedicated test below for the split-deployment value it actually
    // returns). Submission is gated on this resolving (useMCPServerForm.ts's
    // oauthRedirectUriUnresolved), so leaving it unmocked would leave
    // "Connect server" permanently disabled here the way it correctly does
    // for a real deployment where this fetch fails.
    await page.route("**/oauth/callback-url", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ redirectUri: "https://app.example.com/oauth/callback" }),
      });
    });
  });

  test("create -> popup -> postMessage -> activate -> fetch tools", async ({ page, context }) => {
    // Registered at the browser-context level (not just this page) so it also
    // covers the popup window's own navigation. The popup itself is now just
    // a blank landing page -- the test drives the postMessage + close from
    // the popup's own handle (below), once it has confirmed the opener is
    // actually showing its "waiting" state, instead of racing a fixed delay
    // against that render the way an in-popup setTimeout did.
    await context.route("**/oauth/authorize/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!DOCTYPE html><html><body></body></html>",
      });
    });

    // Resolves once window.open() creates the popup (triggered below by
    // clicking "Connect server"), giving a handle to run script inside it.
    const popupPromise = context.waitForEvent("page");

    await page.route("**/v1/mcp-servers", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: GATEWAY_ID, name: GATEWAY_NAME }),
      });
    });

    // triggerOAuthAuthorization mints this before navigating the popup (see
    // src/api/servers.ts) -- a same-origin, CSRF-protected POST the popup's
    // own window.open() navigation can't carry itself.
    await page.route("**/oauth/authorize-nonce", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ nonce: "e2e-test-nonce" }),
      });
    });

    await page.route(`**/v1/mcp-servers/${GATEWAY_ID}/state*`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "success", message: "activated" }),
      });
    });

    await page.route(`**/oauth/fetch-tools/${GATEWAY_ID}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, message: "Fetched 3 tools." }),
      });
    });

    for (const kind of ["tools", "resources", "prompts"] as const) {
      await page.route(`**/api/${kind}?*`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            { id: `${kind}-1`, name: `discovered_${kind}`, displayName: `Discovered ${kind}` },
          ]),
        });
      });
    }

    await page.goto(APP.SERVERS);

    await page.getByRole("button", { name: /Connect/i }).click();

    await page.getByLabel("Name").fill(GATEWAY_NAME);
    await page.getByLabel("URL").fill("https://api.githubcopilot.com/mcp");

    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.getByText("OAuth 2.0", { exact: true }).click();

    await page.getByLabel(/Grant type/).click();
    await page.getByRole("option", { name: /Authorization code/i }).click();

    await page.getByLabel("Issuer URL").fill("https://github.com");
    await page.getByLabel("Client ID").fill("test-client-id");
    await page.getByLabel("Client Secret").fill("test-client-secret"); // pragma: allowlist secret
    await page.getByLabel("Authorization URL").fill("https://github.com/login/oauth/authorize");
    await page.getByLabel("Token URL").fill("https://github.com/login/oauth/access_token");

    // Defaulted from the beforeEach's /oauth/callback-url stub (the
    // redirect_uri fix, mcp-context-forge#6458) -- never guessed from
    // window.location.origin.
    await expect(page.getByLabel(/Redirect URI/i)).toHaveValue(
      "https://app.example.com/oauth/callback",
    );

    await page.getByRole("button", { name: "Connect server" }).click();

    const popup = await popupPromise;
    // openOAuthAuthorizationPopup() opens this window blank first (so the
    // click-gesture isn't lost to the async nonce fetch), then navigates it
    // via location.href once the nonce resolves -- waitForLoadState() right
    // after the "page" event would resolve against that initial blank
    // document, not the stub this test actually cares about, letting
    // evaluate() below race the real navigation and lose its context.
    await popup.waitForURL(/\/oauth\/authorize\//);

    await expect(
      page.getByText(/Waiting for OAuth authorization in the popup window/i),
    ).toBeVisible();

    // Only now -- after the opener's "waiting" state is confirmed on screen
    // -- does the popup post its result back, mirroring mcpgateway's own
    // popup-branch callback HTML. No explicit popup.close() here:
    // triggerOAuthAuthorization's own message handler (src/api/servers.ts)
    // closes the popup itself as soon as it receives this, same as the real
    // callback HTML does from the other side. That means this evaluate()
    // call can lose its execution context mid-flight (the opener's close()
    // racing the CDP round-trip for evaluate()'s return) -- expected, not a
    // failure, hence the catch.
    await popup
      .evaluate(
        ({ gatewayId, gatewayName }) => {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(
              { type: "oauth_callback", status: "success", gatewayId, gatewayName },
              "*",
            );
          }
        },
        { gatewayId: GATEWAY_ID, gatewayName: GATEWAY_NAME },
      )
      .catch(() => undefined);

    await expect(
      page.getByRole("heading", { name: "Expose MCP tools, resources, and prompts" }),
    ).toBeVisible();
    await expect(page.getByText("Tools, resources, and prompts refreshed.")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Select Discovered tools" })).toBeVisible();
    await expect(page.getByText(/OAuth authorization successful/i)).toHaveCount(0);
    await expect(page.getByText("Fetched 3 tools.")).toHaveCount(0);
  });

  test("shows an error notification when the popup posts an error result", async ({
    page,
    context,
  }) => {
    await context.route("**/oauth/authorize/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<!DOCTYPE html><html><body><script>
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(
              { type: "oauth_callback", status: "error", error: "access_denied", errorDescription: "User cancelled" },
              "*"
            );
          }
          window.close();
        </script></body></html>`,
      });
    });

    await page.route("**/v1/mcp-servers", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: GATEWAY_ID, name: GATEWAY_NAME }),
      });
    });

    await page.route("**/oauth/authorize-nonce", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ nonce: "e2e-test-nonce" }),
      });
    });

    await page.goto(APP.SERVERS);

    await page.getByRole("button", { name: /Connect/i }).click();
    await page.getByLabel("Name").fill(GATEWAY_NAME);
    await page.getByLabel("URL").fill("https://api.githubcopilot.com/mcp");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.getByText("OAuth 2.0", { exact: true }).click();
    await page.getByLabel(/Grant type/).click();
    await page.getByRole("option", { name: /Authorization code/i }).click();
    await page.getByLabel("Issuer URL").fill("https://github.com");
    await page.getByLabel("Client ID").fill("test-client-id");
    await page.getByLabel("Client Secret").fill("test-client-secret"); // pragma: allowlist secret
    await page.getByLabel("Authorization URL").fill("https://github.com/login/oauth/authorize");
    await page.getByLabel("Token URL").fill("https://github.com/login/oauth/access_token");

    await page.getByRole("button", { name: "Connect server" }).click();

    await expect(page.getByText(/User cancelled/i)).toBeVisible();
    // The form must stay open on error so the user can see it and retry.
    await expect(page.getByRole("button", { name: "Connect server" })).toBeVisible();
  });

  test("defaults redirect_uri to the BFF's own callback URL and submits it -- the split-deployment case", async ({
    page,
  }) => {
    // Stands in for server/src/routes/proxy/oauth-callback-url.ts's real
    // response: a public origin distinct from this page's own origin, the
    // way it would differ when mcpgateway itself isn't independently
    // browser-reachable (see that route's doc comment for why the field
    // can't just be left unset in that topology).
    const BFF_CALLBACK_URL = "https://web.example.com/oauth/callback";
    await page.route("**/oauth/callback-url", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ redirectUri: BFF_CALLBACK_URL }),
      });
    });

    const createRequest = page.waitForRequest(
      (request) => request.url().includes("/v1/mcp-servers") && request.method() === "POST",
    );
    await page.route("**/v1/mcp-servers", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: GATEWAY_ID, name: GATEWAY_NAME }),
      });
    });

    await page.goto(APP.SERVERS);

    await page.getByRole("button", { name: /Connect/i }).click();
    await page.getByLabel("Name").fill(GATEWAY_NAME);
    await page.getByLabel("URL").fill("https://api.githubcopilot.com/mcp");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await page.getByText("OAuth 2.0", { exact: true }).click();
    await page.getByLabel(/Grant type/).click();
    await page.getByRole("option", { name: /Authorization code/i }).click();

    await expect(page.getByLabel(/Redirect URI/i)).toHaveValue(BFF_CALLBACK_URL);

    await page.getByLabel("Issuer URL").fill("https://github.com");
    await page.getByLabel("Client ID").fill("test-client-id");
    await page.getByLabel("Client Secret").fill("test-client-secret"); // pragma: allowlist secret
    await page.getByLabel("Authorization URL").fill("https://github.com/login/oauth/authorize");
    await page.getByLabel("Token URL").fill("https://github.com/login/oauth/access_token");

    await page.getByRole("button", { name: "Connect server" }).click();

    const request = await createRequest;
    const body = request.postDataJSON() as { oauth_config?: { redirect_uri?: string } };
    expect(body.oauth_config?.redirect_uri).toBe(BFF_CALLBACK_URL);
  });
});
