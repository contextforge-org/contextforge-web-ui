import { describe, it, expect } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";

import { server } from "@/test/mocks/server";
import type { AgentTask } from "@/types/agentTask";

import { useAgentTasks } from "./useAgentTasks";

const task = (id: string, state: AgentTask["status"]["state"]): AgentTask => ({
  id,
  status: { state },
});

describe("useAgentTasks", () => {
  it("keeps a task changed while the list was loading, not the state the older read brings", async () => {
    server.use(
      http.get("/api/v1/a2a/agent-1/tasks", async () => {
        await delay(50);
        return HttpResponse.json({ tasks: [task("t1", "input-required")], nextPageToken: "" });
      }),
    );
    const { result } = renderHook(() => useAgentTasks("agent-1"));

    // The reply lands before the read does: there is no row to replace yet.
    act(() => result.current.replaceTask(task("t1", "completed")));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.tasks.map((t) => t.status.state)).toEqual(["completed"]);
  });

  it("takes a fresh read as it comes once the change is older than the read", async () => {
    let state: AgentTask["status"]["state"] = "input-required";
    server.use(
      http.get("/api/v1/a2a/agent-1/tasks", () =>
        HttpResponse.json({ tasks: [task("t1", state)], nextPageToken: "" }),
      ),
    );
    const { result, rerender } = renderHook(({ size }) => useAgentTasks("agent-1", size), {
      initialProps: { size: 10 },
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => result.current.replaceTask(task("t1", "completed")));

    state = "working";
    rerender({ size: 25 });
    await waitFor(() => expect(result.current.tasks[0]?.status.state).toBe("working"));
  });
});
