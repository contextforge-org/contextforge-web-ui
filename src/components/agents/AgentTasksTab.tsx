/**
 * AgentTasksTab — the agent drawer's Tasks tab: the agent's tasks with their state, filter
 * tabs, search, a way to cancel one that is not finished, and paging on the gateway's cursor.
 *
 * The row follows the Recent Activity row. Its label and detail line are composed here from
 * the state, the message and the time the response carries; the tone comes from the severity
 * in the response. A filter other than All asks the gateway for those states, so it finds tasks
 * on pages not loaded yet. The counts on the other tabs, and the search, cover the pages loaded so far; a "+" and the
 * empty text point to Load more.
 */

import { useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { toast } from "sonner";

import { agentsApi } from "@/api/agents";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/servers/ConfirmDialog";
import { PermissionDenied } from "@/components/dashboard/PermissionDenied";
import { Button } from "@/components/ui/button";
import { ListSearch } from "@/components/ui/list-search";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AGENT_TASKS_DEFAULT_PAGE_SIZE,
  AGENT_TASKS_PAGE_SIZES,
  useAgentTasks,
} from "@/hooks/useAgentTasks";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useDelayedFlag } from "@/hooks/useDelayedFlag";
import { cn } from "@/lib/utils";
import type { AgentTask } from "@/types/agentTask";
import { extractApiErrorDetail, isPermissionDenied } from "@/utils/errors";
import { formatLastSeen } from "@/utils/format";

import {
  agentTaskDuration,
  agentTaskMessage,
  agentTaskStyle,
  agentTaskTime,
  FILTER_STATES,
  isAwaitingCaller,
  isErrorTask,
  isInputRequiredTask,
  isWarningTask,
} from "./agentTaskStatus";

const TASK_FILTERS = ["all", "waiting", "error", "warning"] as const;
type TaskFilter = (typeof TASK_FILTERS)[number];

const MATCHES: Record<TaskFilter, (task: AgentTask) => boolean> = {
  all: () => true,
  waiting: isInputRequiredTask,
  error: isErrorTask,
  warning: isWarningTask,
};

interface AgentTasksTabProps {
  agentId: string;
  /** Whether the caller may cancel; omit the action otherwise. */
  canCancel: boolean;
}

// The active filter shows as a filled pill. Without the ring offset there is no white gap between
// the focus ring and the pill.
const FILTER_TRIGGER_CLASS =
  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium focus-visible:ring-offset-0 data-[state=active]:bg-muted data-[state=active]:text-foreground";

const SKELETON_DELAY_MS = 200;
const SKELETON_ROWS = 3;

function TasksSkeleton() {
  return (
    <ul aria-hidden className="divide-y divide-border border-y border-border">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <li key={index} className="flex items-start gap-3 py-3">
          <Skeleton className="mt-0.5 size-4 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="mt-0.5 h-3 w-16 shrink-0" />
        </li>
      ))}
    </ul>
  );
}

export function AgentTasksTab({ agentId, canCancel }: AgentTasksTabProps) {
  const intl = useIntl();
  const [pageSize, setPageSize] = useState<number>(AGENT_TASKS_DEFAULT_PAGE_SIZE);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [search, setSearch] = useState("");
  const [toCancel, setToCancel] = useState<AgentTask | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  // What had focus when the dialog opened, and the list to fall back to when it is gone.
  const openerRef = useRef<HTMLElement | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  // Every task read so far: the All view, and the source of the counts on the other tabs.
  const everything = useAgentTasks(agentId, pageSize);
  // The selected filter's own read, which the gateway narrows by state.
  const narrowed = useAgentTasks(
    filter === "all" ? null : agentId,
    pageSize,
    FILTER_STATES[filter],
  );
  const shown = filter === "all" ? everything : narrowed;
  const { tasks, isLoading, isLoadingMore, loadMoreError, hasMore, loadMore } = shown;
  const { error } = everything;
  const replaceTask = (task: AgentTask) => {
    everything.replaceTask(task);
    narrowed.replaceTask(task);
  };

  const labelFor = (task: AgentTask) =>
    intl.formatMessage({ id: `agents.details.tasks.state.${task.status.state}` });
  const taskIdFor = (task: AgentTask) =>
    intl.formatMessage({ id: "agents.details.tasks.taskId" }, { id: task.id });

  const counts = useMemo(() => {
    const loaded = everything.tasks;
    return {
      all: loaded.length,
      waiting: loaded.filter((task) => isInputRequiredTask(task)).length,
      error: loaded.filter((task) => isErrorTask(task)).length,
      warning: loaded.filter((task) => isWarningTask(task)).length,
      // The active tab counts what the gateway returned for it.
      ...(filter === "all"
        ? {}
        : { [filter]: narrowed.tasks.filter((task) => MATCHES[filter](task)).length }),
    };
  }, [everything.tasks, narrowed.tasks, filter]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return tasks.filter((task) => {
      // The gateway narrows by state; a severity the response gives can still place a task elsewhere.
      if (!MATCHES[filter](task)) return false;
      if (!needle) return true;
      const label = intl.formatMessage({ id: `agents.details.tasks.state.${task.status.state}` });
      return [label, agentTaskMessage(task), task.id].some((field) =>
        field.toLowerCase().includes(needle),
      );
    });
  }, [tasks, filter, search, intl]);

  // A count covers the pages read so far; while more remain, it can still grow.
  const countIsPartial = (id: TaskFilter) =>
    (id === filter ? narrowed : everything).hasMore && id !== "all";

  const announcedCount = useDebouncedValue(visible.length, 300);
  const showSkeleton = useDelayedFlag(isLoading, SKELETON_DELAY_MS);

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

  if (isPermissionDenied(error)) return <PermissionDenied />;

  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {intl.formatMessage({ id: "agents.details.tasks.error" })}
      </p>
    );
  }

  // An agent with no task at all has nothing to filter or page. While a read is under way the
  // controls stay, so the one being used keeps its focus.
  if (!everything.isLoading && everything.tasks.length === 0) {
    return (
      <p className="rounded-lg bg-muted/40 px-6 py-8 text-sm text-muted-foreground ring-1 ring-foreground/10">
        {intl.formatMessage({ id: "agents.details.tasks.empty" })}
      </p>
    );
  }

  const results = isLoading ? (
    <div role="status">
      <span className="sr-only">{intl.formatMessage({ id: "agents.details.tasks.loading" })}</span>
      {showSkeleton && <TasksSkeleton />}
    </div>
  ) : narrowed.error && filter !== "all" ? (
    <p role="alert" className="py-6 text-sm text-destructive">
      {intl.formatMessage({ id: "agents.details.tasks.error" })}
    </p>
  ) : visible.length === 0 ? (
    <p className="border-t border-border py-6 text-sm text-muted-foreground">
      {intl.formatMessage({
        id: hasMore ? "agents.details.tasks.noMatchesMore" : "agents.details.tasks.noMatches",
      })}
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
        const duration = agentTaskDuration(task);
        const canDismiss = canCancel && isAwaitingCaller(task);
        const canReply = isInputRequiredTask(task);
        return (
          <li key={task.id} className="flex items-start gap-3 py-3">
            <Icon className={cn("mt-0.5 size-4 shrink-0", className)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-xs text-foreground">
                {label}
                <span className="sr-only">, {taskIdFor(task)}</span>
                {relative && (
                  <>
                    <span
                      aria-hidden
                      className="size-1 shrink-0 rounded-full bg-muted-foreground"
                    />
                    <time
                      dateTime={time}
                      title={time}
                      className="text-xxs font-medium text-muted-foreground"
                    >
                      {relative}
                    </time>
                  </>
                )}
              </p>
              <p className="text-xxs font-medium text-muted-foreground">
                {message || intl.formatMessage({ id: "agents.details.tasks.noMessage" })}
              </p>
            </div>
            {canDismiss || canReply ? (
              <div className="flex shrink-0 items-center gap-2">
                {canDismiss && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={(event) => {
                      openerRef.current = event.currentTarget;
                      setToCancel(task);
                    }}
                  >
                    {intl.formatMessage({ id: "agents.details.tasks.cancel.action" })}
                    <span className="sr-only">
                      {" "}
                      {label}, {taskIdFor(task)}
                    </span>
                  </Button>
                )}
                {/* Reserved for answering the task: the route is there (#6703), the tool path is not (#7785). */}
                {canReply && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled
                    className="shadow-none"
                    title={intl.formatMessage({ id: "agents.details.tasks.reply.unavailable" })}
                  >
                    {intl.formatMessage({ id: "agents.details.tasks.reply" })}
                  </Button>
                )}
              </div>
            ) : (
              duration && (
                <span className="shrink-0 text-xxs font-medium text-muted-foreground">
                  {duration}
                </span>
              )
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <Tabs
      value={filter}
      onValueChange={(value) => setFilter(value as TaskFilter)}
      className="gap-3"
    >
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {intl.formatMessage({ id: "agents.details.tasks.resultCount" }, { count: announcedCount })}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList className="flex-wrap gap-1">
          {TASK_FILTERS.map((id) => (
            <TabsTrigger key={id} value={id} className={FILTER_TRIGGER_CLASS}>
              {intl.formatMessage({ id: `agents.details.tasks.filter.${id}` })}
              {id !== "all" && (
                <span>
                  {counts[id]}
                  {countIsPartial(id) ? "+" : ""}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <ListSearch
          value={search}
          onChange={setSearch}
          ariaLabel={intl.formatMessage({ id: "agents.details.tasks.search" })}
          placeholder={intl.formatMessage({ id: "agents.details.tasks.search" })}
        />
      </div>

      {/* Each tab has a panel; only the selected one holds the results. */}
      <div ref={resultsRef} tabIndex={-1} className="outline-hidden">
        {TASK_FILTERS.map((id) => (
          <TabsContent key={id} value={id} forceMount hidden={id !== filter} className="space-y-3">
            {id === filter && results}
          </TabsContent>
        ))}
      </div>

      {loadMoreError && (
        <p role="alert" className="text-sm text-destructive">
          {intl.formatMessage({ id: "agents.details.tasks.loadMoreError" })}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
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
        // A dismissed task loses its button, so focus goes back to it only while it is there.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const opener = openerRef.current;
          (opener?.isConnected ? opener : resultsRef.current)?.focus();
        }}
      />
    </Tabs>
  );
}
