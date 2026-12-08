/**
 * A2A task types
 *
 * The task as `GET /v1/a2a/{agent_id}/tasks` returns it (A2A v1 wire format, summaries
 * only: no `history` or `artifacts`). `metadata.severity` and `status.timestamp` arrive with
 * the typed response in #7796; until then they may be absent, and a row without a severity
 * falls back to a neutral tone and, without a timestamp, shows no time.
 */

export const AGENT_TASK_STATES = [
  "submitted",
  "working",
  "input-required",
  "auth-required",
  "completed",
  "canceled",
  "failed",
  "rejected",
] as const;

export type AgentTaskState = (typeof AGENT_TASK_STATES)[number];

export type AgentTaskSeverity = "success" | "info" | "warning" | "error";

export interface AgentTaskMessage {
  role?: string;
  parts?: Array<{ text?: string }>;
}

export interface AgentTask {
  id: string;
  contextId?: string;
  status: {
    state: AgentTaskState;
    message?: AgentTaskMessage;
    /** ISO 8601 time of the last state change. */
    timestamp?: string;
  };
  metadata?: {
    severity?: AgentTaskSeverity;
    /** ISO 8601 create time. */
    createdAt?: string;
    /** ISO 8601 finish time; absent while the task is not terminal. */
    completedAt?: string;
  };
}

export interface AgentTaskListResponse {
  tasks: AgentTask[];
  /** Empty on the last page. */
  nextPageToken?: string;
}
