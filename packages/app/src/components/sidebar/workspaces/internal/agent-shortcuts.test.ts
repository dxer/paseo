import { describe, expect, it } from "vitest";
import {
  agentActivityTime,
  buildAgentShortcutSections,
  inProgressRank,
  selectInProgressAgents,
  selectRecentAgents,
  type AgentShortcutAgent,
} from "./agent-shortcuts";

function agent(input: Partial<AgentShortcutAgent> & { id: string }): AgentShortcutAgent {
  return {
    title: input.id,
    status: "idle",
    lastActivityAt: new Date("2026-01-01T00:00:00Z"),
    ...input,
  };
}

describe("inProgressRank", () => {
  it("ranks waiting-for-permission ahead of running and initializing", () => {
    expect(inProgressRank(agent({ id: "a", status: "running", pendingPermissions: [{}] }))).toBe(0);
    expect(inProgressRank(agent({ id: "a", attentionReason: "permission" }))).toBe(0);
    expect(inProgressRank(agent({ id: "a", status: "running" }))).toBe(1);
    expect(inProgressRank(agent({ id: "a", status: "initializing" }))).toBe(2);
    expect(inProgressRank(agent({ id: "a", status: "idle" }))).toBeNull();
    expect(inProgressRank(agent({ id: "a", status: "error" }))).toBeNull();
    expect(inProgressRank(agent({ id: "a", status: "closed" }))).toBeNull();
  });
});

describe("selectInProgressAgents", () => {
  it("orders permission, then running, then initializing, newest first within a rank", () => {
    const result = selectInProgressAgents([
      agent({ id: "init-new", status: "initializing", lastActivityAt: new Date("2026-01-09") }),
      agent({
        id: "run-old",
        status: "running",
        lastActivityAt: new Date("2026-01-02"),
      }),
      agent({
        id: "perm-old",
        status: "running",
        pendingPermissions: [{}],
        lastActivityAt: new Date("2026-01-01"),
      }),
      agent({
        id: "perm-new",
        attentionReason: "permission",
        lastActivityAt: new Date("2026-01-08"),
      }),
      agent({
        id: "run-new",
        status: "running",
        lastActivityAt: new Date("2026-01-07"),
      }),
      agent({ id: "idle", status: "idle", lastActivityAt: new Date("2026-01-10") }),
    ]);

    expect(result.agents.map((entry) => entry.id)).toEqual([
      "perm-new",
      "perm-old",
      "run-new",
      "run-old",
      "init-new",
    ]);
    expect(result.totalCount).toBe(5);
  });

  it("caps at the limit and reports the full count", () => {
    const agents = Array.from({ length: 11 }, (_, index) =>
      agent({
        id: `run-${index}`,
        status: "running",
        lastActivityAt: new Date(2026, 0, index + 1),
      }),
    );

    const result = selectInProgressAgents(agents);

    expect(result.agents).toHaveLength(8);
    expect(result.totalCount).toBe(11);
    expect(result.agents[0]?.id).toBe("run-10");
  });

  it("excludes archived and background agents", () => {
    const result = selectInProgressAgents([
      agent({ id: "archived", status: "running", archivedAt: new Date() }),
      agent({ id: "bg", status: "running", background: true }),
      agent({ id: "live", status: "running" }),
    ]);

    expect(result.agents.map((entry) => entry.id)).toEqual(["live"]);
    expect(result.totalCount).toBe(1);
  });

  it("is empty when nothing is in progress", () => {
    expect(selectInProgressAgents([agent({ id: "idle" })])).toEqual({
      agents: [],
      totalCount: 0,
    });
    expect(selectInProgressAgents([])).toEqual({ agents: [], totalCount: 0 });
  });
});

describe("selectRecentAgents", () => {
  it("orders by recent activity across workspaces and caps at six", () => {
    const agents = [
      agent({ id: "a", workspaceId: "ws-1", lastActivityAt: new Date("2026-01-03") }),
      agent({ id: "b", workspaceId: "ws-2", lastActivityAt: new Date("2026-01-09") }),
      agent({ id: "c", workspaceId: "ws-1", lastActivityAt: new Date("2026-01-05") }),
      agent({ id: "d", workspaceId: "ws-3", lastActivityAt: new Date("2026-01-01") }),
      agent({ id: "e", workspaceId: "ws-2", lastActivityAt: new Date("2026-01-08") }),
      agent({ id: "f", workspaceId: "ws-1", lastActivityAt: new Date("2026-01-02") }),
      agent({ id: "g", workspaceId: "ws-3", lastActivityAt: new Date("2026-01-04") }),
      agent({ id: "h", workspaceId: "ws-2", lastActivityAt: new Date("2026-01-06") }),
    ];

    expect(selectRecentAgents(agents).map((entry) => entry.id)).toEqual([
      "b",
      "e",
      "h",
      "c",
      "g",
      "a",
    ]);
  });

  it("excludes archived agents", () => {
    const result = selectRecentAgents([
      agent({ id: "archived", archivedAt: new Date(), lastActivityAt: new Date("2026-01-09") }),
      agent({ id: "live", lastActivityAt: new Date("2026-01-01") }),
    ]);

    expect(result.map((entry) => entry.id)).toEqual(["live"]);
  });
});

describe("buildAgentShortcutSections", () => {
  it("keeps a running agent in both sections", () => {
    const sections = buildAgentShortcutSections([
      agent({ id: "busy", status: "running", lastActivityAt: new Date("2026-01-09") }),
      agent({ id: "calm", status: "idle", lastActivityAt: new Date("2026-01-08") }),
    ]);

    expect(sections.inProgress.map((entry) => entry.id)).toEqual(["busy"]);
    expect(sections.recent.map((entry) => entry.id)).toEqual(["busy", "calm"]);
  });
});

describe("agentActivityTime", () => {
  it("falls back through lastActivityAt, updatedAt, then createdAt", () => {
    const t = new Date("2026-01-05T00:00:00Z").getTime();
    expect(
      agentActivityTime(agent({ id: "a", lastActivityAt: null, updatedAt: new Date(t) })),
    ).toBe(t);
    expect(
      agentActivityTime(
        agent({ id: "a", lastActivityAt: undefined, updatedAt: null, createdAt: new Date(t) }),
      ),
    ).toBe(t);
    expect(
      agentActivityTime(agent({ id: "a", lastActivityAt: null, updatedAt: null, createdAt: null })),
    ).toBe(0);
  });

  it("accepts ISO strings and epoch numbers and sorts missing times last", () => {
    const sections = buildAgentShortcutSections([
      agent({ id: "no-time", lastActivityAt: null, updatedAt: null, createdAt: null }),
      agent({ id: "iso", lastActivityAt: "2026-01-05T00:00:00Z" }),
      agent({ id: "epoch", lastActivityAt: 0 }),
    ]);

    expect(sections.recent.map((entry) => entry.id)).toEqual(["iso", "epoch", "no-time"]);
  });
});
