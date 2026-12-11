/**
 * Agent task state -> what the row shows.
 *
 * The tone and glyph of a row come from the severity the response carries, through the same
 * record the Recent Activity feed uses. Only the two waiting states have their own glyph.
 */

import { KeyRoundIcon, MessageCircleQuestionIcon, OctagonIcon } from "lucide-react";
import type { ComponentType } from "react";

import { ACTIVITY_STATUS_STYLE } from "@/components/dashboard/activityStatus";
import { AGENT_TASK_STATES } from "@/types/agentTask";
import type { AgentTask, AgentTaskSeverity, AgentTaskState } from "@/types/agentTask";

import { interpretTestResult } from "./agentTestOutcome";

const ERROR_STATES: readonly AgentTaskState[] = ["failed", "rejected"];

const TERMINAL_STATES: readonly AgentTaskState[] = ["completed", "failed", "canceled", "rejected"];

/** A task in a terminal state is finished: it offers no Dismiss. */
export function isTerminalTask(task: AgentTask): boolean {
  return TERMINAL_STATES.includes(task.status.state);
}

/** Waiting on the caller's answer: the Require input tab. */
export function isInputRequiredTask(task: AgentTask): boolean {
  return task.status.state === "input-required";
}

/** Waiting on a credential or authorization: the answer field is masked. */
export function isAuthRequiredTask(task: AgentTask): boolean {
  return task.status.state === "auth-required";
}

/** Waiting on the caller, in either way: the only tasks that offer Reply. */
export function isReplyableTask(task: AgentTask): boolean {
  return isInputRequiredTask(task) || isAuthRequiredTask(task);
}

/** The severity the response carries, or none. */
export function taskSeverity(task: AgentTask): AgentTaskSeverity | undefined {
  return task.metadata?.severity;
}

/**
 * The severity a task is shown with. The response's own wins (#7796); a response that has
 * none yet is read from the state, so the Errors tab and the icons work before it does.
 */
function effectiveSeverity(task: AgentTask): AgentTaskSeverity {
  const given = taskSeverity(task);
  if (given) return given;
  const { state } = task.status;
  if (state === "completed") return "success";
  if (ERROR_STATES.includes(state)) return "error";
  if (state === "auth-required") return "warning";
  return "info";
}

export function isErrorTask(task: AgentTask): boolean {
  return effectiveSeverity(task) === "error";
}

/**
 * The Warnings tab. #7796 marks input-required as a warning too; those stay under Require
 * input only.
 */
export function isWarningTask(task: AgentTask): boolean {
  return !isInputRequiredTask(task) && effectiveSeverity(task) === "warning";
}

/**
 * The states each filter reads from the gateway. The Warnings tab reads the one state that is
 * always a warning; a task a response marks `warning` in another state shows there once it
 * is loaded in the All view.
 */
export const FILTER_STATES = {
  all: [],
  waiting: ["input-required"],
  error: ["failed", "rejected"],
  warning: ["auth-required"],
} as const satisfies Record<string, readonly AgentTaskState[]>;

export interface AgentTaskStyle {
  Icon: ComponentType<{ className?: string }>;
  className: string;
}

// The same record the Recent Activity feed uses, except that an error is a plain octagon.
const SEVERITY_STYLE: Record<AgentTaskSeverity, AgentTaskStyle> = {
  ...ACTIVITY_STATUS_STYLE,
  error: { Icon: OctagonIcon, className: "text-destructive" },
};

export function agentTaskStyle(task: AgentTask): AgentTaskStyle {
  // A paused task is neither running nor failed, so it keeps a look of its own.
  if (task.status.state === "input-required") {
    return { Icon: MessageCircleQuestionIcon, className: "text-cyan-500" };
  }
  if (task.status.state === "auth-required") {
    return { Icon: KeyRoundIcon, className: "text-cyan-500" };
  }
  return SEVERITY_STYLE[effectiveSeverity(task)];
}

/** The agent's own words for the task, when the response carries any. */
export function agentTaskMessage(task: AgentTask): string {
  return (
    task.status.message?.parts
      ?.map((part) => part.text?.trim())
      .filter(Boolean)
      .join(" ") ?? ""
  );
}

/** When the task last changed state, when the response says. */
export function agentTaskTime(task: AgentTask): string | undefined {
  return task.status.timestamp;
}

const SEVERITIES: readonly AgentTaskSeverity[] = ["success", "info", "warning", "error"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The severity the reply's own task document carries, wherever the protocol version puts it. */
function replySeverity(reply: unknown): AgentTaskSeverity | undefined {
  const documents = [reply, isRecord(reply) ? reply.result : undefined];
  for (const document of [...documents, ...documents.map((d) => (isRecord(d) ? d.task : null))]) {
    if (!isRecord(document) || !isRecord(document.metadata)) continue;
    const severity = document.metadata.severity;
    if (SEVERITIES.includes(severity as AgentTaskSeverity)) return severity as AgentTaskSeverity;
  }
  return undefined;
}

/**
 * The task as the agent's reply to a follow-up message leaves it. The reply is the agent's own
 * document, so a reply that names no task state leaves the task as it was, and so does one for
 * another task: the continuation leaves the task being answered unchanged then.
 *
 * The row takes the state, the message and the severity the reply gives, and no time: the
 * response carries none for the change. On an auth-required task the message is left empty,
 * because an agent can repeat the credential it was given.
 */
export function taskAfterReply(task: AgentTask, reply: unknown): AgentTask {
  const outcome = interpretTestResult(reply);
  if (outcome.kind === "empty" || !outcome.task?.state) return task;
  if (outcome.task.id && outcome.task.id !== task.id) return task;
  const state = outcome.task.state === "cancelled" ? "canceled" : outcome.task.state;
  if (!AGENT_TASK_STATES.includes(state as AgentTaskState)) return task;
  const reported = outcome.kind === "failure" ? outcome.message : outcome.text;
  const text = isAuthRequiredTask(task) ? null : reported;
  const severity = replySeverity(reply);
  return {
    ...task,
    status: {
      state: state as AgentTaskState,
      message: text ? { role: "agent", parts: [{ text }] } : undefined,
    },
    // The severity of the earlier state no longer applies; the reply's own does.
    metadata: severity ? { severity } : undefined,
  };
}
