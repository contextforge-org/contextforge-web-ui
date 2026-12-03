import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { RouterProvider } from "@/router";
import { I18nProvider } from "@/i18n";
import { GatewayExposureStep } from "./GatewayExposureStep";

const savedGateway = {
  id: "source-1",
  name: "My saved catalog server",
  visibility: "team",
  teamId: "team-alpha",
};
beforeEach(() =>
  server.use(
    http.get("*/api/v1/mcp-servers/:id", () => HttpResponse.json(savedGateway)),
    http.get("*/api/tools", () =>
      HttpResponse.json([{ id: "tool-1", name: "search", displayName: "Search" }]),
    ),
    http.get("*/api/resources", () => HttpResponse.json([])),
    http.get("*/api/prompts", () => HttpResponse.json([])),
  ),
);

function renderStep(onBack = vi.fn()) {
  window.history.replaceState({}, "", "/app/server-catalog");
  return render(
    <RouterProvider>
      <I18nProvider>
        <GatewayExposureStep gatewayId="source-1" onBack={onBack} />
      </I18nProvider>
    </RouterProvider>,
  );
}

describe("GatewayExposureStep", () => {
  it("creates a virtual server with the saved name and scope and only the chosen components", async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    const componentGatewayIds: Array<string | null> = [];
    server.use(
      http.get("*/api/tools", ({ request }) => {
        componentGatewayIds.push(new URL(request.url).searchParams.get("gateway_id"));
        return HttpResponse.json([{ id: "tool-1", name: "search", displayName: "Search" }]);
      }),
      http.post("*/api/v1/virtual-servers", async ({ request }) => {
        create(await request.json());
        return HttpResponse.json({ id: "virtual-1" });
      }),
    );
    renderStep();
    expect(screen.getByRole("region", { name: "Expose components" })).toHaveFocus();
    await user.click(await screen.findByRole("checkbox", { name: /select search/i }));
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Expose components" }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        server: expect.objectContaining({
          name: savedGateway.name,
          visibility: "team",
          team_id: "team-alpha",
          associated_tools: ["tool-1"],
          associated_resources: [],
          associated_prompts: [],
        }),
        visibility: "team",
        team_id: "team-alpha",
      }),
    );
    expect(componentGatewayIds).toEqual(["source-1"]);
    await waitFor(() => expect(window.location.pathname).toBe("/app/gateways"));
  });

  it("skips without creating a virtual server", async () => {
    const user = userEvent.setup();
    const create = vi.fn();
    server.use(
      http.post("*/api/v1/virtual-servers", () => {
        create();
        return HttpResponse.json({});
      }),
    );
    renderStep();
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    expect(window.location.pathname).toBe("/app/gateways");
    expect(create).not.toHaveBeenCalled();
  });

  it("retries a source-details failure and keeps Back available", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    server.use(http.get("*/api/v1/mcp-servers/:id", () => new HttpResponse(null, { status: 500 })));
    renderStep(onBack);
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load this MCP server");
    server.use(http.get("*/api/v1/mcp-servers/:id", () => HttpResponse.json(savedGateway)));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("checkbox", { name: /select search/i });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("retains selections after virtual-server creation fails", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("*/api/v1/virtual-servers", () =>
        HttpResponse.json({ detail: "Name already exists" }, { status: 409 }),
      ),
    );
    renderStep();
    const selection = await screen.findByRole("checkbox", { name: /select search/i });
    await user.click(selection);
    await user.click(screen.getByRole("button", { name: "Expose components" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 409");
    expect(selection).toBeChecked();
    expect(window.location.pathname).toBe("/app/server-catalog");
  });
});
