/**
 * A2A card header status (#7323).
 *
 * Derived from the agent counts, not the runtime: no endpoint reports runtime
 * health yet, so this is not a transport or sidecar check. Green when any agent
 * is enabled. The stat row below the header gives the count.
 */

export type A2aHeaderKind = "active" | "disabled";

export function a2aHeaderKind(
  counts: { active: number; total: number } | null,
): A2aHeaderKind | null {
  if (!counts || counts.total === 0) return null;
  return counts.active > 0 ? "active" : "disabled";
}

export function a2aHeaderTone(kind: A2aHeaderKind): "success" | "muted" {
  return kind === "active" ? "success" : "muted";
}
