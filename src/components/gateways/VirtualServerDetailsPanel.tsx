import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useAuth } from "@/auth/useAuth";
import type { ReactNode, Ref } from "react";
import { useIntl } from "react-intl";
import {
  Activity,
  Bot,
  Box,
  EllipsisVertical,
  Loader2,
  MessageSquareCode,
  PanelRightClose,
  Plus,
  Search,
  Wrench,
} from "lucide-react";
import { HandshakeTestPanel } from "@/components/servers/HandshakeTestPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  VisibilityInfoPopover,
  getVisibilityIcon,
} from "@/components/common/VisibilityInfoPopover";
import { MCPIcon } from "@/components/icons/MCPIcon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { InlineTagAdd } from "@/components/ui/inline-tag-add";
import { CopyValue } from "@/components/ui/copy-value";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TruncatedText } from "@/components/ui/truncated-text";
import { TruncatedMiddleText, getTruncatedMiddle } from "@/components/ui/truncated-middle-text";
import { ResourcePreviewPane } from "@/components/resources/ResourceTryItTab";
import { ToolTryItTab } from "@/components/tools/ToolTryItTab";
import { ConfirmDialog } from "@/components/servers/ConfirmDialog";
import { cn } from "@/lib/utils";
import { DRAWER_MOTION } from "@/lib/motion";
import type { A2AAgentRead } from "@/generated/types";
import type { MCPServer, VirtualServer } from "@/types/server";
import { normalizeVirtualServerTool, type VirtualServerTool } from "./normalizeVirtualServerTool";
import type { ComponentFilter } from "@/components/gateways/types";
import {
  buildComponentItems,
  formatServerDateTime,
  getTagDisplay,
  getVirtualServerEndpoint,
} from "@/components/gateways/utils";
import { useQuery } from "@/hooks/useQuery";

const COMPONENT_FILTER_OPTIONS: Array<{ value: ComponentFilter; labelId: string }> = [
  { value: "all", labelId: "gateways.details.filter.all" },
  { value: "tools", labelId: "gateways.details.filter.tools" },
  { value: "resources", labelId: "gateways.details.filter.resources" },
  { value: "prompts", labelId: "gateways.details.filter.prompts" },
  { value: "agents", labelId: "gateways.details.filter.agents" },
];

type TopTab = "components" | "test";

// Segmented-control styling shared with MCPServerDetailsPanel
const SEGMENTED_TRIGGER_CLASS =
  "flex-1 rounded-sm px-3 py-1.5 font-medium data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm";

interface ComponentTool {
  id: string;
  name: string;
  title?: string | null;
  originalName: string;
  description?: string | null;
  gatewayId?: string | null;
  gateway_id?: string;
  enabled?: boolean;
}

interface Resource {
  id: string;
  name: string;
  title?: string;
  uri: string;
  uriTemplate?: string | null;
  uri_template?: string | null;
  gatewayId?: string | null;
  gateway_id?: string | null;
  enabled?: boolean;
}

interface Prompt {
  id: string;
  name: string;
  title?: string;
  originalName: string;
  description?: string;
  gatewayId?: string;
  gateway_id?: string;
  enabled?: boolean;
}

// Narrowed to the fields the drawer renders; the full agent record carries credentials.
interface ComponentAgent {
  id: string;
  name: string;
  title?: string;
  endpointUrl: string;
  enabled?: boolean;
}

type ComponentWithType =
  | (ComponentTool & { type: "tools" })
  | (Resource & { type: "resources" })
  | (Prompt & { type: "prompts" })
  | (ComponentAgent & { type: "agents" });

interface MCPServersResponse {
  gateways?: MCPServer[];
  nextCursor?: string | null;
}

type SourceFilter = "all" | string;

function DetailRow({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-[96px_minmax(0,1fr)] items-start gap-4 ${className ?? ""}`}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-foreground">{children}</dd>
    </div>
  );
}

function getComponentIcon(type: Exclude<ComponentFilter, "all">) {
  if (type === "tools") return <Wrench className="size-3.5" />;
  if (type === "resources") return <Box className="size-3.5" />;
  if (type === "agents") return <Bot className="size-3.5" />;
  return <MessageSquareCode className="size-3.5" />;
}

// Agents are not owned by a gateway, so they never match a source filter.
function getComponentGatewayId(component: ComponentWithType) {
  return component.type === "agents" ? undefined : (component.gatewayId ?? component.gateway_id);
}

function getComponentIdentifier(component: ComponentWithType) {
  if (component.type === "agents") return component.endpointUrl;
  return component.type === "resources" ? component.uri : component.originalName;
}

function getMCPServers(data: MCPServersResponse | MCPServer[] | undefined): MCPServer[] {
  if (Array.isArray(data)) return data;
  return data?.gateways ?? [];
}

function getPanelTools(
  data: { tools: VirtualServerTool[] } | VirtualServerTool[] | undefined,
): VirtualServerTool[] {
  const tools = Array.isArray(data) ? data : (data?.tools ?? []);
  return tools.map(normalizeVirtualServerTool);
}

export function VirtualServerDetailsPanel({
  server,
  error,
  open,
  onClose,
  onAddSources,
  onAddTag,
  onRemoveComponent,
}: {
  server: VirtualServer | null;
  error: { message: string } | null;
  open: boolean;
  onClose: () => void;
  onAddSources: () => void;
  /**
   * Persists the server's full tag list after an inline add. Receives the
   * virtual server ID and the new complete list of tag labels. When omitted, the
   * tag row shows a non-interactive "add" affordance.
   */
  onAddTag?: (serverId: string, tags: string[]) => Promise<void>;
  /** Drops one component from the server. When omitted, rows offer no remove action. */
  onRemoveComponent?: (kind: Exclude<ComponentFilter, "all">, componentId: string) => Promise<void>;
}) {
  const intl = useIntl();
  const endpoint = server ? getVirtualServerEndpoint(server) : "";
  const tagFallback = intl.formatMessage({ id: "gateways.details.tagFallback" });
  const notSyncedYet = intl.formatMessage({ id: "gateways.card.notSyncedYet" });
  const tags = (server?.tags ?? []).map((tag, index) => getTagDisplay(tag, index, tagFallback));
  const [topTab, setTopTab] = useState<TopTab>("test");
  const [selectedTest, setSelectedTest] = useState<{
    type: "tools" | "resources";
    id: string;
  } | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [componentFilter, setComponentFilter] = useState<ComponentFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<ComponentWithType | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const componentTestHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusedTestIdRef = useRef<string | null>(null);
  const returnToActionsIdRef = useRef<string | null>(null);
  const restoreActionsFocusRef = useRef(false);
  const openingTestRef = useRef(false);
  const headingId = useMemo(() => `server-details-heading-${server?.id ?? "none"}`, [server?.id]);

  const getComponentLabel = useCallback(
    (type: Exclude<ComponentFilter, "all">) =>
      intl.formatMessage({ id: `gateways.details.component.${type}` }),
    [intl],
  );
  const getVisibilityLabel = useCallback(
    (value?: string) => {
      if (value === "team") return intl.formatMessage({ id: "common.visibility.team" });
      if (value === "public") return intl.formatMessage({ id: "common.visibility.internal" });
      if (value === "private") return intl.formatMessage({ id: "common.visibility.private" });
      return intl.formatMessage({ id: "gateways.details.notAvailable" });
    },
    [intl],
  );
  const VisibilityIcon = getVisibilityIcon(server?.visibility);

  // The Agents tab only appears for servers that have agents.
  const hasAgents = (server?.associatedA2aAgents?.length ?? 0) > 0;
  const filterOptions = useMemo(
    () => COMPONENT_FILTER_OPTIONS.filter((option) => option.value !== "agents" || hasAgents),
    [hasAgents],
  );

  // Don't leave the hidden Agents tab selected once the last agent is gone.
  useEffect(() => {
    if (!hasAgents) setComponentFilter((current) => (current === "agents" ? "all" : current));
  }, [hasAgents]);

  const handleTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, currentValue: ComponentFilter) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const currentIndex = filterOptions.findIndex((t) => t.value === currentValue);
      const nextIndex =
        e.key === "ArrowRight"
          ? (currentIndex + 1) % filterOptions.length
          : (currentIndex - 1 + filterOptions.length) % filterOptions.length;
      const nextTab = filterOptions[nextIndex];
      setComponentFilter(nextTab.value);
      document.getElementById(`tab-${nextTab.value}`)?.focus();
    },
    [filterOptions],
  );

  // Build API paths - only when server exists
  const toolsPath = useMemo(() => {
    if (!server?.id) return "";
    const params = new URLSearchParams({ include_inactive: "true" });
    return `/v1/virtual-servers/${encodeURIComponent(server.id)}/tools?${params}`;
  }, [server?.id]);

  const resourcesPath = useMemo(() => {
    if (!server?.id) return "";
    const params = new URLSearchParams({ include_inactive: "true" });
    return `/v1/virtual-servers/${encodeURIComponent(server.id)}/resources?${params}`;
  }, [server?.id]);

  const promptsPath = useMemo(() => {
    if (!server?.id) return "";
    const params = new URLSearchParams({ include_inactive: "true" });
    return `/v1/virtual-servers/${encodeURIComponent(server.id)}/prompts?${params}`;
  }, [server?.id]);

  // Fetch components data - only when panel is open and server exists
  const fetchEnabled = open && Boolean(server?.id);
  const {
    data: toolsData,
    isLoading: toolsLoading,
    error: toolsError,
    refetch: refetchTools,
  } = useQuery<{ tools: VirtualServerTool[] } | VirtualServerTool[]>(toolsPath, {
    enabled: fetchEnabled,
  });

  const {
    data: resourcesData,
    isLoading: resourcesLoading,
    error: resourcesError,
    refetch: refetchResources,
  } = useQuery<{ resources: Resource[] }>(resourcesPath, {
    enabled: fetchEnabled,
  });

  const {
    data: promptsData,
    isLoading: promptsLoading,
    error: promptsError,
    refetch: refetchPrompts,
  } = useQuery<{ prompts: Prompt[] }>(promptsPath, {
    enabled: fetchEnabled,
  });

  // There is no per-server agents endpoint, so list the visible agents and keep the associated ones.
  const associatedAgentIds = server?.associatedA2aAgents;
  const { hasPermission, permissionsLoading, permissionsError } = useAuth();
  const canReadAgents = !permissionsLoading && hasPermission("a2a.read");
  const {
    data: agentsData,
    isLoading: agentsLoading,
    refetch: refetchAgents,
  } = useQuery<A2AAgentRead[]>("/v1/a2a?limit=0&include_inactive=true", {
    enabled: fetchEnabled && canReadAgents && (associatedAgentIds?.length ?? 0) > 0,
  });

  const fetchedAgents = useMemo((): ComponentWithType[] => {
    const associated = new Set(associatedAgentIds ?? []);
    return (Array.isArray(agentsData) ? agentsData : [])
      .filter(
        (agent): agent is NonNullable<A2AAgentRead> & { id: string } =>
          agent != null && typeof agent.id === "string" && associated.has(agent.id),
      )
      .map((agent): ComponentWithType => ({
        id: agent.id,
        name: agent.name,
        title: agent.name,
        endpointUrl: agent.endpointUrl,
        enabled: agent.enabled,
        type: "agents",
      }));
  }, [agentsData, associatedAgentIds]);

  const fetchedTools = useMemo(() => getPanelTools(toolsData), [toolsData]);
  const fetchedToolsById = useMemo(
    () => new Map(fetchedTools.map((tool) => [tool.id, tool])),
    [fetchedTools],
  );

  const fetchedComponents = useMemo((): ComponentWithType[] => {
    const resources = Array.isArray(resourcesData) ? resourcesData : resourcesData?.resources || [];
    const prompts = Array.isArray(promptsData) ? promptsData : promptsData?.prompts || [];

    return [
      ...fetchedTools.map((t): ComponentWithType => ({ ...t, type: "tools" as const })),
      ...resources.map((r): ComponentWithType => ({ ...r, type: "resources" as const })),
      ...prompts.map((p): ComponentWithType => ({ ...p, type: "prompts" as const })),
      ...fetchedAgents,
    ];
  }, [fetchedTools, resourcesData, promptsData, fetchedAgents]);

  const fetchedResourcesById = useMemo(
    () =>
      new Map(
        fetchedComponents
          .filter(
            (component): component is Resource & { type: "resources" } =>
              component.type === "resources",
          )
          .map((resource) => [resource.id, resource]),
      ),
    [fetchedComponents],
  );

  const fallbackComponents = useMemo((): ComponentWithType[] => {
    if (!server) return [];
    return buildComponentItems(server).map((item): ComponentWithType => {
      if (item.type === "resources") {
        return {
          id: item.id,
          name: item.name,
          title: undefined,
          uri: item.name,
          type: "resources",
        };
      }

      if (item.type === "agents") {
        return { id: item.id, name: item.name, endpointUrl: item.name, type: "agents" };
      }

      return {
        id: item.id,
        name: item.name,
        title: item.secondary ? item.name : undefined,
        originalName: item.secondary ?? item.name,
        type: item.type,
      };
    });
  }, [server]);

  // An agent the list did not return (no a2a.read, a failed request, or not visible to the caller)
  // keeps its id-only row, whatever the permission.
  const allComponents = useMemo(() => {
    if (fetchedComponents.length === 0) return fallbackComponents;
    const fetchedAgentIds = new Set(fetchedAgents.map((agent) => agent.id));
    const missingAgents = fallbackComponents.filter(
      (c) => c.type === "agents" && !fetchedAgentIds.has(c.id),
    );
    // While the agent list is still loading, don't flash id-only rows for agents about to arrive.
    if (permissionsLoading || (canReadAgents && agentsLoading)) return fetchedComponents;
    return [...fetchedComponents, ...missingAgents];
  }, [
    fetchedComponents,
    fetchedAgents,
    fallbackComponents,
    canReadAgents,
    permissionsLoading,
    agentsLoading,
  ]);
  // Fallback rows carry synthetic IDs, so only fetched rows can be removed.
  const canRemoveComponents = Boolean(onRemoveComponent) && fetchedComponents.length > 0;

  const confirmRemoval = useCallback(async () => {
    if (!pendingRemoval || !onRemoveComponent) return;
    setIsRemoving(true);
    try {
      await onRemoveComponent(pendingRemoval.type, pendingRemoval.id);
      const refetch = {
        tools: refetchTools,
        resources: refetchResources,
        prompts: refetchPrompts,
        agents: canReadAgents ? refetchAgents : refetchTools,
      }[pendingRemoval.type];
      setPendingRemoval(null);
      await refetch().catch(() => undefined);
      // Removing an agent also removes the tool derived from it.
      if (pendingRemoval.type === "agents" && canReadAgents) {
        await refetchTools().catch(() => undefined);
      }
    } catch {
      // The caller reports the failure; keep the dialog open for a retry.
    } finally {
      setIsRemoving(false);
    }
  }, [
    pendingRemoval,
    onRemoveComponent,
    refetchTools,
    refetchResources,
    refetchPrompts,
    refetchAgents,
    canReadAgents,
  ]);

  // The virtual server's own aggregated component counts, used to flag a
  // mismatch against what the handshake test itself reports. The handshake
  // counts come from tools/resources/prompts `list` calls against the live
  // MCP endpoint, which only ever see enabled components — so a disabled
  // component here must be excluded too, or a server with one disabled tool
  // would show a permanent, spurious mismatch.
  //
  // Only computed from `fetchedComponents` (never the `buildComponentItems`
  // fallback, which carries no `enabled` field and can't be filtered) and
  // only when all three component queries succeeded — a failed query would
  // otherwise silently contribute 0 and trigger a false mismatch. Also
  // withheld until all three have resolved at least once, since `useQuery`
  // never clears `data` on a later error and the pre-resolve state would
  // otherwise compare a `{ tools: 0, resources: 0, prompts: 0 }` aggregate
  // against a handshake that already has real counts.
  const aggregatedComponentCounts = useMemo(() => {
    if (toolsError || resourcesError || promptsError) return undefined;
    if (!toolsData || !resourcesData || !promptsData) return undefined;
    const counts: Record<string, number> = { tools: 0, resources: 0, prompts: 0 };
    for (const component of fetchedComponents) {
      // The handshake only lists tools, resources and prompts.
      if (component.type === "agents" || component.enabled === false) continue;
      counts[component.type] = (counts[component.type] ?? 0) + 1;
    }
    return counts;
  }, [
    fetchedComponents,
    toolsError,
    resourcesError,
    promptsError,
    toolsData,
    resourcesData,
    promptsData,
  ]);

  const sourceIds = useMemo(
    () =>
      Array.from(
        new Set(
          allComponents
            .map((component) => getComponentGatewayId(component))
            .filter((id): id is string => Boolean(id)),
        ),
      ),
    [allComponents],
  );

  const sourcesPath = useMemo(() => {
    const params = new URLSearchParams({ limit: "0", include_inactive: "true" });
    return `/v1/mcp-servers?${params}`;
  }, []);

  const {
    data: sourcesData,
    isLoading: sourcesLoading,
    error: sourcesError,
  } = useQuery<MCPServersResponse | MCPServer[]>(sourcesPath, {
    enabled: fetchEnabled && sourceIds.length > 0,
  });

  const sourcesById = useMemo(
    () => new Map(getMCPServers(sourcesData).map((source) => [source.id, source])),
    [sourcesData],
  );
  const sourceTabs = useMemo(() => {
    return sourceIds.map((id) => {
      const source = sourcesById.get(id);
      if (source?.name) {
        return {
          id,
          label: source.name,
          isTruncated: false,
          fullValue: undefined as string | undefined,
        };
      }
      const { display, isTruncated } = getTruncatedMiddle(id, 32);
      return { id, label: display, isTruncated, fullValue: id };
    });
  }, [sourceIds, sourcesById]);

  const componentsLoading = toolsLoading || resourcesLoading || promptsLoading || agentsLoading;
  const selectedTestTool =
    selectedTest?.type === "tools" ? fetchedToolsById.get(selectedTest.id) : null;
  const selectedTestResource =
    selectedTest?.type === "resources" ? fetchedResourcesById.get(selectedTest.id) : null;
  const selectedTestComponent = selectedTestTool ?? selectedTestResource;
  const getResourceReadUnavailableReason = (resource: Resource): string | undefined => {
    const message = (reason: string) =>
      intl.formatMessage({ id: `resources.details.read.unavailable.${reason}` });
    if (permissionsLoading) return message("checking");
    if (permissionsError) return message("permissions");
    if (!hasPermission("resources.read")) return message("permission");
    if (!hasPermission("servers.use")) return message("serverPermission");
    if (!server?.enabled) return message("serverDisabled");
    if (resource.enabled === false) return message("disabled");
    if (resource.enabled !== true) return message("metadata");
    if (!resource.uri?.trim()) return message("metadata");
    const gatewayId = resource.gatewayId ?? resource.gateway_id;
    if (gatewayId === undefined || gatewayId === null) return;
    if (!gatewayId.trim()) return message("metadata");
    if (sourcesLoading) return message("checking");
    if (sourcesError) return message("sourcesLoad");
    const source = sourcesById.get(gatewayId);
    if (!source) return message("metadata");
    if (!source.enabled) return message("sourceDisabled");
    if (!source.reachable) return message("unreachable");
  };
  const getResourceSourceLabel = (resource: Resource) => {
    const gatewayId = resource.gatewayId ?? resource.gateway_id;
    return gatewayId
      ? (sourcesById.get(gatewayId)?.name ?? gatewayId)
      : intl.formatMessage({ id: "resources.details.read.localSource" });
  };

  useEffect(() => {
    if (!open) return;
    if (selectedTestComponent && selectedTest) {
      const key = `${selectedTest.type}-${selectedTest.id}`;
      if (focusedTestIdRef.current !== key) {
        focusedTestIdRef.current = key;
        componentTestHeadingRef.current?.focus();
      }
    } else {
      focusedTestIdRef.current = null;
      if (!restoreActionsFocusRef.current) return;
      restoreActionsFocusRef.current = false;
      const trigger = returnToActionsIdRef.current
        ? document.getElementById(returnToActionsIdRef.current)
        : null;
      (trigger ?? document.getElementById("tab-all"))?.focus();
      returnToActionsIdRef.current = null;
    }
  }, [open, selectedTestComponent, selectedTest]);

  useEffect(() => {
    if (!open) return;
    setTopTab("test");
    setSelectedTest(null);
    focusedTestIdRef.current = null;
    returnToActionsIdRef.current = null;
    restoreActionsFocusRef.current = false;
    openingTestRef.current = false;
    setSourceFilter("all");
    setComponentFilter("all");
    setSearchQuery("");
    setIsSearchExpanded(false);
  }, [open, server?.id]);

  useEffect(() => {
    if (!open) setSelectedTest(null);
  }, [open]);

  useEffect(() => {
    if (selectedTest && !selectedTestComponent) {
      restoreActionsFocusRef.current = open && topTab === "components";
      setSelectedTest(null);
    }
  }, [open, selectedTestComponent, selectedTest, topTab]);

  useEffect(() => {
    if (sourceFilter === "all") return;
    if (!sourceIds.includes(sourceFilter)) {
      setSourceFilter("all");
    }
  }, [sourceFilter, sourceIds]);

  // Focus management: focus close button on open, restore focus on close
  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = (document.activeElement as HTMLElement | null) ?? null;
    closeButtonRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus?.();
      previousFocusRef.current = null;
    };
  }, [open]);

  // ESC key handler
  useEffect(() => {
    // The remove dialog handles its own Escape.
    if (!open || pendingRemoval) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, pendingRemoval]);

  // Filter components based on active tab and search query
  const visibleComponents = useMemo((): ComponentWithType[] => {
    let filtered =
      componentFilter === "all"
        ? allComponents
        : allComponents.filter((c) => c.type === componentFilter);

    if (sourceFilter !== "all") {
      filtered = filtered.filter((component) => getComponentGatewayId(component) === sourceFilter);
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter((component) => {
        const title = component.title?.toLowerCase() || "";
        const identifier = getComponentIdentifier(component).toLowerCase();
        return title.includes(query) || identifier.includes(query);
      });
    }

    return filtered;
  }, [allComponents, componentFilter, searchQuery, sourceFilter]);

  return (
    <>
      {/* Overlay */}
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

      {/* Panel */}
      <aside
        role="region"
        aria-labelledby={headingId}
        aria-hidden={!open}
        inert={!open ? true : undefined}
        data-state={open ? "open" : "closed"}
        className={cn(
          "absolute inset-y-0 right-0 z-20 flex w-[min(1236px,calc(100%-2rem))] border-l border-border bg-popover text-[13px] shadow-lg",
          "transition-transform",
          DRAWER_MOTION,
          "data-[state=open]:translate-x-0 data-[state=closed]:translate-x-full",
          "data-[state=closed]:pointer-events-none",
        )}
      >
        {server && (
          <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 overflow-y-auto scrollbar-gutter-stable px-6 py-8 lg:px-12">
              <h2 id={headingId} className="sr-only">
                {intl.formatMessage({ id: "gateways.details.sheetTitle" }, { name: server.name })}
              </h2>

              <div className="flex items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground">
                    <MCPIcon className="size-4 [&_path]:fill-current" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <TruncatedText
                        aria-hidden="true"
                        className="text-xl font-semibold text-foreground"
                      >
                        {server.name}
                      </TruncatedText>
                    </div>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  className="h-6 rounded-sm px-2 text-[13px]"
                  onClick={onAddSources}
                >
                  <Plus className="size-3" />
                  {intl.formatMessage({ id: "gateways.details.addSource" })}
                </Button>
              </div>

              {server.description && (
                <p className="mt-7 max-w-4xl text-[15px] leading-6 text-muted-foreground">
                  {server.description}
                </p>
              )}

              <div className="my-8 h-px bg-border" />

              <Tabs
                value={topTab}
                onValueChange={(value) => {
                  const nextTab = value as TopTab;
                  setTopTab(nextTab);
                  if (nextTab !== "components") setSelectedTest(null);
                }}
                aria-label="Virtual server details view"
              >
                <TabsList className="inline-flex h-10 w-[280px] items-center gap-0 rounded-md bg-muted p-1">
                  <TabsTrigger value="test" className={SEGMENTED_TRIGGER_CLASS}>
                    {intl.formatMessage({ id: "gateways.details.tryIt" })}
                  </TabsTrigger>
                  <TabsTrigger value="components" className={SEGMENTED_TRIGGER_CLASS}>
                    {intl.formatMessage({ id: "gateways.details.components" })}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="test" className="mt-8">
                  <HandshakeTestPanel
                    key={server.id}
                    serverId={server.id}
                    serverUrl={endpoint}
                    aggregatedCounts={aggregatedComponentCounts}
                  />
                </TabsContent>

                <TabsContent value="components" className="mt-8">
                  {open && selectedTestResource ? (
                    <VirtualServerResourceTestView
                      key={`${server.id}-${selectedTestResource.id}`}
                      resource={selectedTestResource}
                      serverId={server.id}
                      headingRef={componentTestHeadingRef}
                      sourceName={getResourceSourceLabel(selectedTestResource)}
                      unavailableReason={getResourceReadUnavailableReason(selectedTestResource)}
                      onBack={() => {
                        restoreActionsFocusRef.current = true;
                        setSelectedTest(null);
                      }}
                    />
                  ) : open && selectedTestTool ? (
                    <VirtualServerToolTestView
                      server={server}
                      tool={selectedTestTool}
                      headingRef={componentTestHeadingRef}
                      onBack={() => {
                        restoreActionsFocusRef.current = true;
                        setSelectedTest(null);
                      }}
                    />
                  ) : (
                    <>
                      {sourceTabs.length > 1 && (
                        <div className="space-y-6">
                          <h3 className="text-sm font-semibold text-foreground">
                            {intl.formatMessage({ id: "gateways.details.sources" })}
                          </h3>
                          <div
                            role="group"
                            aria-label={intl.formatMessage({
                              id: "gateways.details.filterSources",
                            })}
                            className="flex flex-wrap items-center gap-2"
                          >
                            {[
                              {
                                id: "all",
                                label: intl.formatMessage({
                                  id: "gateways.details.filter.allSources",
                                }),
                                isTruncated: false,
                                fullValue: undefined as string | undefined,
                              },
                              ...sourceTabs,
                            ].map((source) => {
                              const isSelected = sourceFilter === source.id;
                              const sourceButton = (
                                <Button
                                  type="button"
                                  variant={isSelected ? "secondary" : "outline"}
                                  size="sm"
                                  aria-pressed={isSelected}
                                  className={cn(
                                    "rounded-full font-mono text-[12px] shadow-none",
                                    isSelected
                                      ? "border-transparent bg-muted text-foreground"
                                      : "text-muted-foreground",
                                  )}
                                  onClick={() => setSourceFilter(source.id)}
                                >
                                  {source.label}
                                </Button>
                              );

                              return (
                                <Tooltip key={source.id}>
                                  <TooltipTrigger asChild>{sourceButton}</TooltipTrigger>
                                  {source.isTruncated && (
                                    <TooltipContent>{source.fullValue}</TooltipContent>
                                  )}
                                </Tooltip>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="mt-8 flex items-center justify-between gap-4">
                        <div
                          role="tablist"
                          aria-label="Filter components"
                          className="flex min-w-0 items-center gap-6"
                        >
                          {filterOptions.map((option) => (
                            <Button
                              key={option.value}
                              id={`tab-${option.value}`}
                              type="button"
                              variant="ghost"
                              size="sm"
                              role="tab"
                              aria-selected={componentFilter === option.value}
                              tabIndex={componentFilter === option.value ? 0 : -1}
                              className={`text-sm font-semibold transition-colors ${
                                componentFilter === option.value
                                  ? "text-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                              onClick={() => setComponentFilter(option.value)}
                              onKeyDown={(e) => handleTabKeyDown(e, option.value)}
                            >
                              {intl.formatMessage({ id: option.labelId })}
                            </Button>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => searchInputRef.current?.focus()}
                            className="size-8 rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            aria-label="Search components"
                          >
                            <Search className="size-4" />
                          </Button>
                          <Input
                            ref={searchInputRef}
                            type="search"
                            tabIndex={isSearchExpanded || searchQuery.length > 0 ? 0 : -1}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onFocus={() => setIsSearchExpanded(true)}
                            onBlur={() => setIsSearchExpanded(searchQuery.length > 0)}
                            placeholder={
                              isSearchExpanded || searchQuery.length > 0 ? "Search..." : ""
                            }
                            className={cn(
                              "h-8 rounded-md border-border bg-muted/50 text-sm shadow-none transition-[width,padding,color,background-color,border-color] duration-200 ease-out placeholder:text-muted-foreground focus-visible:bg-background",
                              isSearchExpanded || searchQuery.length > 0
                                ? "w-48 px-3 text-foreground"
                                : "w-0 px-0 text-transparent caret-foreground border-transparent",
                            )}
                          />
                        </div>
                      </div>

                      {error && (
                        <div
                          role="alert"
                          className="mt-6 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                        >
                          {error.message}
                        </div>
                      )}

                      <div
                        role="tabpanel"
                        aria-labelledby={`tab-${componentFilter}`}
                        aria-live="polite"
                        className="mt-5 divide-y divide-transparent"
                      >
                        {componentsLoading && (
                          <div
                            role="status"
                            className="flex items-center gap-2 py-8 text-muted-foreground"
                          >
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                            <span>
                              {intl.formatMessage({ id: "gateways.details.loadingComponents" })}
                            </span>
                          </div>
                        )}

                        {!componentsLoading &&
                          visibleComponents.map((component) => {
                            const title = component.title;
                            const identifier = getComponentIdentifier(component);
                            // Resource URIs keep scheme and file name visible.
                            const identifierText =
                              component.type === "resources" ? (
                                <TruncatedMiddleText value={identifier} maxLength={32} />
                              ) : (
                                <TruncatedText>{identifier}</TruncatedText>
                              );
                            const testableTool =
                              component.type === "tools"
                                ? fetchedToolsById.get(component.id)
                                : undefined;

                            const fetchedResource =
                              component.type === "resources"
                                ? fetchedResourcesById.get(component.id)
                                : undefined;
                            const resourceReason =
                              component.type === "resources"
                                ? fetchedResource
                                  ? getResourceReadUnavailableReason(fetchedResource)
                                  : intl.formatMessage({
                                      id: "resources.details.read.unavailable.metadata",
                                    })
                                : undefined;

                            return (
                              <div
                                key={`${component.type}-${component.id}`}
                                className="grid min-h-10 grid-cols-[128px_minmax(0,1fr)_minmax(180px,0.9fr)_24px] items-center gap-4 py-1 text-sm"
                              >
                                <Badge
                                  variant="draft"
                                  className="w-fit rounded-md px-2 py-0.5 text-[12px] font-medium text-muted-foreground"
                                >
                                  <span className="mr-1.5 inline-flex">
                                    {getComponentIcon(component.type)}
                                  </span>
                                  {getComponentLabel(component.type)}
                                </Badge>
                                {title ? (
                                  <>
                                    <TruncatedText className="min-w-0 text-muted-foreground">
                                      {title}
                                    </TruncatedText>
                                    <span className="flex min-w-0 items-center gap-2 font-mono text-[13px] text-muted-foreground">
                                      {identifierText}
                                      <CopyButton
                                        value={identifier}
                                        label={intl.formatMessage(
                                          {
                                            id: `gateways.details.component.copyName.${component.type}`,
                                          },
                                          { name: title },
                                        )}
                                        className="size-5 text-muted-foreground"
                                      />
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="flex min-w-0 items-center gap-2 font-mono text-[13px] text-muted-foreground">
                                      {identifierText}
                                      <CopyButton
                                        value={identifier}
                                        label={intl.formatMessage(
                                          { id: "common.copyValue" },
                                          { label: getComponentLabel(component.type) },
                                        )}
                                        className="size-5 text-muted-foreground"
                                      />
                                    </span>
                                    <span aria-hidden="true" />
                                  </>
                                )}
                                {testableTool ||
                                component.type === "resources" ||
                                canRemoveComponents ? (
                                  <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                      <Button
                                        id={`virtual-server-tool-actions-${server.id}-${component.id}`}
                                        type="button"
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label={intl.formatMessage(
                                          { id: "gateways.details.actionsFor" },
                                          { name: title ?? identifier },
                                        )}
                                        className="justify-self-end text-muted-foreground"
                                      >
                                        <EllipsisVertical className="size-4" />
                                      </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                      align="end"
                                      onCloseAutoFocus={(event) => {
                                        if (openingTestRef.current) {
                                          event.preventDefault();
                                          openingTestRef.current = false;
                                        }
                                      }}
                                    >
                                      {testableTool && (
                                        <DropdownMenuItem
                                          onSelect={() => {
                                            openingTestRef.current = true;
                                            returnToActionsIdRef.current = `virtual-server-tool-actions-${server.id}-${component.id}`;
                                            setSelectedTest({ type: "tools", id: testableTool.id });
                                          }}
                                        >
                                          {intl.formatMessage({
                                            id: "gateways.details.component.test",
                                          })}
                                        </DropdownMenuItem>
                                      )}
                                      {component.type === "resources" && (
                                        <>
                                          <DropdownMenuItem
                                            aria-describedby={
                                              resourceReason
                                                ? `resource-read-reason-${component.id}`
                                                : undefined
                                            }
                                            disabled={Boolean(resourceReason)}
                                            title={resourceReason}
                                            onSelect={() => {
                                              if (!fetchedResource) return;
                                              openingTestRef.current = true;
                                              returnToActionsIdRef.current = `virtual-server-tool-actions-${server.id}-${component.id}`;
                                              setSelectedTest({
                                                type: "resources",
                                                id: fetchedResource.id,
                                              });
                                            }}
                                          >
                                            {intl.formatMessage({
                                              id: "gateways.details.component.test",
                                            })}
                                          </DropdownMenuItem>
                                          {resourceReason && (
                                            <DropdownMenuLabel
                                              id={`resource-read-reason-${component.id}`}
                                              className="max-w-64 px-2 py-1 text-xs font-normal text-muted-foreground"
                                            >
                                              {resourceReason}
                                            </DropdownMenuLabel>
                                          )}
                                        </>
                                      )}
                                      {canRemoveComponents && (
                                        <DropdownMenuItem
                                          className="text-destructive focus:text-destructive"
                                          onSelect={() => setPendingRemoval(component)}
                                        >
                                          {intl.formatMessage({
                                            id: "gateways.details.component.remove",
                                          })}
                                        </DropdownMenuItem>
                                      )}
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                ) : (
                                  <span aria-hidden="true" />
                                )}
                              </div>
                            );
                          })}

                        {!componentsLoading && visibleComponents.length === 0 && (
                          <div className="py-8 text-sm text-muted-foreground">
                            No {componentFilter === "all" ? "components" : componentFilter} found
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </TabsContent>
              </Tabs>
            </div>

            <aside className="relative border-t border-border bg-popover lg:border-l lg:border-t-0">
              <Button
                ref={closeButtonRef}
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Close virtual server details"
                className="absolute right-3 top-3 text-muted-foreground"
                onClick={onClose}
              >
                <PanelRightClose className="size-4" />
              </Button>

              <div className="border-b border-border p-4 pt-8">
                <h3 className="mb-7 text-sm font-semibold text-foreground">
                  {intl.formatMessage({ id: "gateways.details.title" })}
                </h3>

                <dl className="space-y-4">
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.status" })}>
                    <span className="flex items-center gap-2">
                      <Activity
                        className={`size-3.5 ${
                          server.enabled ? "text-tool-status-active" : "text-tool-status-inactive"
                        }`}
                      />
                      {server.enabled
                        ? intl.formatMessage({ id: "gateways.details.status.active" })
                        : intl.formatMessage({ id: "gateways.details.status.inactive" })}
                    </span>
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.visibility" })}>
                    <span className="flex items-center gap-2">
                      <VisibilityIcon className="size-3.5 text-muted-foreground" />
                      {getVisibilityLabel(server.visibility)}
                      <VisibilityInfoPopover side="left" visibility={server.visibility} />
                    </span>
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.version" })}>
                    {server.version ?? intl.formatMessage({ id: "gateways.details.notAvailable" })}
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.serverId" })}>
                    <CopyValue
                      label={intl.formatMessage({ id: "gateways.details.serverIdCopyLabel" })}
                      value={server.id}
                    />
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.url" })}>
                    <CopyValue
                      label={intl.formatMessage({ id: "gateways.details.urlCopyLabel" })}
                      value={endpoint}
                    />
                  </DetailRow>
                  {(() => {
                    const tagLabels = tags.map((tag) => tag.label);
                    return (
                      <InlineTagAdd
                        label={intl.formatMessage({ id: "gateways.details.tags" })}
                        existingTags={tagLabels}
                        onAdd={
                          onAddTag && server
                            ? (newTags) => onAddTag(server.id, [...tagLabels, ...newTags])
                            : undefined
                        }
                      >
                        {tags.map((tag) => (
                          <Badge
                            key={tag.key}
                            variant="outline"
                            className="rounded-full px-2 py-0 text-[11px] font-medium text-muted-foreground"
                          >
                            {tag.label}
                          </Badge>
                        ))}
                      </InlineTagAdd>
                    );
                  })()}
                </dl>
              </div>

              <div className="p-4">
                <h3 className="mb-7 text-sm font-semibold text-foreground">
                  {intl.formatMessage({ id: "gateways.details.activity" })}
                </h3>
                <dl className="space-y-4">
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.created" })}>
                    {formatServerDateTime(server.createdAt, notSyncedYet)}
                  </DetailRow>
                  <DetailRow label={intl.formatMessage({ id: "gateways.details.lastModified" })}>
                    {formatServerDateTime(server.updatedAt, notSyncedYet)}
                  </DetailRow>
                </dl>
              </div>
            </aside>
          </div>
        )}
      </aside>
      <ConfirmDialog
        open={pendingRemoval !== null}
        role="alertdialog"
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isRemoving) setPendingRemoval(null);
        }}
        title={intl.formatMessage({ id: "gateways.details.remove.title" })}
        description={intl.formatMessage(
          { id: "gateways.details.remove.description" },
          {
            name: pendingRemoval
              ? (pendingRemoval.title ?? getComponentIdentifier(pendingRemoval))
              : "",
            server: server?.name ?? "",
            kind: pendingRemoval ? getComponentLabel(pendingRemoval.type) : "",
          },
        )}
        confirmLabel={intl.formatMessage({ id: "gateways.details.remove.confirm" })}
        cancelLabel={intl.formatMessage({ id: "common.button.cancel" })}
        variant="destructive"
        onConfirm={confirmRemoval}
        isLoading={isRemoving}
        loadingLabel={intl.formatMessage({ id: "gateways.details.remove.removing" })}
        closeOnConfirm={false}
      />
    </>
  );
}

function VirtualServerToolTestView({
  server,
  tool,
  headingRef,
  onBack,
}: {
  server: VirtualServer;
  tool: VirtualServerTool;
  headingRef: Ref<HTMLHeadingElement>;
  onBack: () => void;
}) {
  return (
    <div>
      <ToolTryItTab
        key={`${server.id}-${tool.id}`}
        headingRef={headingRef}
        onClear={onBack}
        invalidGatewayId={tool.invalidGatewayId}
        resultContext={{
          requestName: server.name,
        }}
        selectedTool={tool}
        serverScope={{ serverId: server.id, serverName: server.name }}
      />
    </div>
  );
}

function VirtualServerResourceTestView({
  resource,
  serverId,
  headingRef,
  sourceName,
  unavailableReason,
  onBack,
}: {
  resource: Resource;
  serverId: string;
  headingRef: Ref<HTMLHeadingElement>;
  sourceName: string;
  unavailableReason?: string;
  onBack: () => void;
}) {
  const intl = useIntl();
  const resourceLabel = resource.title || resource.name;
  const isSourceBacked = Boolean(resource.gatewayId ?? resource.gateway_id);
  return (
    <div className="space-y-6">
      <div className="border-t border-border pt-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-4">
            <h3 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-foreground">
              {intl.formatMessage({ id: "resources.details.read.title" })}
            </h3>
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-label={intl.formatMessage({ id: "resources.details.read.clearAccessible" })}
              onClick={onBack}
            >
              {intl.formatMessage({ id: "resources.details.read.clear" })}
            </Button>
          </div>
          <Badge
            variant="secondary"
            className="inline-flex max-w-full items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs text-muted-foreground"
          >
            <Box className="size-3 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate" title={resourceLabel}>
              {resourceLabel}
            </span>
          </Badge>
        </div>
        {isSourceBacked && (
          <p className="mt-4 text-[13px] leading-4 text-muted-foreground">
            {intl.formatMessage({ id: "resources.details.read.sourceNote" })}
          </p>
        )}
      </div>
      <ResourcePreviewPane
        resource={{ ...resource, uriTemplate: resource.uriTemplate ?? resource.uri_template }}
        serverId={serverId}
        sourceName={sourceName}
        unavailableReason={unavailableReason}
      />
    </div>
  );
}
