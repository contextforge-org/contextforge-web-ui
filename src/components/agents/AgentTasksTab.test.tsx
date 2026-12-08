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

/** Answers like the gateway: only the tasks in the `state` asked for, when one is. */
const serveTasks = (tasks: AgentTask[]) =>
  http.get(TASKS_URL, ({ request }) => {
    const state = new URL(request.url).searchParams.get("state");
    return HttpResponse.json({
      tasks: state ? tasks.filter((t) => t.status.state === state) : tasks,
      nextPageToken: "",
    });
  });

describe("AgentTasksTab", () => {
  it("lists tasks with their state and offers Dismiss only on tasks the agent waits on, and Reply only on tasks that need input", async () => {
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
            task("t7", "auth-required"),
          ],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);

    expect(await screen.findByText("Input required", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByText("Which repo?")).toBeInTheDocument();
    expect(screen.getByText("Task running", { selector: "p" })).toBeInTheDocument();
    // input-required and auth-required only: cancel never reaches the agent, so a running
    // task gets no Dismiss.
    expect(screen.getAllByRole("button", { name: /^Dismiss/ })).toHaveLength(2);
    expect(
      screen.queryByRole("button", { name: /^Dismiss.*Task running/ }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Reply" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Reply" })).toBeDisabled();
  });

  it("shows how long a finished task ran, and nothing for one still running", async () => {
    const times = (createdAt: string, completedAt?: string) => ({
      metadata: { createdAt, ...(completedAt ? { completedAt } : {}) },
    });
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({
          tasks: [
            task("t1", "completed", times("2026-01-15T12:00:00Z", "2026-01-15T12:00:38Z")),
            task("t2", "failed", times("2026-01-15T12:00:00Z", "2026-01-15T12:01:35Z")),
            task("t3", "working", times("2026-01-15T12:00:00Z")),
          ],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);

    expect(await screen.findByText("38s")).toBeInTheDocument();
    expect(screen.getByText("1m 35s")).toBeInTheDocument();
    const running = screen.getByText("Task running", { selector: "p" }).closest("li");
    expect(running?.textContent).not.toMatch(/\d+s/);
  });

  it("keeps input-required tasks under Require input and auth-required ones under Warnings", async () => {
    server.use(
      serveTasks([
        task("t1", "working"),
        task("t2", "input-required"),
        task("t3", "auth-required"),
      ]),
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

  it("reads an A2A 1.0 agent's TASK_STATE_ spelling as the state it means", async () => {
    server.use(
      serveTasks([
        { id: "t1", status: { state: "TASK_STATE_INPUT_REQUIRED" } },
        { id: "t2", status: { state: "TASK_STATE_COMPLETED" } },
      ] as unknown as AgentTask[]),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);

    expect(await screen.findByText("Input required", { selector: "p" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Require input/ })).toHaveTextContent("1");
    // The completed task is finished, so it has no Dismiss.
    expect(screen.getAllByRole("button", { name: /^Dismiss/ })).toHaveLength(1);
  });

  it("marks a count with + and says so when no loaded task matches while more pages remain", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({ tasks: [task("t1", "working")], nextPageToken: "next" }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    expect(screen.getByRole("tab", { name: /Errors/ })).toHaveTextContent("0+");

    await userEvent.type(screen.getByRole("searchbox"), "zzz");
    expect(await screen.findByText(/Load more to look further/)).toBeInTheDocument();
  });

  it("offers Dismiss without Reply on a sign-in-blocked task, and neither on a submitted one", async () => {
    server.use(serveTasks([task("t1", "submitted"), task("t2", "auth-required")]));
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    expect(await screen.findAllByRole("button", { name: /^Dismiss/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: /^Dismiss.*Task t2/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reply" })).not.toBeInTheDocument();
  });

  it("lets a severity the response gives decide between Errors and Warnings", async () => {
    server.use(
      serveTasks([
        task("t1", "rejected", { metadata: { severity: "warning" } }),
        task("t2", "failed"),
      ]),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task rejected", { selector: "p" });
    await userEvent.click(screen.getByRole("tab", { name: /Errors/ }));
    await screen.findByText("Task failed", { selector: "p" });
    expect(screen.queryByText("Task rejected", { selector: "p" })).not.toBeInTheDocument();
  });

  it("asks the gateway for a filter's states, so it finds tasks on pages not loaded yet", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.get(TASKS_URL, ({ request }) => {
        const state = new URL(request.url).searchParams.get("state");
        seen.push(state);
        // The task that needs input is only on a later page of the unfiltered list.
        return HttpResponse.json({
          tasks:
            state === "input-required" ? [task("t9", "input-required")] : [task("t1", "working")],
          nextPageToken: state ? "" : "more",
        });
      }),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    await userEvent.click(screen.getByRole("tab", { name: /Require input/ }));
    await screen.findByText("Input required", { selector: "p" });
    expect(seen).toContain("input-required");
    expect(screen.queryByText("Task running", { selector: "p" })).not.toBeInTheDocument();
  });

  it("reads failed and rejected tasks from the gateway for Errors and merges them", async () => {
    const seen: Array<string | null> = [];
    server.use(
      http.get(TASKS_URL, ({ request }) => {
        const state = new URL(request.url).searchParams.get("state");
        seen.push(state);
        return HttpResponse.json({
          tasks:
            state === "failed"
              ? [task("t1", "failed")]
              : state === "rejected"
                ? [task("t2", "rejected")]
                : [task("t3", "working")],
          nextPageToken: "",
        });
      }),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    await userEvent.click(screen.getByRole("tab", { name: /Errors/ }));
    await screen.findByText("Task failed", { selector: "p" });
    expect(screen.getByText("Task rejected", { selector: "p" })).toBeInTheDocument();
    expect(seen).toEqual(expect.arrayContaining(["failed", "rejected"]));
  });

  it("keeps the toolbar, and the filter's focus, while the list reloads", async () => {
    server.use(serveTasks([task("t1", "working"), task("t2", "input-required")]));
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    const search = screen.getByRole("searchbox");
    const waiting = screen.getByRole("tab", { name: /Require input/ });

    await userEvent.click(waiting);
    await screen.findByText("Input required", { selector: "p" });
    expect(screen.getByRole("searchbox")).toBe(search);
    expect(waiting).toHaveFocus();
  });

  it("gives every task's Dismiss button its own name, and puts each tab's results in a panel", async () => {
    server.use(serveTasks([task("a1", "input-required"), task("b2", "input-required")]));
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    expect(await screen.findByRole("button", { name: /^Dismiss.*Task a1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Dismiss.*Task b2/ })).toBeInTheDocument();
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName(/All tasks/);
  });

  it("returns focus to the list when the dismissed task's button is gone", async () => {
    server.use(
      serveTasks([task("t1", "input-required"), task("t2", "working")]),
      http.post(`${TASKS_URL}/t1/cancel`, () => HttpResponse.json(task("t1", "canceled"))),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await userEvent.click(await screen.findByRole("button", { name: /^Dismiss.*Task t1/ }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Dismiss task" }));
    await screen.findByText("Task canceled", { selector: "p" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.body).not.toHaveFocus();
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

  it("reads a fixed page size, with no control to change it", async () => {
    const sizes: Array<string | null> = [];
    server.use(
      http.get(TASKS_URL, ({ request }) => {
        sizes.push(new URL(request.url).searchParams.get("pageSize"));
        return HttpResponse.json({ tasks: [task("t1", "working")], nextPageToken: "" });
      }),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    await screen.findByText("Task running", { selector: "p" });
    expect(sizes).toEqual(["25"]);
    expect(screen.queryByLabelText("Per page:")).not.toBeInTheDocument();
  });

  it("counts the rows the filter leaves, not every row read", async () => {
    server.use(
      http.get(TASKS_URL, () =>
        HttpResponse.json({
          tasks: [task("t1", "working"), task("t2", "failed"), task("t3", "completed")],
          nextPageToken: "",
        }),
      ),
    );
    renderWithProviders(<AgentTasksTab agentId="agent-1" canCancel />);
    expect(await screen.findByText("Showing 3 tasks")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Errors/ }));
    expect(screen.getByText("Showing 1 task")).toBeInTheDocument();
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
    expect(within(dialog).getByText(/The agent receives no notice/)).toBeInTheDocument();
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
