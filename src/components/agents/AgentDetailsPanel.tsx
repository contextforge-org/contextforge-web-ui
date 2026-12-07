import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import { useIntl } from "react-intl";
import { Activity, EllipsisVertical, PanelRightClose, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/auth/useAuth";
import { agentsApi } from "@/api/agents";
import { ApiError } from "@/api/client";
import { useDelayedFlag } from "@/hooks/useDelayedFlag";
import { useElementWidth } from "@/hooks/useElementWidth";
import { useQuery } from "@/hooks/useQuery";
import { cn } from "@/lib/utils";
import { DRAWER_MOTION } from "@/lib/motion";
import { extractApiErrorDetail } from "@/utils/errors";
import { formatDateTime, formatLastSeen } from "@/utils/format";
import { getTagLabels } from "@/utils/tags";
import type { Agent } from "@/types/agent";
import type { RegisteredAgentCard, StoredAgentCard } from "@/types/agentCard";
import type {
  A2AAgentPluginBindingListResponse,
  A2AAgentPluginBindingResponse,
} from "@/generated/types";
import { AgentIcon } from "@/components/icons/AgentIcon";
import {
  VisibilityInfoPopover,
  getVisibilityIcon,
} from "@/components/common/VisibilityInfoPopover";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyValue } from "@/components/ui/copy-value";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InlineTagAdd } from "@/components/ui/inline-tag-add";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/servers/ConfirmDialog";
import { AddSkillDialog } from "./AddSkillDialog";
import { AgentTasksTab } from "./AgentTasksTab";
import {
  getAgentSkillNames,
  type AgentSkill,
  type AgentSkillEntry,
  type AgentSkillSource,
  toFullSkill,
} from "./agentSkills";
import { sourceUrlLength, summarizeBindings, summarizePublisher } from "./agentCardSummary";
import { AgentTryItTab } from "./AgentTryItTab";

// Only what the panel renders. `Agent` also carries credential fields
// (authToken, authPassword, ...) that must never reach the UI, so the panel
// accepts this narrower `Pick`: a stray `{agent.authToken}` is a type error.
// `authType` is the kind of credential, never its value.
export type AgentDetailsFields = Pick<
  Agent,
  | "id"
  | "name"
  | "description"
  | "endpointUrl"
  | "agentType"
  | "protocolVersion"
  | "capabilities"
  | "enabled"
  | "reachable"
  | "tags"
  | "authType"
  | "visibility"
  | "team"
  | "teamId"
  | "ownerEmail"
  | "createdAt"
  | "updatedAt"
  | "lastInteraction"
> &
  Pick<AgentSkillSource, "skills">;

const AUTH_TYPES = ["bearer", "basic", "authheaders", "query_param", "oauth"] as const;
type AuthType = (typeof AUTH_TYPES)[number];

/** Capabilities an agent card can declare, in the order they are listed. */
const CAPABILITY_KEYS = ["streaming", "pushNotifications", "stateTransitionHistory"] as const;

// TODO(IBM/mcp-context-forge#7383): the design shows "JSON-RPC", which is a protocol
// binding the gateway does not store yet. Until it does, show the stored agent type
// ("generic" by default) and read the binding here once it is available.
const PLUGIN_MANAGE_PERMISSION = "tools.manage_plugins";
const PLUGIN_READ_PERMISSION = "tools.read";
const INVOKE_PERMISSION = "a2a.invoke";
const READ_PERMISSION = "a2a.read";
const SKELETON_DELAY_MS = 200;
const FADE_IN_CLASS = "animate-in fade-in duration-200 motion-reduce:animate-none";

// The shared focus ring keeps showing where keyboard focus is. Without its offset there is no
// white gap between the ring and the pill.
const SEGMENTED_TRIGGER_CLASS =
  "flex-1 rounded-sm px-3 py-1.5 font-medium focus-visible:ring-offset-0 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm";

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

/** A heading (when given) with label/value rows under it, in the centre column. */
function Section({
  title,
  headingRef,
  children,
}: {
  title?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      {title && (
        <h3
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
          className="text-sm font-semibold text-secondary-foreground"
        >
          {title}
        </h3>
      )}
      {/* One label width for every section, so values line up between them. Wide enough for "Push notifications" and its translations. */}
      <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span>{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </>
  );
}

function joinModes(modes?: unknown): string {
  return Array.isArray(modes)
    ? modes.filter((mode): mode is string => typeof mode === "string" && Boolean(mode)).join(", ")
    : "";
}

/** Whether a declared capability is on: a flag, or a non-empty list such as `extensions`. */
function isEnabled(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : value === true;
}

interface AgentDetailsPanelProps {
  /** The agent to show; the panel reads it again for its current state. */
  agent: AgentDetailsFields | null;
  open: boolean;
  onClose: () => void;
  /** Omit to hide the action; the caller decides from the user's permissions. */
  onToggle?: (id: string, currentEnabled: boolean) => void;
  onEdit?: (id: string) => void;
  onDelete?: (id: string) => void;
  /**
   * Saves the agent's full tag list after an inline add; receives the agent ID
   * and the new complete list of labels, and rejects if saving fails. Omit to
   * show the tags without the "add" option.
   */
  onAddTag?: (id: string, tags: string[]) => Promise<void>;
  /**
   * Saves the agent's full skill list after one is added; receives the agent ID
   * and the complete new list, and rejects if saving fails. Omit to hide the
   * "Add skill" action. Only offered for agents added by hand: the others
   * publish their own skills in the card they were registered from.
   */
  onAddSkill?: (id: string, skills: AgentSkill[]) => Promise<void>;
}

/**
 * The panel that opens from an agent in the Agents list: its configuration, the
 * kind of authentication it uses (never a credential), the plugins bound to it,
 * and its lifecycle actions. Follows `ResourceDetailsPanel`.
 */
export function AgentDetailsPanel({
  agent,
  open,
  onClose,
  onToggle,
  onEdit,
  onDelete,
  onAddTag,
  onAddSkill,
}: AgentDetailsPanelProps) {
  const intl = useIntl();
  const { hasPermission, permissionsLoading, features, featuresLoading, refreshFeatures } =
    useAuth();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const agentId = agent?.id ?? null;
  const headingId = `agent-details-heading-${agentId ?? "none"}`;

  // The list entry is what the page already holds; the read below only refreshes it.
  const {
    data: fetched,
    error: loadError,
    isLoading,
  } = useQuery<Agent>(open && agentId ? `/v1/a2a/${agentId}` : null);
  // The list entry is what a toggle updates, so its state and tags win over the read made on open.
  const current: AgentDetailsFields | null =
    agent && fetched
      ? {
          ...fetched,
          enabled: agent?.enabled ?? fetched.enabled,
          tags: agent?.tags ?? fetched.tags,
          // Likewise skills, which an add updates in the list.
          skills: agent.skills ?? fetched.skills,
        }
      : agent;

  // The card the agent published, stored when it was registered, is read first. Agents
  // without one (added by hand, or before cards were stored) fall back to the card
  // ContextForge builds, which is asked for only once the stored card is known to be absent.
  const { data: storedResponse, error: storedCardError } = useQuery<StoredAgentCard>(
    open && agentId ? `/v1/a2a/${agentId}/stored-card` : null,
  );
  // A reply without a card in it is no better than none.
  const storedCard =
    storedResponse && typeof storedResponse.card === "object" && storedResponse.card !== null
      ? storedResponse
      : undefined;
  const storedCardSettled = storedResponse !== undefined || storedCardError !== null;
  const { data: builtCard } = useQuery<RegisteredAgentCard>(
    open && agentId && storedCardSettled && !storedCard ? `/v1/a2a/${agentId}/card` : null,
  );
  // The Source row's column, measured so the URL is cut to what fits.
  const [sourceColumnRef, sourceColumnWidth] = useElementWidth<HTMLDivElement>();

  // Either way the card has the agent's modes and skills. Without one the panel still shows the rest.
  const card: RegisteredAgentCard | undefined = storedCard
    ? {
        name: storedCard.card.name,
        skills: storedCard.card.skills,
        capabilities: storedCard.card.capabilities,
        defaultInputModes: storedCard.card.defaultInputModes,
        defaultOutputModes: storedCard.card.defaultOutputModes,
      }
    : builtCard;

  const canReadPlugins = !permissionsLoading && hasPermission(PLUGIN_READ_PERMISSION);
  const canManagePlugins = !permissionsLoading && hasPermission(PLUGIN_MANAGE_PERMISSION);

  // The Try it tab calls the agent, so it needs a2a.invoke, and A2A switched on. The route
  // stays mounted when A2A is off, so only the deployment's feature flags say.
  const canInvoke = !permissionsLoading && hasPermission(INVOKE_PERMISSION);
  // Listing tasks needs a2a.read; cancelling one needs a2a.invoke, like the call that made it.
  const canReadTasks = !permissionsLoading && hasPermission(READ_PERMISSION);
  const needsFeatures = canInvoke || canReadTasks;
  // A read that failed or hit its deadline leaves the flags unknown for the rest of the
  // session, which would keep the tabs hidden until a reload, so ask again on each open. The
  // context ignores the call once the flags are known or while a read is in flight. Before
  // paint, so the retry's pending state lands in the opening frame instead of showing
  // Definition for one frame and then taking it away again.
  useLayoutEffect(() => {
    if (open && needsFeatures) refreshFeatures?.();
  }, [open, needsFeatures, refreshFeatures]);
  const showTryIt = canInvoke && features?.a2a === true;
  const showTasks = canReadTasks && features?.a2a === true;
  const showTabs = showTryIt || showTasks;
  // Until both checks settle the tabs are not known, so the panel holds back rather than
  // showing Definition and then swapping to Try it under the reader's focus.
  const tabsPending = permissionsLoading || (needsFeatures && featuresLoading === true);
  const showSkeleton = useDelayedFlag(tabsPending, SKELETON_DELAY_MS);
  const [activeTab, setActiveTab] = useState("tryIt");
  // Another agent, or a closed panel, starts back on Try it.
  useEffect(() => {
    setActiveTab("tryIt");
  }, [agentId, open]);
  const tab =
    (activeTab === "tryIt" && showTryIt) ||
    (activeTab === "tasks" && showTasks) ||
    activeTab === "definition"
      ? activeTab
      : "definition";
  const skillsHeadingRef = useRef<HTMLHeadingElement>(null);
  const [focusSkills, setFocusSkills] = useState(false);
  const teamId = current?.teamId ?? null;
  const {
    data: bindingList,
    error: bindingsError,
    setData: setBindingList,
  } = useQuery<A2AAgentPluginBindingListResponse>(
    open && teamId && canReadPlugins ? `/v1/a2a-agents/plugin-bindings/${teamId}` : null,
  );
  const [isAddingSkill, setIsAddingSkill] = useState(false);
  // Once the dialog has closed (it hands focus back to its trigger) and the Definition tab
  // has rendered, move focus to the Skills heading.
  useEffect(() => {
    if (!focusSkills || isAddingSkill || tab !== "definition") return;
    const timer = setTimeout(() => {
      skillsHeadingRef.current?.focus();
      setFocusSkills(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusSkills, isAddingSkill, tab]);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [bindingToRemove, setBindingToRemove] =
    useState<NonNullable<A2AAgentPluginBindingResponse> | null>(null);

  // Bindings are kept per team; this agent's are the ones that name it, plus team-wide ones.
  const bindings = useMemo(
    () =>
      (bindingList?.bindings ?? []).filter(
        (binding): binding is NonNullable<A2AAgentPluginBindingResponse> =>
          binding !== null &&
          binding !== undefined &&
          (binding.agentName === current?.name || binding.agentName === "*"),
      ),
    [bindingList, current?.name],
  );

  const removeBinding = useCallback(
    async (binding: NonNullable<A2AAgentPluginBindingResponse>) => {
      setRemovingId(binding.id);
      try {
        await agentsApi.deletePluginBinding(binding.id);
        setBindingList((prev) =>
          prev ? { ...prev, bindings: prev.bindings?.filter((b) => b?.id !== binding.id) } : prev,
        );
        toast.success(
          intl.formatMessage(
            { id: "agents.details.plugins.removeSuccess" },
            { plugin: binding.pluginId },
          ),
        );
      } catch (err) {
        const detail = err instanceof ApiError ? extractApiErrorDetail(err.body) : null;
        toast.error(
          detail ||
            intl.formatMessage(
              { id: "agents.details.plugins.removeError" },
              { plugin: binding.pluginId },
            ),
        );
      } finally {
        setRemovingId(null);
        setBindingToRemove(null);
      }
    },
    [intl, setBindingList],
  );

  // Focus close on open; restore focus on close/unmount.
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = (document.activeElement as HTMLElement | null) ?? null;
    closeButtonRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus?.();
      previousFocusRef.current = null;
    };
  }, [open]);

  // ESC closes while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      // A nested editor or dialog that already handled Escape keeps the panel open.
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const notAvailable = intl.formatMessage({ id: "agents.details.notAvailable" });
  const VisibilityIcon = getVisibilityIcon(current?.visibility);

  const visibilityLabel = (() => {
    if (current?.visibility === "team") return intl.formatMessage({ id: "common.visibility.team" });
    if (current?.visibility === "public") {
      return intl.formatMessage({ id: "common.visibility.internal" });
    }
    if (current?.visibility === "private") {
      return intl.formatMessage({ id: "common.visibility.private" });
    }
    return notAvailable;
  })();

  const statusMessageId = !current?.enabled
    ? "agents.details.status.disabled"
    : current.reachable
      ? "agents.details.status.enabled"
      : "agents.details.status.unreachable";
  const isActive = Boolean(current?.enabled && current.reachable);

  const agentTypeLabel = current?.agentType
    ? current.agentType === "jsonrpc"
      ? intl.formatMessage({ id: "agents.details.agentType.jsonrpc" })
      : current.agentType
    : notAvailable;

  // The card is only served for enabled agents, so a disabled one falls back to what the agent lists.
  // A card stored at registration is the agent's own word. Without one, the card is built from the
  // skills the agent lists and was read once, so the list, which an add updates, goes first.
  const cardSkills = getAgentSkillNames({ skills: card?.skills });
  const listedSkills = current ? getAgentSkillNames(current) : [];
  const skills = storedCard
    ? cardSkills.length > 0
      ? cardSkills
      : listedSkills
    : listedSkills.length > 0
      ? listedSkills
      : cardSkills;

  // An agent added by hand has no stored card; one whose card is still being read is not known yet.
  const canAddSkill = Boolean(agentId && onAddSkill && storedCardSettled && !storedCard);
  // The update replaces the whole list, so it starts from the skills the agent has now,
  // wherever the API lists them.
  const existingSkills: AgentSkillEntry[] = current
    ? current.skills?.length
      ? [...current.skills]
      : Array.isArray(current.capabilities?.skills)
        ? [...(current.capabilities.skills as AgentSkillEntry[])]
        : []
    : [];
  const addSkill = async (skill: AgentSkill) => {
    if (!agentId || !onAddSkill) return;
    // Entries from older agents can be partial; the update validates each one in full.
    const kept = existingSkills.flatMap((entry) => toFullSkill(entry) ?? []);
    await onAddSkill(agentId, [...kept, skill]);
    // Show the new skill, wherever the add was started from.
    setActiveTab("definition");
    setFocusSkills(true);
    toast.success(intl.formatMessage({ id: "agents.skills.add.success" }, { name: skill.name }));
  };

  const capabilitySource = card?.capabilities ?? current?.capabilities ?? {};
  const capabilityRows = [...CAPABILITY_KEYS, "extensions" as const]
    .filter((key) => key in capabilitySource)
    .map((key) => ({ key, enabled: isEnabled(capabilitySource[key]) }));

  const inputModes = joinModes(card?.defaultInputModes ?? current?.capabilities?.defaultInputModes);
  const outputModes = joinModes(
    card?.defaultOutputModes ?? current?.capabilities?.defaultOutputModes,
  );
  // An empty type means no authentication. A type this list doesn't know is reported as such rather than as "none".
  const rawAuthType = current?.authType;
  const authType: AuthType | "none" | null = !rawAuthType
    ? "none"
    : AUTH_TYPES.includes(rawAuthType as AuthType)
      ? (rawAuthType as AuthType)
      : null;
  const yesNo = (enabled: boolean) =>
    intl.formatMessage({ id: enabled ? "agents.details.yes" : "agents.details.no" });

  // Where the stored card came from and what it says about itself. It is the remote agent's
  // document, so anything that is not the expected type is treated as not stated.
  const cardInfo = storedCard?.card;
  const cardVersion = typeof cardInfo?.version === "string" ? cardInfo.version.trim() : "";
  const cardPublisher = cardInfo ? summarizePublisher(cardInfo) : null;
  const documentationUrl =
    typeof cardInfo?.documentationUrl === "string" ? cardInfo.documentationUrl.trim() : "";
  const documentationHref = (() => {
    try {
      const parsed = new URL(documentationUrl);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
    } catch {
      return null;
    }
  })();
  const cardBindings = cardInfo ? summarizeBindings(cardInfo) : "";
  const notStated = intl.formatMessage({ id: "agents.details.card.notStated" });

  const tagLabels = getTagLabels(current?.tags ?? []);
  const lastUsed = formatLastSeen(current?.lastInteraction, { locale: intl.locale });
  const hasActions = Boolean(agentId && (onToggle || onEdit || onDelete));

  return (
    <>
      <div
        data-state={open ? "open" : "closed"}
        aria-hidden="true"
        onClick={onClose}
        className={cn(
          "absolute inset-0 z-10 bg-black/50 transition-opacity supports-backdrop-filter:backdrop-blur-xs",
          DRAWER_MOTION,
          "data-[state=open]:opacity-100 data-[state=closed]:opacity-0 data-[state=closed]:pointer-events-none",
        )}
      />

      <aside
        role="region"
        aria-labelledby={headingId}
        aria-hidden={!open}
        inert={!open}
        data-state={open ? "open" : "closed"}
        className={cn(
          "absolute inset-y-0 right-0 z-20 flex w-[min(1236px,calc(100%-2rem))] border-l border-border bg-popover text-[13px] shadow-lg",
          "transition-transform",
          DRAWER_MOTION,
          "data-[state=open]:translate-x-0 data-[state=closed]:translate-x-full",
          "data-[state=closed]:pointer-events-none",
        )}
      >
        {current && (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 overflow-y-auto scrollbar-gutter-stable px-6 py-8 lg:px-12">
              <div className="flex items-center gap-3">
                <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded bg-agent-icon-bg">
                  <AgentIcon className="h-4 w-4 text-black" aria-hidden="true" />
                </div>
                <div className="flex min-w-0 items-center gap-2">
                  <h2
                    id={headingId}
                    className="min-w-0 truncate text-xl font-semibold text-foreground"
                    title={current.name}
                  >
                    {current.name}
                  </h2>
                  {hasActions && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="shrink-0 text-muted-foreground"
                          aria-label={intl.formatMessage(
                            { id: "agents.card.actions.label" },
                            { name: current.name },
                          )}
                        >
                          <EllipsisVertical className="size-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {onToggle && (
                          <DropdownMenuItem
                            onClick={() => onToggle(agentId as string, current.enabled)}
                          >
                            {intl.formatMessage({
                              id: current.enabled
                                ? "agents.card.actions.disable"
                                : "agents.card.actions.enable",
                            })}
                          </DropdownMenuItem>
                        )}
                        {onEdit && (
                          <DropdownMenuItem onClick={() => onEdit(agentId as string)}>
                            {intl.formatMessage({ id: "agents.card.actions.edit" })}
                          </DropdownMenuItem>
                        )}
                        {onDelete && (
                          <DropdownMenuItem
                            onClick={() => onDelete(agentId as string)}
                            className="text-destructive focus:text-destructive"
                          >
                            {intl.formatMessage({ id: "agents.card.actions.delete" })}
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
                {canAddSkill && (
                  <Button
                    type="button"
                    size="sm"
                    className="ml-auto shrink-0"
                    onClick={() => setIsAddingSkill(true)}
                  >
                    <Plus aria-hidden="true" />
                    {intl.formatMessage({ id: "agents.details.skills.add" })}
                  </Button>
                )}
              </div>

              {current.description && (
                <p className="mt-7 max-w-4xl text-base text-muted-foreground">
                  {current.description}
                </p>
              )}

              {loadError && (
                <p role="alert" className="mt-7 text-sm text-destructive">
                  {intl.formatMessage({ id: "agents.details.error" })}
                </p>
              )}
              {isLoading && !fetched && (
                <p role="status" className="sr-only">
                  {intl.formatMessage({ id: "agents.details.loading" })}
                </p>
              )}

              <div className="my-8 h-px bg-border" />

              <Tabs
                value={tab}
                onValueChange={setActiveTab}
                className={cn(!tabsPending && FADE_IN_CLASS)}
              >
                {tabsPending && showSkeleton && (
                  <div aria-hidden="true" className={FADE_IN_CLASS}>
                    <Skeleton className="mb-8 h-10 w-[248px] rounded-md" />
                    <div className="space-y-3">
                      <Skeleton className="h-4 w-32" />
                      <Skeleton className="h-[86px] w-full rounded-xl" />
                      <Skeleton className="h-4 w-64" />
                    </div>
                  </div>
                )}
                {showTabs && (
                  <TabsList
                    className={cn(
                      "mb-8 inline-flex h-10 items-center gap-0 rounded-md bg-muted p-1",
                      showTryIt && showTasks ? "w-[360px]" : "w-[248px]",
                    )}
                  >
                    {showTryIt && (
                      <TabsTrigger value="tryIt" className={SEGMENTED_TRIGGER_CLASS}>
                        {intl.formatMessage({ id: "agents.details.tab.tryIt" })}
                      </TabsTrigger>
                    )}
                    <TabsTrigger value="definition" className={SEGMENTED_TRIGGER_CLASS}>
                      {intl.formatMessage({ id: "agents.details.tab.definition" })}
                    </TabsTrigger>
                    {showTasks && (
                      <TabsTrigger value="tasks" className={SEGMENTED_TRIGGER_CLASS}>
                        {intl.formatMessage({ id: "agents.details.tab.tasks" })}
                      </TabsTrigger>
                    )}
                  </TabsList>
                )}

                {!tabsPending && (
                  <TabsContent value="definition" className="space-y-8">
                    {storedCard && (
                      <Section>
                        <Row label={intl.formatMessage({ id: "agents.details.card.source" })}>
                          {/* Measured at full width; the inner box then hugs the URL so the copy button sits next to it. */}
                          <div ref={sourceColumnRef} className="w-full">
                            <div className="w-fit max-w-full">
                              <CopyValue
                                label={intl.formatMessage({ id: "agents.details.card.source" })}
                                value={storedCard.sourceUrl}
                                maxLength={sourceUrlLength(sourceColumnWidth)}
                              />
                            </div>
                          </div>
                        </Row>
                        <Row label={intl.formatMessage({ id: "agents.details.card.version" })}>
                          {cardVersion || notStated}
                        </Row>
                        <Row label={intl.formatMessage({ id: "agents.details.card.provider" })}>
                          {cardPublisher
                            ? [cardPublisher.name, cardPublisher.site].filter(Boolean).join(" · ")
                            : notStated}
                        </Row>
                        <Row
                          label={intl.formatMessage({ id: "agents.details.card.documentation" })}
                        >
                          {documentationHref ? (
                            <a
                              href={documentationHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline underline-offset-2"
                            >
                              {documentationHref}
                            </a>
                          ) : (
                            // Not a link to trust: show it as text, or say nothing was given.
                            documentationUrl || notStated
                          )}
                        </Row>
                        <Row label={intl.formatMessage({ id: "agents.details.card.binding" })}>
                          {cardBindings || notStated}
                        </Row>
                      </Section>
                    )}

                    {(skills.length > 0 || canAddSkill) && (
                      <Section
                        title={intl.formatMessage({ id: "agents.details.skills" })}
                        headingRef={skillsHeadingRef}
                      >
                        {skills.length > 0 ? (
                          <ul className="col-span-full space-y-2">
                            {skills.map((name, index) => (
                              // Index in the key too: skill names aren't guaranteed unique on one agent.
                              <li key={`${name}-${index}`}>{name}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="col-span-full text-muted-foreground">
                            {intl.formatMessage({ id: "agents.details.skills.empty" })}
                          </p>
                        )}
                      </Section>
                    )}

                    {capabilityRows.length > 0 && (
                      <Section title={intl.formatMessage({ id: "agents.details.capabilities" })}>
                        {capabilityRows.map((row) => (
                          <Row
                            key={row.key}
                            label={intl.formatMessage({
                              id: `agents.details.capability.${row.key}`,
                            })}
                          >
                            {yesNo(row.enabled)}
                          </Row>
                        ))}
                      </Section>
                    )}

                    {(inputModes || outputModes) && (
                      <Section title={intl.formatMessage({ id: "agents.details.modes" })}>
                        {inputModes && (
                          <Row label={intl.formatMessage({ id: "agents.details.modes.input" })}>
                            {inputModes}
                          </Row>
                        )}
                        {outputModes && (
                          <Row label={intl.formatMessage({ id: "agents.details.modes.output" })}>
                            {outputModes}
                          </Row>
                        )}
                      </Section>
                    )}

                    <Section title={intl.formatMessage({ id: "agents.details.security" })}>
                      {authType ? (
                        <Row
                          label={intl.formatMessage({ id: `agents.details.auth.name.${authType}` })}
                        >
                          {intl.formatMessage({ id: `agents.details.auth.${authType}` })}
                        </Row>
                      ) : (
                        <Row label={intl.formatMessage({ id: "agents.details.auth.name.unknown" })}>
                          {notAvailable}
                        </Row>
                      )}
                    </Section>

                    {canReadPlugins && teamId && (bindings.length > 0 || bindingsError) && (
                      <>
                        <div className="my-8 h-px bg-border" />
                        <Section title={intl.formatMessage({ id: "agents.details.plugins" })}>
                          {bindingsError && (
                            <p role="alert" className="col-span-full text-destructive">
                              {intl.formatMessage({ id: "agents.details.plugins.error" })}
                            </p>
                          )}
                          {bindings.length > 0 && (
                            <ul className="col-span-full grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-4">
                              {bindings.map((binding) => (
                                <li
                                  key={binding.id}
                                  className="col-span-full grid min-h-10 grid-cols-subgrid items-center py-1"
                                >
                                  <span className="min-w-0 truncate">{binding.pluginId}</span>
                                  <span className="min-w-0 truncate">{binding.mode}</span>
                                  <span className="min-w-0 truncate">
                                    {intl.formatMessage(
                                      { id: "agents.details.plugins.priority" },
                                      { priority: binding.priority },
                                    )}
                                  </span>
                                  {canManagePlugins ? (
                                    <DropdownMenu>
                                      <DropdownMenuTrigger asChild>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-xs"
                                          className="justify-self-end text-muted-foreground"
                                          disabled={removingId !== null}
                                          aria-label={intl.formatMessage(
                                            { id: "agents.details.plugins.actionsFor" },
                                            { plugin: binding.pluginId },
                                          )}
                                        >
                                          <EllipsisVertical className="size-4" aria-hidden="true" />
                                        </Button>
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end">
                                        <DropdownMenuItem
                                          className="text-destructive focus:text-destructive"
                                          onSelect={() => setBindingToRemove(binding)}
                                        >
                                          {intl.formatMessage({
                                            id: "agents.details.plugins.remove",
                                          })}
                                        </DropdownMenuItem>
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  ) : (
                                    <span aria-hidden="true" />
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </Section>
                      </>
                    )}
                  </TabsContent>
                )}

                {/* Kept mounted across tabs so the message and result survive a look at Definition,
                    and dropped with the drawer so a call in flight stops and a reopen starts clean. */}
                {showTryIt && agentId && open && (
                  <TabsContent value="tryIt" forceMount className="data-[state=inactive]:hidden">
                    <AgentTryItTab agentId={agentId} protocolVersion={current.protocolVersion} />
                  </TabsContent>
                )}

                {showTasks && agentId && open && (
                  <TabsContent value="tasks">
                    <AgentTasksTab agentId={agentId} canCancel={canInvoke} />
                  </TabsContent>
                )}
              </Tabs>
            </div>

            <aside className="relative border-t border-border lg:border-l lg:border-t-0">
              <Button
                ref={closeButtonRef}
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={intl.formatMessage({ id: "agents.details.close" })}
                className="absolute right-3 top-3 text-muted-foreground"
                onClick={onClose}
              >
                <PanelRightClose className="size-4" />
              </Button>

              <div className="border-b border-border p-4 pt-8">
                <h3 className="mb-7 text-sm font-semibold text-foreground">
                  {intl.formatMessage({ id: "agents.details.title" })}
                </h3>
                <dl className="space-y-4">
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.status" })}>
                    <span className="flex items-center gap-2">
                      <Activity
                        className={`size-3.5 ${isActive ? "text-tool-status-active" : "text-tool-status-inactive"}`}
                        aria-hidden="true"
                      />
                      {intl.formatMessage({ id: statusMessageId })}
                    </span>
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.visibility" })}>
                    <span className="flex items-center gap-2">
                      <VisibilityIcon className="size-3.5 text-muted-foreground" />
                      {visibilityLabel}
                      <VisibilityInfoPopover side="left" visibility={current.visibility} />
                    </span>
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.protocol" })}>
                    {current.protocolVersion
                      ? intl.formatMessage(
                          { id: "agents.details.protocol" },
                          { version: current.protocolVersion },
                        )
                      : notAvailable}
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.agentType" })}>
                    {agentTypeLabel}
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.endpoint" })}>
                    <CopyValue
                      label={intl.formatMessage({ id: "agents.details.label.endpoint" })}
                      value={current.endpointUrl}
                    />
                  </DetailRow>
                  {agentId && (
                    <DetailRow label={intl.formatMessage({ id: "agents.details.label.id" })}>
                      <CopyValue
                        label={intl.formatMessage({ id: "agents.details.label.id" })}
                        value={agentId}
                      />
                    </DetailRow>
                  )}
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.team" })}>
                    {current.team || current.teamId || notAvailable}
                  </DetailRow>
                  {(tagLabels.length > 0 || (agentId && onAddTag)) && (
                    <InlineTagAdd
                      label={intl.formatMessage({ id: "agents.details.label.tags" })}
                      existingTags={tagLabels}
                      onAdd={
                        agentId && onAddTag
                          ? (newTags) => onAddTag(agentId, [...tagLabels, ...newTags])
                          : undefined
                      }
                    >
                      {tagLabels.map((tag, index) => (
                        <Badge
                          key={`${tag}-${index}`}
                          variant="outline"
                          className="rounded-full px-2 py-0 text-[11px] font-medium text-muted-foreground"
                        >
                          {tag}
                        </Badge>
                      ))}
                    </InlineTagAdd>
                  )}
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.owner" })}>
                    {current.ownerEmail || notAvailable}
                  </DetailRow>
                </dl>
              </div>

              <div className="p-4">
                <h3 className="mb-7 text-sm font-semibold text-foreground">
                  {intl.formatMessage({ id: "agents.details.activity" })}
                </h3>
                <dl className="space-y-4">
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.created" })}>
                    {formatDateTime(current.createdAt, notAvailable)}
                  </DetailRow>
                  <DetailRow
                    label={intl.formatMessage({ id: "agents.details.label.lastModified" })}
                  >
                    {formatDateTime(current.updatedAt, notAvailable)}
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "agents.details.label.lastUsed" })}>
                    {lastUsed ?? intl.formatMessage({ id: "agents.details.never" })}
                  </DetailRow>
                </dl>
              </div>
            </aside>
          </div>
        )}
      </aside>

      {canAddSkill && (
        <AddSkillDialog
          open={isAddingSkill}
          onOpenChange={setIsAddingSkill}
          existingSkills={existingSkills}
          onSubmit={addSkill}
        />
      )}

      <ConfirmDialog
        open={bindingToRemove !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setBindingToRemove(null);
        }}
        onConfirm={() => (bindingToRemove ? removeBinding(bindingToRemove) : undefined)}
        title={intl.formatMessage({ id: "agents.details.plugins.confirm.title" })}
        description={intl.formatMessage(
          {
            id:
              bindingToRemove?.agentName === "*"
                ? "agents.details.plugins.confirm.teamWide"
                : "agents.details.plugins.confirm.description",
          },
          { plugin: bindingToRemove?.pluginId },
        )}
        confirmLabel={intl.formatMessage({ id: "agents.details.plugins.confirm.button" })}
        role="alertdialog"
        closeOnConfirm={false}
        isLoading={removingId !== null}
      />
    </>
  );
}
