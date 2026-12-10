import { describe, expect, it } from "vitest";

import type { AgentTask, AgentTaskState } from "@/types/agentTask";

import {
  isAuthRequiredTask,
  isInputRequiredTask,
  isReplyableTask,
  taskAfterReply,
} from "./agentTaskStatus";

const task = (state: AgentTaskState, extra: Partial<AgentTask> = {}): AgentTask => ({
  id: "t1",
  status: { state },
  ...extra,
});

describe("reply helpers", () => {
  it("offers Reply only for the two waiting states", () => {
    expect(isReplyableTask(task("input-required"))).toBe(true);
    expect(isReplyableTask(task("auth-required"))).toBe(true);
    for (const state of [
      "submitted",
      "working",
      "completed",
      "canceled",
      "failed",
      "rejected",
    ] as const) {
      expect(isReplyableTask(task(state))).toBe(false);
    }
  });

  it("tells the two waiting states apart", () => {
    expect(isAuthRequiredTask(task("auth-required"))).toBe(true);
    expect(isAuthRequiredTask(task("input-required"))).toBe(false);
    expect(isInputRequiredTask(task("input-required"))).toBe(true);
  });
});

describe("taskAfterReply", () => {
  const waiting = task("input-required", {
    metadata: { severity: "warning" },
    status: { state: "input-required", message: { parts: [{ text: "Which city?" }] } },
  });

  it("takes the state the reply names and drops the old severity", () => {
    const reply = { task: { id: "t1", status: { state: "TASK_STATE_COMPLETED" } } };

    const next = taskAfterReply(waiting, reply);

    expect(next.status.state).toBe("completed");
    expect(next.metadata).toBeUndefined();
    expect(next.id).toBe("t1");
  });

  it("takes the agent's new message from the reply", () => {
    const reply = {
      kind: "task",
      id: "t1",
      status: {
        state: "input-required",
        message: { role: "agent", parts: [{ kind: "text", text: "Which country?" }] },
      },
    };

    const next = taskAfterReply(waiting, reply);

    expect(next.status.state).toBe("input-required");
    expect(next.status.message?.parts?.[0]?.text).toBe("Which country?");
  });

  it("spells a cancelled reply the way the screens do", () => {
    const reply = { kind: "task", id: "t1", status: { state: "cancelled" } };

    expect(taskAfterReply(waiting, reply).status.state).toBe("canceled");
  });

  it.each([
    ["an empty reply", ""],
    ["a reply with no task", { message: { parts: [{ text: "ok" }] } }],
    ["a reply with an unknown state", { kind: "task", id: "t1", status: { state: "weird" } }],
  ])("leaves the task as it was for %s", (_name, reply) => {
    expect(taskAfterReply(waiting, reply)).toBe(waiting);
  });
});
