/**
 * AgentTasksTab — the agent drawer's Tasks tab: the agent's tasks with their state, filter
 * tabs, search, a way to cancel one that is not finished, a way to answer one that waits, and
 * paging on the gateway's cursor.
 *
 * A task that waits for the caller offers Reply, which opens a dialog to answer it.
 *
 * The row follows the Recent Activity row. Its label and detail line are composed here from
 * the state, the message and the time the response carries; the tone comes from the severity
 * in the response. A filter other than All asks the gateway for those states, so it finds tasks
 * on pages not loaded yet. The tabs carry no counts: the gateway cannot
 * say how many tasks match, and a count of the pages read so far would mislead (IBM/mcp-context-forge#7905).
 * The search covers the pages loaded so far; the empty text points to Load more.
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
import { cn } from "@/lib/utils";
import type { AgentTask } from "@/types/agentTask";
import { extractApiErrorDetail, isPermissionDenied } from "@/utils/errors";
import { formatLastSeen } from "@/utils/format";

import {
  agentTaskMessage,
  agentTaskStyle,
  agentTaskTime,
  FILTER_STATES,
  isErrorTask,
  isInputRequiredTask,
  isReplyableTask,
  isTerminalTask,
  isWarningTask,
} from "./agentTaskStatus";
import { AgentTaskReplyDialog } from "./AgentTaskReplyDialog";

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
  /** Whether the caller may answer a waiting task; omit Reply otherwise. */
  canReply: boolean;
}

// The active filter shows as a filled pill. Without the ring offset there is no white gap between
// the focus ring and the pill.
const FILTER_TRIGGER_CLASS =
  "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium focus-visible:ring-offset-0 data-[state=active]:bg-muted data-[state=active]:text-foreground";

export function AgentTasksTab({ agentId, canCancel, canReply }: AgentTasksTabProps) {
  const intl = useIntl();
  const [pageSize, setPageSize] = useState<number>(AGENT_TASKS_DEFAULT_PAGE_SIZE);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [search, setSearch] = useState("");
  const [toCancel, setToCancel] = useState<AgentTask | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [toReply, setToReply] = useState<AgentTask | null>(null);
  // What had focus when a dialog opened, and the list to fall back to when it is gone.
  const openerRef = useRef<HTMLElement | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  // Every task read so far: the All view, and what tells an agent with no tasks from one still loading.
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

  const announcedCount = useDebouncedValue(visible.length, 300);

  // A task that leaves the list loses its buttons, so focus goes back to the opener only while it is there.
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    const opener = openerRef.current;
    (opener?.isConnected ? opener : resultsRef.current)?.focus();
  };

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
    <div className="space-y-3" role="status">
      <span className="sr-only">{intl.formatMessage({ id: "agents.details.tasks.loading" })}</span>
      <Skeleton aria-hidden className="h-16 w-full" />
      <Skeleton aria-hidden className="h-16 w-full" />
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
        return (
          <li key={task.id} className="flex items-start gap-3 py-3">
            <Icon className={cn("mt-0.5 size-4 shrink-0", className)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-foreground">
                {label}
                <span className="sr-only">, {taskIdFor(task)}</span>
              </p>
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
              {((canCancel && !isTerminalTask(task)) || (canReply && isReplyableTask(task))) && (
                <div className="flex items-center gap-2">
                  {canCancel && !isTerminalTask(task) && (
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
                  {canReply && isReplyableTask(task) && (
                    <Button
                      type="button"
                      size="xs"
                      onClick={(event) => {
                        openerRef.current = event.currentTarget;
                        setToReply(task);
                      }}
                    >
                      {intl.formatMessage({ id: "agents.details.tasks.reply" })}
                      <span className="sr-only">
                        {" "}
                        {label}, {taskIdFor(task)}
                      </span>
                    </Button>
                  )}
                </div>
              )}
            </div>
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
        onCloseAutoFocus={restoreFocus}
      />

      <AgentTaskReplyDialog
        agentId={agentId}
        task={toReply}
        onClose={() => setToReply(null)}
        onTaskChange={replaceTask}
        onCloseAutoFocus={restoreFocus}
      />
    </Tabs>
  );
}
