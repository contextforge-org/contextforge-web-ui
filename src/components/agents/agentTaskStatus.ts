/**
 * Agent task state -> what the row shows.
 *
 * The tone and glyph of an ordinary row come from the severity the response carries, through
 * the same record the Recent Activity feed uses. Only the two waiting states have their own
 * glyph: a paused task is neither running nor failed, so it must not borrow either look.
 */

import {
  CircleCheckIcon,
  KeyRoundIcon,
  MessageCircleQuestionIcon,
  OctagonIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import { ACTIVITY_STATUS_STYLE } from "@/components/dashboard/activityStatus";
import type { AgentTask, AgentTaskSeverity, AgentTaskState } from "@/types/agentTask";

const ERROR_STATES: readonly AgentTaskState[] = ["failed", "rejected"];

/** Waiting on the caller's answer: the Require input tab and the Dismiss and Reply actions. */
export function isInputRequiredTask(task: AgentTask): boolean {
  return task.status.state === "input-required";
}

/**
 * The Warnings tab: a task waiting on a sign-in, or one the response marks `warning`. #7796
 * marks input-required as a warning too; those stay under Require input only.
 */
export function isWarningTask(task: AgentTask): boolean {
  if (isInputRequiredTask(task)) return false;
  return task.status.state === "auth-required" || taskSeverity(task) === "warning";
}

/** The severity the response carries, or none. */
export function taskSeverity(task: AgentTask): AgentTaskSeverity | undefined {
  return task.metadata?.severity;
}

/**
 * Failed and rejected tasks count as errors. The response says so through its severity
 * (#7796); the states are checked too so the Errors tab and the icon work before it does.
 */
export function isErrorTask(task: AgentTask): boolean {
  return taskSeverity(task) === "error" || ERROR_STATES.includes(task.status.state);
}

export interface AgentTaskStyle {
  Icon: ComponentType<{ className?: string }>;
  className: string;
}

export function agentTaskStyle(task: AgentTask): AgentTaskStyle {
  switch (task.status.state) {
    case "input-required":
      return { Icon: MessageCircleQuestionIcon, className: "text-cyan-500" };
    case "auth-required":
      return { Icon: KeyRoundIcon, className: "text-cyan-500" };
    case "completed":
      return { Icon: CircleCheckIcon, className: "text-green-500" };
    default:
      if (isErrorTask(task)) return { Icon: OctagonIcon, className: "text-destructive" };
      return ACTIVITY_STATUS_STYLE[taskSeverity(task) ?? "info"] ?? ACTIVITY_STATUS_STYLE.info;
  }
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
