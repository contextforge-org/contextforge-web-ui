import { describe, it, expect, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

import { toast } from "sonner";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "@/test/mocks/server";
import { renderWithProviders } from "@/test/test-utils";
import type { AgentTask } from "@/types/agentTask";
import { AgentTasksTab } from "./AgentTasksTab";

const task = (id: string, state: AgentTask["status"]["state"], extra: Partial<AgentTask> = {}) =>
  ({ id, status: { state }, ...extra }) as AgentTask;

const TASKS_URL = "/api/v1/a2a/agent-1/tasks";

describe("AgentTasksTab", () => {
  it("lists tasks with their state and offers Dismiss and Reply only on tasks that need input", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({
          tasks: [
            task("t1", "working"),
            task("t2", "input-required", {
              status: { state: "input-required", message: { parts: [{ text: "Which repo?" }] } },
            }),
            task("t3", "completed", { metadata: { severity: "success" } }),
            task("t4", "failed", { metadata: { severity: "error" } }),
            task("t5", "canceled"),
            task("t6", "rejected"),
          ],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);

    expect(await screen.findByText("Input required", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Which repo?")).toBeInTheDocument();
    expect(screen.getByText("Task running", { selector: "p" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Dismiss/ })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Reply" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Reply" })).toBeDisabled();
  });

  it("keeps input-required tasks under Require input and auth-required ones under Warnings", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({
          tasks: [task("t1", "working"), task("t2", "input-required"), task("t3", "auth-required")],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    await userEvent.click(screen.getByRole("tab", { name: /Require input/ }));
    expect(screen.getByText("Input required", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText("Sign-in required", { selector: "p" })).not.toBeInTheDocument();
    expect(screen.queryByText("Task running", { selector: "p" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /Warnings/ }));
    expect(screen.getByText("Sign-in required", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText("Input required", { selector: "p" })).not.toBeInTheDocument();
  });

  it("filters to tasks the response marks as warnings", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({
          tasks: [
            task("t1", "completed"),
            task("t2", "rejected", { metadata: { severity: "warning" } }),
          ],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await userEvent.click(await screen.findByRole("tab", { name: /Warnings/ }));
    expect(screen.queryByText("Task completed", { selector: "p" })).not.toBeInTheDocument();
    expect(screen.getByText("Task rejected", { selector: "p" })).toBeInTheDocument();
  });

  it("marks a completed task with a check icon even without a severity", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({ tasks: [task("t1", "completed")], nextPageToken: "" }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    const row = (await screen.findByText("Task completed", { selector: "p" })).closest("li");
    expect(row?.querySelector("svg.lucide-circle-check")).toBeInTheDocument();
  });

  it("counts failed and rejected tasks under Errors", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({
          tasks: [task("t1", "failed"), task("t2", "rejected"), task("t3", "completed")],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    const tab = await screen.findByRole("tab", { name: /Errors/ });
    expect(tab).toHaveTextContent("2");
    await userEvent.click(tab);
    expect(screen.getByText("Task failed", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Task rejected", { selector: "p" })).toBeInTheDocument();
    expect(screen.queryByText("Task completed", { selector: "p" })).not.toBeInTheDocument();
  });

  it("loads more with nextPageToken as pageToken and stops on an empty one", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.get(TASKS_URL, ({ request }) => {
        const token = new URL(request.url).searchParams.get("pageToken");
        seen.push(token);
        return token
          ? HttpResponse.json({ tasks: [task("t2", "completed")], nextPageToken: "" })
          : HttpResponse.json({ tasks: [task("t1", "working")], nextPageToken: "abc" });
      }),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await userEvent.click(await screen.findByRole("button", { name: "Load more tasks" }));
    await screen.findByText("Task completed", { selector: "p" });
    expect(screen.getByText("Task running", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Showing 2 tasks")).toBeInTheDocument();
    expect(seen).toEqual([null, "abc"]);
    expect(screen.queryByRole("button", { name: "Load more tasks" })).not.toBeInTheDocument();
  });

  it("asks for the chosen page size and starts again from the first page", async () => {
    const sizes: Array<string | null> = [];
    server.use(
      http.get(TASKS_URL, ({ request }) => {
        sizes.push(new URL(request.url).searchParams.get("pageSize"));
        return HttpResponse.json({ tasks: [task("t1", "working")], nextPageToken: "" });
      }),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    await userEvent.selectOptions(screen.getByLabelText("Per page:"), "50");
    await waitFor(() => expect(sizes).toEqual(["10", "50"]));
  });

  it("cancels a task after confirming, and says the agent continues", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({ tasks: [task("t1", "input-required")], nextPageToken: "" }),
      ),
      http.post(`${TASKS_URL}/t1/cancel`, () => HttpResponse.json(task("t1", "canceled"))),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await userEvent.click(await screen.findByRole("button", { name: /^Dismiss/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/The agent is not told/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Dismiss task" }));
    await screen.findByText("Task canceled", { selector: "p" });
    expect(screen.queryByRole("button", { name: /^Dismiss/ })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalled();
  });

  it("does not show a task as canceled when the response returns another state", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({ tasks: [task("t1", "input-required")], nextPageToken: "" }),
      ),
      http.post(`${TASKS_URL}/t1/cancel`, () =>
        HttpResponse.json(task("t1", "completed", { metadata: { severity: "success" } })),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await userEvent.click(await screen.findByRole("button", { name: /^Dismiss/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Dismiss task" }));
    await screen.findByText("Task completed", { selector: "p" });
    expect(screen.queryByText("Task canceled", { selector: "p" })).not.toBeInTheDocument();
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
  });

  it("hides cancel without permission, and shows the empty state", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({ tasks: [task("t1", "input-required")], nextPageToken: "" }),
      ),
    );
    const { unmount } = renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel={false} />);
    await screen.findByText("Input required", { selector: "p" });
    expect(screen.queryByRole("button", { name: /^Dismiss/ })).not.toBeInTheDocument();
    unmount();

    server.use(http.get(TASKS_URL, () => HttpResponse.json({ tasks: [], nextPageToken: "" })));
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    expect(await screen.findByText(/no tasks yet/)).toBeInTheDocument();
  });

  it("shows a permission message on 403", async () => {
    server.use(http.get(TASKS_URL, () => HttpResponse.json({ detail: "no" }, { status: 403 })));
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    expect(await screen.findByText(/permission/i)).toBeInTheDocument();
  });
});
