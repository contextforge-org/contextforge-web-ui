/**
 * AgentTasksTab — the agent drawer's Tasks tab: the agent's tasks with their state, filter
 * tabs, search, a way to cancel one that is not finished, and paging on the gateway's cursor.
 *
 * The row follows the Recent Activity row. Its label and detail line are composed here from
 * the state, the message and the time the response carries; the tone comes from the severity
 * in the response. Counts cover the pages loaded so far.
 */

import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { toast } from "sonner";

import { agentsApi } from "@/api/agents";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/servers/ConfirmDialog";
import { PermissionDenied } from "@/components/dashboard/PermissionDenied";
import { Button } from "@/components/ui/button";
import { ListSearch } from "@/components/ui/list-search";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AGENT_TASKS_DEFAULT_PAGE_SIZE,
  AGENT_TASKS_PAGE_SIZES,
  useAgentTasks,
} from "@/hooks/useAgentTasks";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/lib/utils";
import type { AgentTask } from "@/types/agentTask";
import { extractApiErrorDetail, isPermissionDenied } from "@/utils/errors";
import { formatLastSeen } from "@/utils/format";

import {
  agentTaskMessage,
  agentTaskStyle,
  agentTaskTime,
  isErrorTask,
  isInputRequiredTask,
  isWarningTask,
} from "./agentTaskStatus";

const TASK_FILTERS = ["all", "waiting", "error", "warning"] as const;
type TaskFilter = (typeof TASK_FILTERS)[number];

function matchesFilter(task: AgentTask, filter: TaskFilter): boolean {
  if (filter === "waiting") return isInputRequiredTask(task);
  if (filter === "error") return isErrorTask(task);
  if (filter === "warning") return isWarningTask(task);
  return true;
}

interface AgentTasksTabProps {
  agentId: string;
  /** Whether the caller may cancel; omit the action otherwise. */
  canCancel: boolean;
}

// The active filter shows as a filled pill. Without the ring offset there is no white gap between
// the focus ring and the pill.
const FILTER_TRIGGER_CLASS =
  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium focus-visible:ring-offset-0 data-[state=active]:bg-muted data-[state=active]:text-foreground";

export function AgentTasksTab({ agentId, canCancel }: AgentTasksTabProps) {
  const intl = useIntl();
  const [pageSize, setPageSize] = useState<number>(AGENT_TASKS_DEFAULT_PAGE_SIZE);
  const { tasks, isLoading, isLoadingMore, error, loadMoreError, hasMore, loadMore, replaceTask } =
    useAgentTasks(agentId, pageSize);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [search, setSearch] = useState("");
  const [toCancel, setToCancel] = useState<AgentTask | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const labelFor = (task: AgentTask) =>
    intl.formatMessage({ id: `agents.details.tasks.state.${task.status.state}` });

  const counts = useMemo(
    () => ({
      all: tasks.length,
      waiting: tasks.filter((task) => isInputRequiredTask(task)).length,
      error: tasks.filter((task) => isErrorTask(task)).length,
      warning: tasks.filter((task) => isWarningTask(task)).length,
    }),
    [tasks],
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (!matchesFilter(task, filter)) return false;
      if (!needle) return true;
      const label = intl.formatMessage({ id: `agents.details.tasks.state.${task.status.state}` });
      return [label, agentTaskMessage(task), task.id].some((field) =>
        field.toLowerCase().includes(needle),
      );
    });
  }, [tasks, filter, search, intl]);

  const announcedCount = useDebouncedValue(visible.length, 300);

  const confirmCancel = async () => {
    if (!toCancel) return;
    setIsCancelling(true);
    try {
      const result = await agentsApi.cancelTask(agentId, toCancel.id);
      replaceTask(result);
      // A task that finished first comes back unchanged with 200; it was not canceled.
      if (result.status.state === "canceled") {
        toast.success(intl.formatMessage({ id: "agents.details.tasks.cancel.success" }));
      } else {
        toast.info(
          intl.formatMessage(
            { id: "agents.details.tasks.cancel.unchanged" },
            {
              state: intl.formatMessage({
                id: `agents.details.tasks.state.${result.status.state}`,
              }),
            },
          ),
        );
      }
      setToCancel(null);
    } catch (err) {
      const detail = err instanceof ApiError ? extractApiErrorDetail(err.body) : null;
      toast.error(detail || intl.formatMessage({ id: "agents.details.tasks.cancel.error" }));
    } finally {
      setIsCancelling(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-3" role="status">
        <span className="sr-only">
          {intl.formatMessage({ id: "agents.details.tasks.loading" })}
        </span>
        <Skeleton aria-hidden className="h-8 w-full" />
        <Skeleton aria-hidden className="h-16 w-full" />
        <Skeleton aria-hidden className="h-16 w-full" />
      </div>
    );
  }

  if (isPermissionDenied(error)) return <PermissionDenied />;

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {intl.formatMessage({ id: "agents.details.tasks.error" })}
      </p>
    );
  }

  if (tasks.length === 0) {
    return (
      <p className="rounded-lg bg-muted/40 px-6 py-8 text-sm text-muted-foreground ring-1 ring-foreground/10">
        {intl.formatMessage({ id: "agents.details.tasks.empty" })}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {intl.formatMessage({ id: "agents.details.tasks.resultCount" }, { count: announcedCount })}
      </p>
      <div className="flex items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={(value) => setFilter(value as TaskFilter)}>
          <TabsList className="gap-1">
            {TASK_FILTERS.map((id) => (
              <TabsTrigger key={id} value={id} className={FILTER_TRIGGER_CLASS}>
                {intl.formatMessage({ id: `agents.details.tasks.filter.${id}` })}
                {id !== "all" && <span>{counts[id]}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <ListSearch
          value={search}
          onChange={setSearch}
          ariaLabel={intl.formatMessage({ id: "agents.details.tasks.search" })}
          placeholder={intl.formatMessage({ id: "agents.details.tasks.search" })}
        />
      </div>

      {visible.length === 0 ? (
        <p className="border-t border-border py-6 text-sm text-muted-foreground">
          {intl.formatMessage({ id: "agents.details.tasks.noMatches" })}
        </p>
      ) : (
        <ul
          className="divide-y divide-border border-y border-border"
          aria-label={intl.formatMessage({ id: "agents.details.tab.tasks" })}
        >
          {visible.map((task) => {
            const { Icon, className } = agentTaskStyle(task);
            const message = agentTaskMessage(task);
            const time = agentTaskTime(task);
            const relative = formatLastSeen(time, { locale: intl.locale });
            const label = labelFor(task);
            return (
              <li key={task.id} className="flex items-start gap-3 py-3">
                <Icon className={cn("mt-0.5 size-4 shrink-0", className)} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-foreground">{label}</p>
                  <p className="text-xxs font-medium text-muted-foreground">
                    {message || intl.formatMessage({ id: "agents.details.tasks.noMessage" })}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  {relative && (
                    <time
                      dateTime={time}
                      title={time}
                      className="text-xxs font-medium text-muted-foreground"
                    >
                      {relative}
                    </time>
                  )}
                  {isInputRequiredTask(task) && (
                    <div className="flex items-center gap-2">
                      {canCancel && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => setToCancel(task)}
                        >
                          {intl.formatMessage({ id: "agents.details.tasks.cancel.action" })}
                          <span className="sr-only"> {label}</span>
                        </Button>
                      )}
                      {/* Reserved for answering the task: the route is there (#6703), the tool path is not (#7785). */}
                      <Button
                        type="button"
                        size="xs"
                        disabled
                        title={intl.formatMessage({
                          id: "agents.details.tasks.reply.unavailable",
                        })}
                      >
                        {intl.formatMessage({ id: "agents.details.tasks.reply" })}
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {loadMoreError && (
        <p role="alert" className="text-sm text-destructive">
          {intl.formatMessage({ id: "agents.details.tasks.loadMoreError" })}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <span className="text-sm text-muted-foreground">
            {intl.formatMessage({ id: "agents.details.tasks.showing" }, { count: tasks.length })}
          </span>
          <div className="flex items-center gap-2">
            <label htmlFor="agent-tasks-page-size" className="text-sm text-muted-foreground">
              {intl.formatMessage({ id: "agents.details.tasks.perPage" })}
            </label>
            <select
              id="agent-tasks-page-size"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="rounded-md border border-border bg-background px-2 py-1 text-sm"
            >
              {AGENT_TASKS_PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
        </div>
        {hasMore && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isLoadingMore}
            onClick={loadMore}
            aria-label={intl.formatMessage({ id: "agents.details.tasks.loadMoreLabel" })}
          >
            {intl.formatMessage({
              id: isLoadingMore
                ? "agents.details.tasks.loadingMore"
                : "agents.details.tasks.loadMore",
            })}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={toCancel !== null}
        onOpenChange={(next) => {
          if (!next) setToCancel(null);
        }}
        title={intl.formatMessage({ id: "agents.details.tasks.cancel.title" })}
        description={intl.formatMessage({ id: "agents.details.tasks.cancel.description" })}
        confirmLabel={intl.formatMessage({ id: "agents.details.tasks.cancel.confirm" })}
        cancelLabel={intl.formatMessage({ id: "agents.details.tasks.cancel.keep" })}
        variant="destructive"
        isLoading={isCancelling}
        closeOnConfirm={false}
        onConfirm={confirmCancel}
      />
    </div>
  );
}
