import { test, expect } from "./fixtures/api-mock";
import { APP } from "./utils/paths";
import type { Locator, Page, Route } from "@playwright/test";
import type { A2AAgentRead } from "../src/generated/types";

type Agent = NonNullable<A2AAgentRead>;

function makeAgent(id: string, overrides: Partial<Agent> = {}): Agent {
  return {
    id,
    name: `Agent ${id}`,
    slug: `agent-${id}`,
    description: `Description for ${id}`,
    endpointUrl: `http://localhost/agents/${id}`,
    agentType: "generic",
    protocolVersion: "1.0",
    capabilities: {},
    config: {},
    enabled: true,
    reachable: true,
    createdAt: "2026-04-28T15:41:31.233166",
    updatedAt: "2026-04-28T15:41:31.233168",
    lastInteraction: null,
    tags: [],
    ...overrides,
  };
}

const ALPHA = makeAgent("alpha");
const BETA = makeAgent("beta", { enabled: false });

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/** Stubs the list call (GET <anything>/a2a). Mutation URLs live below /a2a/ and are not matched. */
async function mockAgentList(page: Page, agents: Agent[] | (() => Agent[]), status = 200) {
  await page.route(
    (url) => /\/a2a\/?$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      if (status !== 200) return json(route, { detail: "Internal server error" }, status);
      return json(route, typeof agents === "function" ? agents() : agents);
    },
  );
}

/** Stubs a mutation on one agent, e.g. POST .../a2a/alpha/state or DELETE .../a2a/alpha. */
async function mockAgentMutation(
  page: Page,
  agentId: string,
  suffix: "state" | "",
  method: "POST" | "DELETE",
  handler: (route: Route) => Promise<void> | void,
) {
  const tail = suffix ? `/a2a/${agentId}/${suffix}` : `/a2a/${agentId}`;
  await page.route(
    (url) => url.pathname.endsWith(tail),
    async (route) => {
      if (route.request().method() !== method) return route.fallback();
      return handler(route);
    },
  );
}

const FOUND_CARD = {
  found: true,
  outcome: "found",
  detectedVersion: "1.0",
  card: {
    name: "Visual Router",
    description: "Routes visual-production briefs to vendors.",
    version: "1.1.0",
    supportedInterfaces: [
      { url: "https://agent.example.com/rpc", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
    ],
    skills: [
      { id: "fit", name: "Vendor-fit routing" },
      { id: "hybrid", name: "Hybrid production routing" },
    ],
    securitySchemes: { bearerAuth: { httpAuthSecurityScheme: { scheme: "bearer" } } },
    securityRequirements: [{ schemes: { bearerAuth: {} } }],
  },
  suggestedAgent: {
    name: "Visual Router",
    description: "Routes visual-production briefs to vendors.",
    endpoint_url: "https://agent.example.com/rpc",
    protocol_version: "1.0",
    version: "1.1.0",
    auth_type: "bearer",
  },
  warnings: [],
};

/** The same card, richer, for the expanded review. */
const DETAILED_CARD = {
  ...FOUND_CARD,
  card: {
    ...FOUND_CARD.card,
    provider: { organization: "Objekts Developers", url: "https://objekts.ai/about" },
    capabilities: { streaming: true, extensions: [{ uri: "https://x.example/ext" }] },
    defaultInputModes: ["text", "application/pdf"],
    defaultOutputModes: ["text", "application/json"],
    skills: [
      {
        id: "fit",
        name: "Vendor-fit routing",
        description: "Matches briefs to vendors",
        outputModes: ["text/plain"],
      },
      { id: "hybrid", name: "Hybrid production routing" },
    ],
    securitySchemes: {
      key: { apiKeySecurityScheme: { name: "X-API-Key", location: "header" } },
    },
    securityRequirements: [{ schemes: { key: {} } }],
  },
  suggestedAgent: {
    ...FOUND_CARD.suggestedAgent,
    auth_type: "authheaders",
    auth_header_key: "X-API-Key",
  },
};

/** A card that declares no security, so no credentials are asked for. */
const OPEN_CARD = {
  ...FOUND_CARD,
  card: { ...FOUND_CARD.card, securitySchemes: {}, securityRequirements: [] },
  suggestedAgent: { ...FOUND_CARD.suggestedAgent, auth_type: undefined },
};

/** Stubs POST <anything>/a2a/fetch-card and records the request bodies. */
async function mockFetchCard(page: Page, result: unknown, status = 200) {
  const bodies: unknown[] = [];
  await page.route(
    (url) => url.pathname.endsWith("/a2a/fetch-card"),
    async (route) => {
      bodies.push(route.request().postDataJSON());
      await json(route, result, status);
    },
  );
  return bodies;
}

/** Stubs POST <anything>/a2a (register) and records the request bodies. */
async function mockRegisterAgent(page: Page, respond: (route: Route) => Promise<void> | void) {
  const bodies: Array<Record<string, unknown>> = [];
  await page.route(
    (url) => /\/a2a\/?$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      bodies.push(route.request().postDataJSON());
      return respond(route);
    },
  );
  return bodies;
}

async function startConnect(page: Page, url = "https://agent.example.com") {
  await page.getByRole("button", { name: /Connect agent/ }).click();
  await page.getByPlaceholder("Add URL for a running agent...").fill(url);
  await page.getByRole("button", { name: "Continue" }).click();
}

const CARD_UNAVAILABLE = "Agent card not available: add the details for a running agent manually.";
const CARD_AUTH_REQUIRED = "Enter a credential to view this agent's card.";
const CARD_CREDENTIAL_REJECTED = "Invalid credential. Check it and try again.";
const CARD_UNREACHABLE =
  "Couldn't reach the agent: check the URL, or add the details for a running agent manually.";
const CARD_ERROR = "Couldn't read the agent card: add the details for a running agent manually.";

const toast = (page: Page, text: RegExp) =>
  page.locator("[data-sonner-toast]").filter({ hasText: text });

async function openActions(page: Page, name: string) {
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
}

test.describe("Agents page", () => {
  test.beforeEach(async ({ page, apiMock }) => {
    await apiMock.mockSession();
    await apiMock.mockPermissions();
    await page.addInitScript(() => {
      sessionStorage.setItem("mcpgateway_token", "mock-token-12345");
    });
  });

  test.describe("connect agent card", () => {
    test("shows only the Connect agent card when nothing is connected", async ({ page }) => {
      await mockAgentList(page, []);

      await page.goto(APP.AGENTS);

      await expect(page.getByText("Connect agent")).toBeVisible();
      await expect(page.getByText("Connect an agent over the A2A protocol")).toBeVisible();
      await expect(page.getByText("No agents yet")).toBeHidden();
    });

    test("is listed ahead of the connected agents", async ({ page }) => {
      await mockAgentList(page, [ALPHA, BETA]);

      await page.goto(APP.AGENTS);

      await expect(page.getByText("Agent alpha")).toBeVisible();
      await expect(page.getByText("Agent beta")).toBeVisible();
      const cards = page.locator('[data-slot="card"]');
      await expect(cards).toHaveCount(3);
      await expect(cards.first()).toContainText("Connect agent");
    });

    test("is hidden, with the plain empty state shown, without a2a.create", async ({
      page,
      apiMock,
    }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read"] });
      await mockAgentList(page, []);

      await page.goto(APP.AGENTS);

      await expect(page.getByText("No agents yet")).toBeVisible();
      await expect(page.getByText("Connect agent")).toBeHidden();
    });
  });

  test.describe("connect an agent that publishes a card", () => {
    test("reads the card, collects the key and registers the agent", async ({ page }) => {
      let registered = false;
      await mockAgentList(page, () =>
        registered ? [makeAgent("visual-router", { name: "Visual Router" })] : [],
      );
      const fetchBodies = await mockFetchCard(page, FOUND_CARD);
      const createBodies = await mockRegisterAgent(page, async (route) => {
        registered = true;
        await json(route, makeAgent("visual-router", { name: "Visual Router" }), 201);
      });

      await page.goto(APP.AGENTS);
      await startConnect(page);

      // Review: what the card declares
      await expect(page.getByRole("heading", { name: "Visual Router" })).toBeVisible();
      await expect(page.getByText("agent v1.1.0")).toBeVisible();
      await expect(page.getByText("Skills (2)")).toBeVisible();
      await expect(page.getByText("Vendor-fit routing")).toBeVisible();
      await expect(page.getByText("agent.example.com", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Continue" }).click();

      // Authenticate and register
      await expect(page.getByRole("heading", { name: "Authenticate agent" })).toBeVisible();
      await page.getByPlaceholder("Add key from the agent provider").fill("s3cret");
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected Visual Router/)).toBeVisible();
      await expect(page.getByText("Visual Router", { exact: true })).toBeVisible();
      await expect(page.getByPlaceholder("Add URL for a running agent...")).toBeHidden();

      expect(fetchBodies).toEqual([{ baseUrl: "https://agent.example.com" }]);
      expect(createBodies).toHaveLength(1);
      expect(createBodies[0]).toMatchObject({
        agent: {
          name: "Visual Router",
          endpoint_url: "https://agent.example.com/rpc",
          auth_type: "bearer",
          auth_token: "s3cret",
        },
        visibility: "public",
      });
    });

    test("still sets visibility, without a key, when the card needs no credentials", async ({
      page,
    }) => {
      let registered = false;
      await mockAgentList(page, () =>
        registered ? [makeAgent("visual-router", { name: "Visual Router" })] : [],
      );
      await mockFetchCard(page, OPEN_CARD);
      const createBodies = await mockRegisterAgent(page, async (route) => {
        registered = true;
        await json(route, makeAgent("visual-router", { name: "Visual Router" }), 201);
      });

      await page.goto(APP.AGENTS);
      await startConnect(page);

      await expect(page.getByRole("heading", { name: "Visual Router" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Connect" })).toBeHidden();
      await page.getByRole("button", { name: "Continue" }).click();

      await expect(page.getByRole("heading", { name: "Set agent visibility" })).toBeVisible();
      await expect(page.getByPlaceholder("Add key from the agent provider")).toBeHidden();
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected Visual Router/)).toBeVisible();
      await expect(page.getByText("Visual Router", { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Authenticate agent" })).toBeHidden();
      expect(createBodies).toHaveLength(1);
      expect(createBodies[0]).toMatchObject({
        agent: { name: "Visual Router", endpoint_url: "https://agent.example.com/rpc" },
        visibility: "public",
      });
      expect(createBodies[0].agent).not.toHaveProperty("auth_type");
    });

    test("will not register a card whose security the gateway cannot map", async ({ page }) => {
      await mockAgentList(page, []);
      // mTLS leaves `auth_type` empty, which must not read as "no security".
      await mockFetchCard(page, {
        ...OPEN_CARD,
        card: {
          ...OPEN_CARD.card,
          securitySchemes: { mtls: { mtlsSecurityScheme: {} } },
          securityRequirements: [{ schemes: { mtls: {} } }],
        },
      });
      const createBodies = await mockRegisterAgent(page, (route) =>
        json(route, makeAgent("visual-router", { name: "Visual Router" }), 201),
      );

      await page.goto(APP.AGENTS);
      await startConnect(page);
      await page.getByRole("button", { name: "Continue" }).click();

      await expect(page.getByText(/security requirements can't be set up/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Connect" })).toBeDisabled();
      expect(createBodies).toHaveLength(0);
    });

    test("shows the rest of the card under View more and registers under the edited name", async ({
      page,
    }) => {
      await mockAgentList(page, []);
      await mockFetchCard(page, DETAILED_CARD);
      const createBodies = await mockRegisterAgent(page, (route) =>
        json(route, makeAgent("objekts", { name: "objekts_visual_router" }), 201),
      );

      await page.goto(APP.AGENTS);
      await startConnect(page);
      await expect(page.getByText("API key in header", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "View more" }).click();

      await expect(page.getByText("Agent requires API key in header")).toBeVisible();
      await expect(page.getByText("Header name")).toBeVisible();
      await expect(page.getByText("X-API-Key", { exact: true })).toBeVisible();
      await expect(page.getByText("Objekts Developers")).toBeVisible();
      await expect(page.getByText("objekts.ai", { exact: true })).toBeVisible();
      await expect(page.getByText("agent.example.com/rpc")).toBeVisible();
      await expect(page.getByText("Streaming")).toBeVisible();
      await expect(page.getByText("text, application/pdf")).toBeVisible();
      await expect(page.getByText("Matches briefs to vendors")).toBeVisible();

      await page.getByLabel(/^Name/).fill("objekts_visual_router");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByPlaceholder("Add key from the agent provider").fill("k-123");
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected objekts_visual_router/)).toBeVisible();
      expect(createBodies[0]).toMatchObject({
        agent: {
          name: "objekts_visual_router",
          auth_type: "authheaders",
          auth_headers: [{ key: "X-API-Key", value: "k-123" }],
        },
      });
    });

    test("keeps tags and a description under View more on the authenticate page", async ({
      page,
    }) => {
      await mockAgentList(page, []);
      await mockFetchCard(page, FOUND_CARD);
      const createBodies = await mockRegisterAgent(page, (route) =>
        json(route, makeAgent("visual-router", { name: "Visual Router" }), 201),
      );

      await page.goto(APP.AGENTS);
      await startConnect(page);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByPlaceholder("Add key from the agent provider").fill("s3cret");
      await expect(page.getByPlaceholder("Add a tag")).toBeHidden();
      await page.getByRole("button", { name: "View more" }).click();
      await page.getByPlaceholder("Add a tag").fill("billing, ops");
      await page.getByPlaceholder("Add an optional description...").fill("Our description");
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected Visual Router/)).toBeVisible();
      expect(createBodies[0]).toMatchObject({
        agent: { tags: ["billing", "ops"], description: "Our description" },
      });
    });

    test("does not register until the required key is entered", async ({ page }) => {
      await mockAgentList(page, []);
      await mockFetchCard(page, FOUND_CARD);
      const createBodies = await mockRegisterAgent(page, (route) => json(route, {}, 201));

      await page.goto(APP.AGENTS);
      await startConnect(page);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(page.getByText("Enter the credentials the agent requires.")).toBeVisible();
      expect(createBodies).toHaveLength(0);
    });

    test("shows the server's reason and keeps the form when registration fails", async ({
      page,
    }) => {
      await mockAgentList(page, []);
      await mockFetchCard(page, FOUND_CARD);
      await mockRegisterAgent(page, (route) =>
        json(route, { detail: "Agent name already exists" }, 409),
      );

      await page.goto(APP.AGENTS);
      await startConnect(page);
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByPlaceholder("Add key from the agent provider").fill("s3cret");
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(page.getByText("Agent name already exists")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Authenticate agent" })).toBeVisible();
    });

    test("goes back from the review to the URL step with the URL kept", async ({ page }) => {
      await mockAgentList(page, []);
      await mockFetchCard(page, FOUND_CARD);

      await page.goto(APP.AGENTS);
      await startConnect(page, "https://agent.example.com");
      await expect(page.getByRole("heading", { name: "Visual Router" })).toBeVisible();
      await page.getByRole("button", { name: "Back" }).click();

      await expect(page.getByPlaceholder("Add URL for a running agent...")).toHaveValue(
        "https://agent.example.com",
      );
    });

    test("returns to the list on Cancel without registering anything", async ({ page }) => {
      await mockAgentList(page, [ALPHA]);
      const createBodies = await mockRegisterAgent(page, (route) => json(route, {}, 201));

      await page.goto(APP.AGENTS);
      await page.getByRole("button", { name: /Connect agent/ }).click();
      await page.getByRole("button", { name: "Cancel" }).click();

      await expect(page.getByText("Agent alpha")).toBeVisible();
      expect(createBodies).toHaveLength(0);
    });

    test("rejects a URL that is not http(s) without calling the gateway", async ({ page }) => {
      await mockAgentList(page, []);
      const fetchBodies = await mockFetchCard(page, FOUND_CARD);

      await page.goto(APP.AGENTS);
      await startConnect(page, "ftp://agent.example.com");

      await expect(page.getByText("Enter a valid http or https URL.")).toBeVisible();
      expect(fetchBodies).toHaveLength(0);
    });

    for (const [name, respond, message] of [
      [
        "publishes no card",
        (route: Route) => json(route, { found: false, outcome: "no_card" }),
        CARD_UNAVAILABLE,
      ],
      [
        "cannot be reached",
        (route: Route) => json(route, { found: false, outcome: "unreachable" }),
        CARD_UNREACHABLE,
      ],
      [
        "is refused by the gateway",
        (route: Route) => json(route, { detail: "Insufficient permissions" }, 403),
        CARD_ERROR,
      ],
    ] as const) {
      test(`says why and opens manual entry when the agent ${name}`, async ({ page }) => {
        await mockAgentList(page, []);
        await page.route(
          (url) => url.pathname.endsWith("/a2a/fetch-card"),
          (route) => respond(route),
        );

        await page.goto(APP.AGENTS);
        await startConnect(page);

        await expect(page.getByText(message)).toBeVisible();
        await expect(page.getByRole("button", { name: "Enter manually" })).toHaveAttribute(
          "aria-expanded",
          "true",
        );
        await expect(page.getByPlaceholder("Add an agent name")).toBeVisible();
      });
    }
  });

  test.describe("a card that needs a credential to be read", () => {
    test("asks for a credential, reads the card again with it, and reports a rejected one", async ({
      page,
    }) => {
      await mockAgentList(page, []);
      const bodies: Array<{ headers?: Record<string, string> }> = [];
      await page.route(
        (url) => url.pathname.endsWith("/a2a/fetch-card"),
        async (route) => {
          const body = route.request().postDataJSON();
          bodies.push(body);
          await (body.headers?.Authorization === "Bearer secret"
            ? json(route, FOUND_CARD)
            : json(route, { found: false, outcome: "auth_required", authScheme: "Bearer" }));
        },
      );

      await page.goto(APP.AGENTS);
      await startConnect(page);

      await expect(page.getByText(CARD_AUTH_REQUIRED)).toBeVisible();
      await page.getByLabel(/Credential/).fill("wrong");
      await page.getByRole("button", { name: "Continue" }).click();

      await expect(page.getByText(CARD_CREDENTIAL_REJECTED)).toBeVisible();
      await expect(page.getByPlaceholder("Add URL for a running agent...")).toHaveValue(
        "https://agent.example.com",
      );
      await expect(page.getByLabel(/Credential/)).toHaveValue("wrong");

      await page.getByLabel(/Credential/).fill("secret");
      await page.getByRole("button", { name: "Continue" }).click();

      await expect(page.getByText("Visual Router")).toBeVisible();
      expect(bodies.map((body) => body.headers)).toEqual([
        undefined,
        { Authorization: "Bearer wrong" },
        { Authorization: "Bearer secret" },
      ]);
    });
  });

  test.describe("correcting the URL after the card could not be read", () => {
    test("puts manual entry away and reads the card again", async ({ page }) => {
      await mockAgentList(page, []);
      let reads = 0;
      await page.route(
        (url) => url.pathname.endsWith("/a2a/fetch-card"),
        async (route) => {
          reads += 1;
          await (reads === 1
            ? json(route, { found: false, outcome: "no_card" })
            : json(route, FOUND_CARD));
        },
      );

      await page.goto(APP.AGENTS);
      await startConnect(page);
      await expect(page.getByText(CARD_UNAVAILABLE)).toBeVisible();

      await page
        .getByPlaceholder("Add URL for a running agent...")
        .fill("https://agent.example.com/v2");

      await expect(page.getByText(CARD_UNAVAILABLE)).toBeHidden();
      await expect(page.getByRole("button", { name: "Enter manually" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      await page.getByRole("button", { name: "Continue" }).click();

      await expect(page.getByRole("heading", { name: "Visual Router" })).toBeVisible();
      expect(reads).toBe(2);
    });
  });

  test.describe("enter an agent manually", () => {
    const fillRequired = async (page: Page) => {
      await page.getByPlaceholder("Add an agent name").fill("Echo agent");
      await page.getByPlaceholder("https://agents.example.com/a2a").fill("http://127.0.0.1:9100");
    };

    test("is collapsed until expanded", async ({ page }) => {
      await mockAgentList(page, []);

      await page.goto(APP.AGENTS);
      await page.getByRole("button", { name: /Connect agent/ }).click();

      const toggle = page.getByRole("button", { name: "Enter manually" });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByPlaceholder("Add an agent name")).toBeHidden();

      await toggle.click();

      await expect(page.getByPlaceholder("Add an agent name")).toBeVisible();
      await expect(page.getByRole("radio", { name: "JSON-RPC" })).toBeChecked();
      await expect(page.getByRole("radio", { name: "A2A 1.0" })).toBeChecked();
      await expect(page.getByRole("radio", { name: "None" })).toBeChecked();
    });

    test("registers an agent from the details, with credentials", async ({ page }) => {
      let registered = false;
      await mockAgentList(page, () =>
        registered ? [makeAgent("echo", { name: "Echo agent" })] : [],
      );
      const fetchBodies = await mockFetchCard(page, { found: false, outcome: "no_card" });
      const createBodies = await mockRegisterAgent(page, async (route) => {
        registered = true;
        await json(route, makeAgent("echo", { name: "Echo agent" }), 201);
      });

      await page.goto(APP.AGENTS);
      await startConnect(page, "https://agent.example.com/agent.json");
      await expect(page.getByText(CARD_UNAVAILABLE)).toBeVisible();

      await fillRequired(page);
      await page.getByRole("radio", { name: "A2A 0.3" }).click();
      // The radio is visually hidden; users click its tab label.
      await page.locator('label[for="agent-auth-bearer"]').click();
      await page.getByPlaceholder("Paste bearer token...").fill("s3cret");
      await page.getByPlaceholder("Add a tag").fill("testing, echo");
      await page.getByPlaceholder("Add an optional description...").fill("Echoes text back");
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected Echo agent/)).toBeVisible();
      await expect(page.getByText("Echo agent", { exact: true })).toBeVisible();

      expect(fetchBodies).toHaveLength(1);
      expect(createBodies).toHaveLength(1);
      expect(createBodies[0]).toMatchObject({
        agent: {
          name: "Echo agent",
          endpoint_url: "http://127.0.0.1:9100",
          protocol_version: "0.3",
          auth_type: "bearer",
          auth_token: "s3cret",
          description: "Echoes text back",
          tags: ["testing", "echo"],
        },
        visibility: "public",
      });
    });

    test("registers without reading a card or needing the URL", async ({ page }) => {
      await mockAgentList(page, []);
      const fetchBodies = await mockFetchCard(page, FOUND_CARD);
      const createBodies = await mockRegisterAgent(page, (route) =>
        json(route, makeAgent("echo", { name: "Echo agent" }), 201),
      );

      await page.goto(APP.AGENTS);
      await page.getByRole("button", { name: /Connect agent/ }).click();
      await page.getByRole("button", { name: "Enter manually" }).click();
      await fillRequired(page);
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected Echo agent/)).toBeVisible();
      expect(fetchBodies).toHaveLength(0);
      expect(createBodies).toHaveLength(1);
    });

    test("sends the HTTP+JSON binding when it is chosen", async ({ page }) => {
      await mockAgentList(page, []);
      const createBodies = await mockRegisterAgent(page, (route) =>
        json(route, makeAgent("echo", { name: "Echo agent" }), 201),
      );

      await page.goto(APP.AGENTS);
      await page.getByRole("button", { name: /Connect agent/ }).click();
      await page.getByRole("button", { name: "Enter manually" }).click();
      await expect(page.getByRole("radio", { name: "JSON-RPC" })).toBeChecked();
      await fillRequired(page);
      await page.getByRole("radio", { name: "HTTP+JSON" }).click();
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(toast(page, /Connected Echo agent/)).toBeVisible();
      expect(createBodies).toHaveLength(1);
      expect(createBodies[0]).toMatchObject({ agent: { protocol_binding: "http_json" } });
    });

    test("needs a name and a valid endpoint before registering", async ({ page }) => {
      await mockAgentList(page, []);
      const createBodies = await mockRegisterAgent(page, (route) => json(route, {}, 201));

      await page.goto(APP.AGENTS);
      await page.getByRole("button", { name: /Connect agent/ }).click();
      await page.getByRole("button", { name: "Enter manually" }).click();
      await page.getByPlaceholder("https://agents.example.com/a2a").fill("ftp://nope");
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(page.getByText("Enter a name for the agent.")).toBeVisible();
      await expect(page.getByText("Enter a valid http or https endpoint URL.")).toBeVisible();
      expect(createBodies).toHaveLength(0);
    });

    test("shows the server's reason and keeps the form when registration fails", async ({
      page,
    }) => {
      await mockAgentList(page, []);
      await mockRegisterAgent(page, (route) =>
        json(route, { detail: "Agent name already exists" }, 409),
      );

      await page.goto(APP.AGENTS);
      await page.getByRole("button", { name: /Connect agent/ }).click();
      await page.getByRole("button", { name: "Enter manually" }).click();
      await fillRequired(page);
      await page.getByRole("button", { name: "Connect" }).click();

      await expect(page.getByText("Agent name already exists")).toBeVisible();
      await expect(page.getByPlaceholder("Add an agent name")).toHaveValue("Echo agent");

      // Closing manual entry does not hide why registration failed.
      await page.getByRole("button", { name: "Enter manually" }).click();
      await expect(page.getByText("Agent name already exists")).toBeVisible();
    });
  });

  test.describe("list", () => {
    test("renders a card per agent with its status indicator", async ({ page }) => {
      await mockAgentList(page, [ALPHA, BETA]);

      await page.goto(APP.AGENTS);

      await expect(page.getByText("Agent alpha")).toBeVisible();
      await expect(page.getByText("Description for alpha")).toHaveCount(0);
      await expect(page.getByRole("img", { name: "Active", exact: true })).toHaveCount(1);
      await expect(page.getByRole("img", { name: "Inactive", exact: true })).toHaveCount(1);
    });

    test("shows an agent's skills with a count, and its tags only when it lists no skills", async ({
      page,
    }) => {
      await mockAgentList(page, [
        makeAgent("skilled", {
          name: "Skilled agent",
          tags: [{ id: "billing", label: "billing" }],
          capabilities: {
            skills: [
              { id: "echo", name: "Echo" },
              { id: "route", name: "Route" },
            ],
          },
        }),
        makeAgent("plain", { name: "Plain agent", tags: [{ id: "ops", label: "ops" }] }),
      ]);

      await page.goto(APP.AGENTS);

      const plainCard = (target: Page) =>
        target.locator('[data-slot="card"]').filter({ hasText: "Plain agent" });
      const skilled = page.locator('[data-slot="card"]').filter({ hasText: "Skilled agent" });
      await expect(skilled.getByText("2 skills")).toBeVisible();
      await expect(skilled.getByText("Echo")).toBeVisible();
      await expect(skilled.getByText("Route")).toBeVisible();
      await expect(page.getByText("billing")).toBeHidden();
      await expect(plainCard(page).getByText("ops", { exact: true })).toBeVisible();

      await expect(plainCard(page).getByText(/skills?$/)).toBeHidden();
    });

    test("requests disabled agents too (include_inactive=true)", async ({ page }) => {
      let requestedUrl = "";
      await page.route(
        (url) => /\/a2a\/?$/.test(url.pathname),
        async (route) => {
          requestedUrl = route.request().url();
          await json(route, [ALPHA]);
        },
      );

      await page.goto(APP.AGENTS);

      await expect(page.getByText("Agent alpha")).toBeVisible();
      expect(new URL(requestedUrl).searchParams.get("include_inactive")).toBe("true");
    });

    test("shows an error state when the API fails", async ({ page }) => {
      await mockAgentList(page, [], 500);

      await page.goto(APP.AGENTS);

      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.getByText("Error loading agents")).toBeVisible();
    });
  });

  test.describe("enable and disable", () => {
    test("disables an enabled agent", async ({ page }) => {
      let stateUrl = "";
      await mockAgentList(page, [ALPHA]);
      await mockAgentMutation(page, "alpha", "state", "POST", async (route) => {
        stateUrl = route.request().url();
        await json(route, { ...ALPHA, enabled: false });
      });

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");
      await page.getByRole("menuitem", { name: "Disable" }).click();

      await expect(toast(page, /Disabled Agent alpha/)).toBeVisible();
      await expect(page.getByRole("img", { name: "Inactive", exact: true })).toBeVisible();
      expect(new URL(stateUrl).searchParams.get("activate")).toBe("false");
    });

    test("enables a disabled agent", async ({ page }) => {
      let stateUrl = "";
      await mockAgentList(page, [BETA]);
      await mockAgentMutation(page, "beta", "state", "POST", async (route) => {
        stateUrl = route.request().url();
        await json(route, { ...BETA, enabled: true });
      });

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent beta");
      await page.getByRole("menuitem", { name: "Enable" }).click();

      await expect(toast(page, /Enabled Agent beta/)).toBeVisible();
      await expect(page.getByRole("img", { name: "Active", exact: true })).toBeVisible();
      expect(new URL(stateUrl).searchParams.get("activate")).toBe("true");
    });

    test("rolls back and shows an error toast when the request fails", async ({ page }) => {
      await mockAgentList(page, [ALPHA]);
      await mockAgentMutation(page, "alpha", "state", "POST", (route) =>
        json(route, { detail: "Gateway unavailable" }, 500),
      );

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");
      await page.getByRole("menuitem", { name: "Disable" }).click();

      await expect(toast(page, /Gateway unavailable/)).toBeVisible();
      await expect(page.getByRole("img", { name: "Active", exact: true })).toBeVisible();
    });
  });

  test.describe("delete", () => {
    test("asks for confirmation and does not delete until confirmed", async ({ page }) => {
      let deleteCount = 0;
      await mockAgentList(page, [ALPHA]);
      await mockAgentMutation(page, "alpha", "", "DELETE", async (route) => {
        deleteCount += 1;
        await json(route, { status: "success", message: "deleted" });
      });

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");
      await page.getByRole("menuitem", { name: "Delete" }).click();

      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Agent alpha");
      expect(deleteCount).toBe(0);
    });

    test("keeps the agent when the confirmation is cancelled", async ({ page }) => {
      let deleteCount = 0;
      await mockAgentList(page, [ALPHA]);
      await mockAgentMutation(page, "alpha", "", "DELETE", async (route) => {
        deleteCount += 1;
        await json(route, {});
      });

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();

      await expect(page.getByRole("alertdialog")).toBeHidden();
      await expect(page.getByText("Agent alpha")).toBeVisible();
      expect(deleteCount).toBe(0);
    });

    test("removes the agent and shows a success toast once confirmed", async ({ page }) => {
      let deleteCount = 0;
      await mockAgentList(page, [ALPHA, BETA]);
      await mockAgentMutation(page, "alpha", "", "DELETE", async (route) => {
        deleteCount += 1;
        await json(route, { status: "success", message: "deleted" });
      });

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

      await expect(toast(page, /Deleted Agent alpha/)).toBeVisible();
      await expect(page.getByText("Agent alpha")).toBeHidden();
      await expect(page.getByText("Agent beta")).toBeVisible();
      expect(deleteCount).toBe(1);
    });

    test("keeps the agent and shows an error toast when the delete fails", async ({ page }) => {
      await mockAgentList(page, [ALPHA]);
      await mockAgentMutation(page, "alpha", "", "DELETE", (route) =>
        json(route, { detail: "Agent is in use" }, 409),
      );

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();

      await expect(toast(page, /Agent is in use/)).toBeVisible();
      await expect(page.getByText("Agent alpha")).toBeVisible();
    });
  });

  test.describe("permissions", () => {
    test("offers only Enable/Disable with a2a.update alone", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read", "a2a.update"] });
      await mockAgentList(page, [ALPHA]);

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");

      await expect(page.getByRole("menuitem", { name: "Disable" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Delete" })).toBeHidden();
    });

    test("offers only Delete with a2a.delete alone", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read", "a2a.delete"] });
      await mockAgentList(page, [ALPHA]);

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");

      await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Disable" })).toBeHidden();
    });

    test("offers only View details without update or delete permission", async ({
      page,
      apiMock,
    }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read"] });
      await mockAgentList(page, [ALPHA]);

      await page.goto(APP.AGENTS);
      await openActions(page, "Agent alpha");

      await expect(page.getByRole("menuitem", { name: "View details" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Disable" })).toBeHidden();
      await expect(page.getByRole("menuitem", { name: "Delete" })).toBeHidden();
    });
  });

  test.describe("edit an agent", () => {
    const EDITABLE = makeAgent("alpha", {
      name: "objekts router",
      description: "Routes visual production briefs.",
      endpointUrl: "https://objekts.example.com/a2a/v1",
      protocolVersion: "1.0",
      tags: [{ label: "development" }],
      visibility: "public",
    });

    /**
     * A gateway that holds one agent: GET /a2a lists it, and PUT /a2a/alpha stores the body
     * and answers with the agent as stored. Records every PUT body.
     */
    async function mockEditableAgent(
      page: Page,
      agent: Agent = EDITABLE,
      respond?: (route: Route, body: Record<string, unknown>) => Promise<void> | void,
    ) {
      let stored = agent;
      const bodies: Array<Record<string, unknown>> = [];
      await mockAgentList(page, () => [stored]);
      await page.route(
        (url) => url.pathname.endsWith("/a2a/alpha"),
        async (route) => {
          if (route.request().method() !== "PUT") return route.fallback();
          const body = route.request().postDataJSON() as Record<string, unknown>;
          bodies.push(body);
          if (respond) return respond(route, body);
          stored = { ...stored, ...body } as Agent;
          return json(route, stored);
        },
      );
      return bodies;
    }

    async function openEdit(page: Page, name = "objekts router") {
      await page.goto(APP.AGENTS);
      await openActions(page, name);
      await page.getByRole("menuitem", { name: "Edit" }).click();
    }

    const nameField = (page: Page) => page.getByPlaceholder("Add an agent name");
    const save = (page: Page) => page.getByRole("button", { name: "Save changes" });
    /** The credential tabs are visually hidden radios; users click the tab label. */
    const authTab = (page: Page, type: string) =>
      page.locator(`label[for="agent-edit-auth-${type}"]`);

    test("lists Edit directly above Delete in the card menu", async ({ page }) => {
      await mockEditableAgent(page);

      await page.goto(APP.AGENTS);
      await openActions(page, "objekts router");

      await expect(page.getByRole("menuitem")).toHaveText([
        "View details",
        "Disable",
        "Edit",
        "Delete",
      ]);
    });

    test("is hidden without a2a.update", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read", "a2a.delete"] });
      await mockEditableAgent(page);

      await page.goto(APP.AGENTS);
      await openActions(page, "objekts router");

      await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Edit" })).toBeHidden();
    });

    test("opens a form that starts from the agent's values", async ({ page }) => {
      await mockEditableAgent(page);

      await openEdit(page);

      await expect(page.getByRole("heading", { name: "Edit objekts router" })).toBeVisible();
      await expect(nameField(page)).toHaveValue("objekts router");
      await expect(page.getByPlaceholder("https://agents.example.com/a2a")).toHaveValue(
        "https://objekts.example.com/a2a/v1",
      );
      await expect(page.getByPlaceholder("Add an optional description...")).toHaveValue(
        "Routes visual production briefs.",
      );
      await expect(page.getByText("development")).toBeVisible();
      await expect(page.getByRole("radio", { name: "A2A 1.0" })).toBeChecked();
    });

    test("sends only the changed field and shows it in the list", async ({ page }) => {
      const bodies = await mockEditableAgent(page);

      await openEdit(page);
      await nameField(page).fill("objekts router v2");
      await save(page).click();

      await expect(toast(page, /Saved objekts router v2/)).toBeVisible();
      await expect(page.getByText("objekts router v2", { exact: true })).toBeVisible();
      await expect(nameField(page)).toBeHidden();
      expect(bodies).toEqual([{ name: "objekts router v2" }]);
    });

    test("never sends capabilities or skills", async ({ page }) => {
      const bodies = await mockEditableAgent(
        page,
        makeAgent("alpha", { ...EDITABLE, capabilities: { streaming: true } }),
      );

      await openEdit(page);
      await page.getByPlaceholder("https://agents.example.com/a2a").fill("https://new.example.com");
      await save(page).click();

      await expect(toast(page, /Saved/)).toBeVisible();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toEqual({ endpoint_url: "https://new.example.com" });
    });

    test("sends nothing when no field was touched", async ({ page }) => {
      const bodies = await mockEditableAgent(page);

      await openEdit(page);
      await save(page).click();

      await expect(nameField(page)).toBeHidden();
      await expect(page.getByText("objekts router", { exact: true })).toBeVisible();
      expect(bodies).toHaveLength(0);
    });

    test("returns to the list on Cancel without saving", async ({ page }) => {
      const bodies = await mockEditableAgent(page);

      await openEdit(page);
      await nameField(page).fill("something else");
      await page.getByRole("button", { name: "Cancel" }).click();

      await expect(page.getByText("objekts router", { exact: true })).toBeVisible();
      await expect(nameField(page)).toBeHidden();
      expect(bodies).toHaveLength(0);
    });

    test("needs a name and a valid endpoint before saving", async ({ page }) => {
      const bodies = await mockEditableAgent(page);

      await openEdit(page);
      await nameField(page).fill("");
      await page.getByPlaceholder("https://agents.example.com/a2a").fill("ftp://nope");
      await save(page).click();

      await expect(page.getByText("Enter a name for the agent.")).toBeVisible();
      await expect(page.getByText("Enter a valid http or https endpoint URL.")).toBeVisible();
      expect(bodies).toHaveLength(0);
    });

    test("shows a name conflict on the name field and keeps the form", async ({ page }) => {
      await mockEditableAgent(page, EDITABLE, (route) =>
        json(route, { detail: "Public A2A Agent already exists with name: taken" }, 409),
      );

      await openEdit(page);
      await nameField(page).fill("taken");
      await save(page).click();

      await expect(
        page.getByText("Public A2A Agent already exists with name: taken"),
      ).toBeVisible();
      await expect(nameField(page)).toHaveValue("taken");
    });

    test("reports any other failure and keeps the form", async ({ page }) => {
      await mockEditableAgent(page, EDITABLE, (route) =>
        json(route, { detail: "Only the owner can update this agent" }, 403),
      );

      await openEdit(page);
      await nameField(page).fill("renamed");
      await save(page).click();

      await expect(page.getByText("Only the owner can update this agent")).toBeVisible();
      await expect(nameField(page)).toHaveValue("renamed");
    });

    test.describe("credentials", () => {
      const WITH_BEARER = makeAgent("alpha", {
        ...EDITABLE,
        authType: "bearer",
        authToken: "super-secret-token", // pragma: allowlist secret
      });

      test("names the type in use, never shows the credential, and keeps it by default", async ({
        page,
      }) => {
        const bodies = await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);

        await expect(
          page.getByText("Uses Bearer token. The stored credential is not shown."),
        ).toBeVisible();
        await expect(page.getByText("Authentication type", { exact: true })).toBeVisible();
        await expect(page.locator("body")).not.toContainText("super-secret-token");

        await nameField(page).fill("renamed");
        await save(page).click();

        await expect(toast(page, /Saved renamed/)).toBeVisible();
        expect(bodies).toHaveLength(1);
        expect(Object.keys(bodies[0])).toEqual(["name"]);
      });

      test("replaces the credential with custom headers, sent with the auth type", async ({
        page,
      }) => {
        const bodies = await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);
        await page.getByRole("button", { name: "Change credentials" }).click();
        await authTab(page, "authheaders").click();
        await page.getByPlaceholder("e.g. X-API-Key...").fill("X-API-Key");
        await page.getByPlaceholder("Add header value...").fill("new-key-value");
        await save(page).click();

        await expect(toast(page, /Saved/)).toBeVisible();
        expect(bodies).toEqual([
          {
            auth_type: "authheaders",
            auth_headers: [{ key: "X-API-Key", value: "new-key-value" }],
          },
        ]);
      });

      test("replaces the credential with a bearer token", async ({ page }) => {
        const bodies = await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);
        await page.getByRole("button", { name: "Change credentials" }).click();
        await authTab(page, "bearer").click();
        await page.getByPlaceholder("Paste bearer token...").fill("fresh-token");
        await save(page).click();

        await expect(toast(page, /Saved/)).toBeVisible();
        expect(bodies).toEqual([{ auth_type: "bearer", auth_token: "fresh-token" }]);
      });

      test("clears the credential when None is chosen", async ({ page }) => {
        const bodies = await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);
        await page.getByRole("button", { name: "Change credentials" }).click();
        await authTab(page, "none").click();
        await save(page).click();

        await expect(toast(page, /Saved/)).toBeVisible();
        expect(bodies).toEqual([{ auth_type: "none" }]);
      });

      test("asks for the credential once a type is chosen", async ({ page }) => {
        const bodies = await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);
        await page.getByRole("button", { name: "Change credentials" }).click();
        await authTab(page, "bearer").click();
        await save(page).click();

        await expect(page.getByText("Enter the credentials the agent requires.")).toBeVisible();
        expect(bodies).toHaveLength(0);
      });

      test("goes back to keeping the credential, dropping what was typed", async ({ page }) => {
        const bodies = await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);
        await page.getByRole("button", { name: "Change credentials" }).click();
        await authTab(page, "bearer").click();
        await page.getByPlaceholder("Paste bearer token...").fill("typed-and-dropped");
        await page.getByRole("button", { name: "Keep the stored credential" }).click();
        await save(page).click();

        await expect(nameField(page)).toBeHidden();
        expect(bodies).toHaveLength(0);
      });

      test("does not offer OAuth as a replacement", async ({ page }) => {
        await mockEditableAgent(page, WITH_BEARER);

        await openEdit(page);
        await page.getByRole("button", { name: "Change credentials" }).click();

        await expect(authTab(page, "authheaders")).toBeVisible();
        await expect(authTab(page, "oauth")).toHaveCount(0);
      });

      test("says no credential is stored for an agent without one", async ({ page }) => {
        await mockEditableAgent(page);

        await openEdit(page);

        await expect(page.getByText("No credential is stored.")).toBeVisible();
      });
    });

    test("changes the protocol binding and version", async ({ page }) => {
      const bodies = await mockEditableAgent(
        page,
        makeAgent("alpha", { ...EDITABLE, protocolBinding: "jsonrpc" }),
      );

      await openEdit(page);
      await expect(page.getByRole("radio", { name: "JSON-RPC" })).toBeChecked();
      await expect(page.getByRole("radio", { name: "A2A 1.0" })).toBeChecked();

      await page.getByRole("radio", { name: "HTTP+JSON" }).click();
      await page.getByRole("radio", { name: "A2A 0.3" }).click();
      await save(page).click();

      await expect(toast(page, /Saved/)).toBeVisible();
      expect(bodies).toEqual([{ protocol_binding: "http_json", protocol_version: "0.3" }]);
    });
  });

  test.describe("details panel", () => {
    const DETAILED = makeAgent("alpha", {
      name: "objekts router",
      description: "Routes visual production briefs.",
      endpointUrl: "https://objekts.example.com/a2a/v1",
      authType: "bearer",
      authToken: "super-secret-token", // pragma: allowlist secret
      tags: [{ label: "development" }],
      team: "Platform",
      teamId: "team-1",
      ownerEmail: "admin@example.com",
      visibility: "public",
    });
    const REGISTERED_CARD = {
      name: "objekts router",
      defaultInputModes: ["text", "application/pdf"],
      defaultOutputModes: ["text", "application/json"],
      capabilities: { streaming: true },
      skills: [{ name: "Vendor-fit routing" }],
    };
    const BINDINGS = {
      total: 1,
      bindings: [
        {
          id: "b1",
          teamId: "team-1",
          agentName: "objekts router",
          pluginId: "pii-filter",
          mode: "enforce",
          priority: 10,
          config: {},
          createdAt: "2026-11-04T14:32:08Z",
          createdBy: "a@example.com",
          updatedAt: "2026-11-04T14:32:08Z",
          updatedBy: "a@example.com",
        },
      ],
    };

    /** Stubs what the panel reads: the agent, its card and its team's plugin bindings. */
    async function mockDetails(page: Page, agent: Agent = DETAILED) {
      await mockAgentList(page, [agent]);
      await page.route(
        (url) => url.pathname.endsWith("/a2a/alpha"),
        (route) => (route.request().method() === "GET" ? json(route, agent) : route.fallback()),
      );
      await page.route(
        (url) => url.pathname.endsWith("/a2a/alpha/card"),
        (route) => json(route, REGISTERED_CARD),
      );
      await page.route(
        (url) => url.pathname.endsWith("/a2a-agents/plugin-bindings/team-1"),
        (route) => json(route, BINDINGS),
      );
    }

    async function openDetails(page: Page) {
      await page.goto(APP.AGENTS);
      await openActions(page, "objekts router");
      await page.getByRole("menuitem", { name: "View details" }).click();
      return page.getByRole("region", { name: "objekts router" });
    }

    test("opens from the card menu and shows the configuration", async ({ page }) => {
      await mockDetails(page);

      const panel = await openDetails(page);

      await expect(panel.getByText("Routes visual production briefs.")).toBeVisible();
      await expect(panel.getByText("Platform")).toBeVisible();
      await expect(panel.getByText("admin@example.com")).toBeVisible();
      await expect(panel.getByText("A2A v1.0")).toBeVisible();
      await expect(panel.getByText("generic")).toBeVisible();
      await expect(panel.getByText("Vendor-fit routing")).toBeVisible();
      await expect(panel.getByText("text, application/pdf")).toBeVisible();
      await expect(panel.getByText("Bearer token in Authorization header")).toBeVisible();
    });

    test("never shows a credential value", async ({ page }) => {
      await mockDetails(page);

      const panel = await openDetails(page);
      await expect(panel.getByText("Vendor-fit routing")).toBeVisible();

      await expect(page.locator("body")).not.toContainText("super-secret-token");
    });

    test("lists Edit directly above Delete and opens the edit form", async ({ page }) => {
      await mockDetails(page);
      await page.route(
        (url) => url.pathname.endsWith("/a2a/alpha"),
        (route) => (route.request().method() === "PUT" ? json(route, DETAILED) : route.fallback()),
      );

      const panel = await openDetails(page);
      await panel.getByRole("button", { name: "Actions for objekts router" }).click();

      await expect(page.getByRole("menuitem")).toHaveText(["Disable", "Edit", "Delete"]);

      await page.getByRole("menuitem", { name: "Edit" }).click();

      await expect(page.getByRole("heading", { name: "Edit objekts router" })).toBeVisible();
      await expect(panel).toBeHidden();
    });

    test("hides Edit in the panel menu without a2a.update", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read", "a2a.delete", "tools.read"] });
      await mockDetails(page);

      const panel = await openDetails(page);
      await panel.getByRole("button", { name: "Actions for objekts router" }).click();

      await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Edit" })).toBeHidden();
    });

    test("does nothing when the card is clicked, and closes with Escape once opened", async ({
      page,
    }) => {
      await mockDetails(page);
      await page.goto(APP.AGENTS);

      await page.getByText("objekts router").click();
      await expect(page.getByText("Agent details", { exact: true })).toHaveCount(0);

      await openActions(page, "objekts router");
      await page.getByRole("menuitem", { name: "View details" }).click();
      const panel = page.getByRole("region", { name: "objekts router" });
      await expect(panel.getByText("Agent details", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");

      await expect(panel).toBeHidden();
    });

    test("updates the status after disabling the agent", async ({ page }) => {
      await mockDetails(page);
      await mockAgentMutation(page, "alpha", "state", "POST", (route) =>
        json(route, { ...DETAILED, enabled: false }),
      );

      const panel = await openDetails(page);
      await expect(panel.getByText("Enabled", { exact: true })).toBeVisible();

      await panel.getByRole("button", { name: "Actions for objekts router" }).click();
      await page.getByRole("menuitem", { name: "Disable" }).click();

      await expect(panel.getByText("Disabled", { exact: true })).toBeVisible();
    });

    test("adds a tag and sends the full tag list", async ({ page }) => {
      await mockDetails(page);
      let body: unknown;
      await page.route(
        (url) => url.pathname.endsWith("/a2a/alpha"),
        async (route) => {
          if (route.request().method() !== "PUT") return route.fallback();
          body = route.request().postDataJSON();
          return json(route, {
            ...DETAILED,
            tags: [{ label: "development" }, { label: "alerts" }],
          });
        },
      );

      const panel = await openDetails(page);
      await panel.getByRole("button", { name: "Add tags" }).click();
      await panel.getByRole("textbox", { name: "Add tags" }).fill("alerts");
      await panel.getByRole("button", { name: "Add", exact: true }).click();

      await expect(panel.getByText("alerts")).toBeVisible();
      expect(body).toEqual({ tags: ["development", "alerts"] });
    });

    test("shows the plugins bound to the agent and removes one", async ({ page }) => {
      await mockDetails(page);
      let deleted = false;
      await page.route(
        (url) => url.pathname.endsWith("/a2a-agents/plugin-bindings/b1"),
        (route) => {
          deleted = route.request().method() === "DELETE";
          return json(route, { id: "b1" });
        },
      );

      const panel = await openDetails(page);
      await expect(panel.getByText("pii-filter")).toBeVisible();
      await panel.getByRole("button", { name: "Remove pii-filter" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();

      await expect(panel.getByText("pii-filter")).toBeHidden();
      expect(deleted).toBe(true);
    });

    test("hides the lifecycle actions and the add-tag option without a2a.update", async ({
      page,
      apiMock,
    }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read"] });
      await mockDetails(page);

      const panel = await openDetails(page);

      await expect(panel.getByText("Agent details", { exact: true })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Actions for objekts router" })).toHaveCount(
        0,
      );
      await expect(panel.getByRole("button", { name: "Add tags" })).toBeDisabled();
    });

    test("hides plugin removal without tools.manage_plugins", async ({ page, apiMock }) => {
      await apiMock.mockPermissions({ permissions: ["a2a.read", "tools.read"] });
      await mockDetails(page);

      const panel = await openDetails(page);

      await expect(panel.getByText("pii-filter")).toBeVisible();
      await expect(panel.getByRole("button", { name: "Remove pii-filter" })).toHaveCount(0);
    });

    test.describe("adding skills", () => {
      const SKILL = {
        id: "tender_support",
        name: "Tender support",
        description: "Helps with tenders",
        tags: ["tender"],
      };

      /**
       * An agent added by hand: no stored card, and a card built from its own skills.
       * `PUT` bodies are collected in `puts`; the reply is the agent with those skills.
       */
      async function mockManualAgent(
        page: Page,
        {
          skills = [] as Array<Record<string, unknown>>,
          putStatus = 200,
        }: { skills?: Array<Record<string, unknown>>; putStatus?: number } = {},
      ) {
        const agent = { ...DETAILED, skills };
        const puts: Array<{ skills: Array<Record<string, unknown>> }> = [];
        await mockDetails(page, agent);
        await page.route(
          (url) => url.pathname.endsWith("/a2a/alpha/stored-card"),
          (route) => json(route, { detail: "No stored Agent Card for this agent" }, 404),
        );
        await page.route(
          (url) => url.pathname.endsWith("/a2a/alpha/card"),
          (route) => json(route, { ...REGISTERED_CARD, skills }),
        );
        await page.route(
          (url) => url.pathname.endsWith("/a2a/alpha"),
          async (route) => {
            if (route.request().method() !== "PUT") return route.fallback();
            const body = route.request().postDataJSON();
            puts.push(body);
            if (putStatus !== 200) return json(route, { detail: "Skill rejected" }, putStatus);
            return json(route, { ...agent, skills: body.skills });
          },
        );
        return puts;
      }

      const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Add skill" });

      // While the dialog is open the panel behind it is hidden from the accessibility tree,
      // so what the panel shows is checked with `before` first, or after the dialog closes.
      async function openDialog(page: Page, before?: (panel: Locator) => Promise<void>) {
        const panel = await openDetails(page);
        await before?.(panel);
        await panel.getByRole("button", { name: "Add skill" }).click();
        const dialog = dialogOf(page);
        await expect(dialog).toBeVisible();
        return { panel, dialog };
      }

      async function fillSkill(
        dialog: ReturnType<typeof dialogOf>,
        { name, description = "Routes to prod", tags = "routing, prod" }: Record<string, string>,
      ) {
        await dialog.getByRole("textbox", { name: /^Name/ }).fill(name);
        await dialog.getByRole("textbox", { name: /^Description/ }).fill(description);
        await dialog.getByRole("combobox", { name: /^Tags/ }).fill(tags);
        await dialog.getByRole("combobox", { name: /^Tags/ }).press("Enter");
      }

      test("adds a skill with an id taken from the name and lists it without reopening", async ({
        page,
      }) => {
        const puts = await mockManualAgent(page);
        const { panel, dialog } = await openDialog(page, (panel) =>
          expect(panel.getByText("No skills have been added yet.")).toBeVisible(),
        );

        await fillSkill(dialog, { name: "Production routing" });
        await dialog.getByRole("textbox", { name: "Example prompt 1" }).fill("Route this brief");
        await dialog.getByRole("button", { name: "Add skill" }).click();

        await expect(dialog).toBeHidden();
        await expect(panel.getByRole("list").getByText("Production routing")).toBeVisible();
        await expect(panel.getByText("No skills have been added yet.")).toBeHidden();
        await expect(page.getByText("Skill “Production routing” added.")).toBeVisible();
        expect(puts).toEqual([
          {
            skills: [
              {
                id: "production_routing",
                name: "Production routing",
                description: "Routes to prod",
                tags: ["routing", "prod"],
                examples: ["Route this brief"],
              },
            ],
          },
        ]);
      });

      test("reports a name whose id the agent already has, without saving", async ({ page }) => {
        const puts = await mockManualAgent(page, { skills: [SKILL] });
        const { dialog } = await openDialog(page);

        await fillSkill(dialog, { name: "Tender  SUPPORT" });
        await dialog.getByRole("button", { name: "Add skill" }).click();

        await expect(
          dialog.getByText("This agent already has a skill with this name."),
        ).toBeVisible();
        expect(puts).toHaveLength(0);

        // Changing the name clears the error and the skill can be saved.
        await dialog.getByRole("textbox", { name: /^Name/ }).fill("Tender support 2");
        await expect(
          dialog.getByText("This agent already has a skill with this name."),
        ).toBeHidden();
        await dialog.getByRole("button", { name: "Add skill" }).click();
        await expect(dialog).toBeHidden();
        expect(puts[0].skills.map((skill) => skill.id)).toEqual([
          "tender_support",
          "tender_support_2",
        ]);
      });

      test("shows the server's reason and keeps the form when saving fails", async ({ page }) => {
        const puts = await mockManualAgent(page, { putStatus: 422 });
        const { panel, dialog } = await openDialog(page);

        await fillSkill(dialog, { name: "Production routing" });
        await dialog.getByRole("button", { name: "Add skill" }).click();

        await expect(page.getByText("Skill rejected")).toBeVisible();
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole("textbox", { name: /^Name/ })).toHaveValue(
          "Production routing",
        );
        // Nothing was added: closing the dialog shows the panel still without skills.
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(panel.getByText("No skills have been added yet.")).toBeVisible();
        expect(puts).toHaveLength(1);
      });

      test("is not offered without a2a.update", async ({ page, apiMock }) => {
        await apiMock.mockPermissions({ permissions: ["a2a.read"] });
        await mockManualAgent(page);

        const panel = await openDetails(page);

        await expect(panel.getByText("No skills have been added yet.")).toBeHidden();
        await expect(panel.getByText("Agent details", { exact: true })).toBeVisible();
        await expect(panel.getByRole("button", { name: "Add skill" })).toHaveCount(0);
      });
    });
  });
});
