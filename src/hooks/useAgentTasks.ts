/**
 * useAgentTasks
 *
 * Reads an agent's tasks a page at a time and keeps what it has read. The gateway pages on
 * a cursor: `nextPageToken` goes back as `pageToken`, and an empty one means the last page.
 * Switching agent or page size, or closing the drawer (`agentId` null), starts over.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { agentsApi } from "@/api/agents";
import type { AgentTask } from "@/types/agentTask";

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

export function useAgentTasks(
  agentId: string | null,
  pageSize: number = AGENT_TASKS_DEFAULT_PAGE_SIZE,
): UseAgentTasksResult {
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [nextToken, setNextToken] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<Error | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    const seq = ++generation.current;
    setTasks([]);
    setNextToken("");
    setError(null);
    setLoadMoreError(null);
    setIsLoadingMore(false);
    if (!agentId) {
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    setIsLoading(true);
    agentsApi
      .listTasks(agentId, { pageSize, signal: controller.signal })
      .then((response) => {
        if (seq !== generation.current) return;
        setTasks(response.tasks ?? []);
        setNextToken(response.nextPageToken ?? "");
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
  }, [agentId, pageSize]);

  const loadMore = useCallback(async () => {
    if (!agentId || !nextToken || isLoadingMore) return;
    const seq = generation.current;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    try {
      const response = await agentsApi.listTasks(agentId, { pageSize, pageToken: nextToken });
      if (seq !== generation.current) return;
      setTasks((prev) => {
        const seen = new Set(prev.map((task) => task.id));
        return [...prev, ...(response.tasks ?? []).filter((task) => !seen.has(task.id))];
      });
      setNextToken(response.nextPageToken ?? "");
    } catch (err) {
      if (seq !== generation.current) return;
      setLoadMoreError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (seq === generation.current) setIsLoadingMore(false);
    }
  }, [agentId, pageSize, nextToken, isLoadingMore]);

  const replaceTask = useCallback((task: AgentTask) => {
    setTasks((prev) => prev.map((existing) => (existing.id === task.id ? task : existing)));
  }, []);

  return {
    tasks,
    isLoading,
    isLoadingMore,
    error,
    loadMoreError,
    hasMore: nextToken !== "",
    loadMore,
    replaceTask,
  };
}
