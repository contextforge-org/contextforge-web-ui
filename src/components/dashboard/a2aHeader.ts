/**
 * A2A card header status (#7323).
 *
 * No endpoint reports runtime health yet, so the header is derived from the
 * agent counts already on the card. Two-tone like the MCP roster: green when at
 * least one agent is enabled, grey otherwise. It speaks to agents, not the
 * runtime, so it must not be read as a transport or sidecar check. Failures
 * live in the Activity feed.
 */

export type A2aHeaderKind = "healthy" | "inactive";

export function a2aHeaderKind(
  counts: { active: number; total: number } | null,
): A2aHeaderKind | null {
  if (!counts || counts.total === 0) return null;
  return counts.active > 0 ? "healthy" : "inactive";
}

export function a2aHeaderTone(kind: A2aHeaderKind): "success" | "muted" {
  return kind === "healthy" ? "success" : "muted";
}
