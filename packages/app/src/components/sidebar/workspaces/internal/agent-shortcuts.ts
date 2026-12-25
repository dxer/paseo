import type { AgentLifecycleStatus } from "@getpaseo/protocol/agent-lifecycle";

export const IN_PROGRESS_LIMIT = 8;
export const RECENT_LIMIT = 6;

/**
 * The fields of an agent the shortcut sections read. `Agent` satisfies this
 * structurally; the activity fields accept the store's `Date`s as well as raw
 * wire values so the selection logic stays testable in isolation.
 */
export interface AgentShortcutAgent {
  id: string;
  title: string | null;
  status: AgentLifecycleStatus;
  pendingPermissions?: readonly unknown[];
  requiresAttention?: boolean;
  attentionReason?: "finished" | "error" | "permission" | null;
  workspaceId?: string;
  archivedAt?: Date | string | null;
  background?: boolean;
  lastActivityAt?: Date | string | number | null;
  updatedAt?: Date | string | number | null;
  createdAt?: Date | string | number | null;
}

export interface AgentShortcutSections {
  inProgress: AgentShortcutAgent[];
  inProgressTotal: number;
  recent: AgentShortcutAgent[];
}

function activityTimeMs(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** Most recent activity wins; agents without any timestamp sort last. */
export function agentActivityTime(agent: AgentShortcutAgent): number {
  return (
    activityTimeMs(agent.lastActivityAt) ??
    activityTimeMs(agent.updatedAt) ??
    activityTimeMs(agent.createdAt) ??
    0
  );
}

function isArchived(agent: AgentShortcutAgent): boolean {
  return agent.archivedAt !== null && agent.archivedAt !== undefined;
}

function isVisible(agent: AgentShortcutAgent): boolean {
  // Background agents stay out of agent lists (see the `background` field on `Agent`).
  return !isArchived(agent) && agent.background !== true;
}

function compareByActivityDesc(a: AgentShortcutAgent, b: AgentShortcutAgent): number {
  const byTime = agentActivityTime(b) - agentActivityTime(a);
  if (byTime !== 0) return byTime;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Rank for the In progress section, or null when the agent is not in progress.
 * Waiting for permission outranks running, which outranks initializing; the
 * permission check mirrors `deriveAgentStateBucket`'s needs_input condition.
 */
export function inProgressRank(agent: AgentShortcutAgent): number | null {
  if ((agent.pendingPermissions?.length ?? 0) > 0 || agent.attentionReason === "permission") {
    return 0;
  }
  if (agent.status === "running") return 1;
  if (agent.status === "initializing") return 2;
  return null;
}

export function selectInProgressAgents(
  agents: readonly AgentShortcutAgent[],
  limit: number = IN_PROGRESS_LIMIT,
): { agents: AgentShortcutAgent[]; totalCount: number } {
  const ranked: Array<{ agent: AgentShortcutAgent; rank: number }> = [];
  for (const agent of agents) {
    if (!isVisible(agent)) continue;
    const rank = inProgressRank(agent);
    if (rank === null) continue;
    ranked.push({ agent, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank || compareByActivityDesc(a.agent, b.agent));
  return {
    agents: ranked.slice(0, limit).map((entry) => entry.agent),
    totalCount: ranked.length,
  };
}

export function selectRecentAgents(
  agents: readonly AgentShortcutAgent[],
  limit: number = RECENT_LIMIT,
): AgentShortcutAgent[] {
  return agents.filter(isVisible).sort(compareByActivityDesc).slice(0, limit);
}

/** Both shortcut sections over one host's agents; overlap between them is intentional. */
export function buildAgentShortcutSections(
  agents: readonly AgentShortcutAgent[],
): AgentShortcutSections {
  const inProgress = selectInProgressAgents(agents);
  return {
    inProgress: inProgress.agents,
    inProgressTotal: inProgress.totalCount,
    recent: selectRecentAgents(agents),
  };
}
