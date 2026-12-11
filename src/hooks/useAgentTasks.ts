/**
 * useAgentTasks
 *
 * Reads an agent's tasks a page at a time and keeps what it has read. The gateway pages on
 * a cursor: `nextPageToken` goes back as `pageToken`, and an empty one means the last page.
 *
 * `states` narrows the list on the gateway. The route takes one state per request, so a
 * filter that covers several states reads one stream per state, each with its own cursor,
 * and the streams are merged newest first. An empty `states` reads every task.
 *
 * Switching agent, page size or states, or closing the drawer (`agentId` null), starts over.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { agentsApi } from "@/api/agents";
import type { AgentTask, AgentTaskState } from "@/types/agentTask";

export const AGENT_TASKS_PAGE_SIZES = [10, 25, 50, 100] as const;
export const AGENT_TASKS_DEFAULT_PAGE_SIZE = AGENT_TASKS_PAGE_SIZES[0];

interface UseAgentTasksResult {
  tasks: AgentTask[];
  isLoading: boolean;
  isLoadingMore: boolean;
  /** The original error, so callers can inspect `ApiError.status` (e.g. 403). */
  error: Error | null;
  /** The last "Load more" failed; the pages already read are kept. */
  loadMoreError: Error | null;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  /** Replaces one task with the state the gateway returned for it. */
  replaceTask: (task: AgentTask) => void;
}

/** One request stream per state, or a single unfiltered one. */
type StreamKey = AgentTaskState | "";

function timeOf(task: AgentTask): number {
  const parsed = task.status.timestamp ? Date.parse(task.status.timestamp) : NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

function mergeNewestFirst(tasks: AgentTask[]): AgentTask[] {
  const seen = new Set<string>();
  const unique = tasks.filter((task) => !seen.has(task.id) && seen.add(task.id));
  // Array.sort is stable, so tasks without a time keep the order they arrived in.
  return unique.sort((a, b) => timeOf(b) - timeOf(a));
}

export function useAgentTasks(
  agentId: string | null,
  pageSize: number = AGENT_TASKS_DEFAULT_PAGE_SIZE,
  states: readonly AgentTaskState[] = [],
): UseAgentTasksResult {
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  // The cursor of every stream that has more to read; a finished stream is dropped.
  const [cursors, setCursors] = useState<Partial<Record<StreamKey, string>>>({});
  const [isLoading, setIsLoading] = useState(Boolean(agentId));
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<Error | null>(null);
  const generation = useRef(0);
  // A task the caller changed (answered, cancelled) outranks a list read that started before the
  // change, which would bring the old state back. `clock` orders reads and changes.
  const clock = useRef(0);
  const replaced = useRef(new Map<string, { task: AgentTask; at: number }>());
  // Aborts the read in flight, "Load more" included, when the list starts over or closes.
  const controllerRef = useRef<AbortController | null>(null);
  const statesKey = states.join(",");

  useEffect(() => {
    const seq = ++generation.current;
    const startedAt = ++clock.current;
    setTasks([]);
    setCursors({});
    setError(null);
    setLoadMoreError(null);
    setIsLoadingMore(false);
    if (!agentId) {
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    const streams: StreamKey[] = statesKey ? (statesKey.split(",") as StreamKey[]) : [""];
    setIsLoading(true);
    Promise.all(
      streams.map((stream) =>
        agentsApi.listTasks(agentId, {
          state: stream || undefined,
          pageSize,
          signal: controller.signal,
        }),
      ),
    )
      .then((responses) => {
        if (seq !== generation.current) return;
        const next: Partial<Record<StreamKey, string>> = {};
        responses.forEach((response, i) => {
          if (response.nextPageToken) next[streams[i]] = response.nextPageToken;
        });
        const all = responses.flatMap((response) => response.tasks ?? []);
        const read = streams.length > 1 ? mergeNewestFirst(all) : all;
        setTasks(keepChanges(read, replaced.current, startedAt));
        setCursors(next);
      })
      .catch((err: unknown) => {
        if (seq !== generation.current) return;
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (seq === generation.current) setIsLoading(false);
      });
    return () => controller.abort();
  }, [agentId, pageSize, statesKey]);

  const loadMore = useCallback(async () => {
    const pending = Object.entries(cursors) as Array<[StreamKey, string]>;
    if (!agentId || pending.length === 0 || isLoadingMore) return;
    const seq = generation.current;
    const startedAt = ++clock.current;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    try {
      const responses = await Promise.all(
        pending.map(([stream, pageToken]) =>
          agentsApi.listTasks(agentId, {
            state: stream || undefined,
            pageSize,
            pageToken,
            signal: controllerRef.current?.signal,
          }),
        ),
      );
      if (seq !== generation.current) return;
      const next: Partial<Record<StreamKey, string>> = {};
      responses.forEach((response, i) => {
        if (response.nextPageToken) next[pending[i][0]] = response.nextPageToken;
      });
      const added = responses.flatMap((response) => response.tasks ?? []);
      setTasks((prev) =>
        keepChanges(
          statesKey.includes(",") ? mergeNewestFirst([...prev, ...added]) : dedupe(prev, added),
          replaced.current,
          startedAt,
        ),
      );
      setCursors(next);
    } catch (err) {
      if (seq !== generation.current) return;
      if (err instanceof Error && err.name === "AbortError") return;
      setLoadMoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (seq === generation.current) setIsLoadingMore(false);
    }
  }, [agentId, pageSize, cursors, isLoadingMore, statesKey]);

  const replaceTask = useCallback((task: AgentTask) => {
    replaced.current.set(task.id, { task, at: ++clock.current });
    setTasks((prev) => prev.map((existing) => (existing.id === task.id ? task : existing)));
  }, []);

  return {
    tasks,
    isLoading,
    isLoadingMore,
    error,
    loadMoreError,
    hasMore: Object.keys(cursors).length > 0,
    loadMore,
    replaceTask,
  };
}

/** Puts back the tasks the caller changed after the read began, which it cannot have seen. */
function keepChanges(
  read: AgentTask[],
  changes: Map<string, { task: AgentTask; at: number }>,
  startedAt: number,
): AgentTask[] {
  return read.map((task) => {
    const change = changes.get(task.id);
    return change && change.at > startedAt ? change.task : task;
  });
}

function dedupe(prev: AgentTask[], added: AgentTask[]): AgentTask[] {
  const seen = new Set(prev.map((task) => task.id));
  return [...prev, ...added.filter((task) => !seen.has(task.id))];
}
