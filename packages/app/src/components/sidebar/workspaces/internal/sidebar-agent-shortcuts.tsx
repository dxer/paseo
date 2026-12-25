import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AgentStatusDot } from "@/components/agent-status-dot";
import { sidebarGroupStyles } from "@/components/sidebar/sidebar-group-header";
import { SIDEBAR_CONTENT_END_INSET, sidebarMetrics } from "@/components/sidebar/sidebar-metrics";
import {
  SidebarSectionBody,
  SidebarSectionHeader,
} from "@/components/sidebar/sidebar-section-header";
import { PressRow } from "@/components/ui/press-row";
import { useSessionStore } from "@/stores/session-store";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";
import { densityIconBox } from "@/styles/density";
import { navigateToAgent } from "@/utils/navigate-to-agent";
import { buildAgentShortcutSections, type AgentShortcutAgent } from "./agent-shortcuts";
import {
  useCurrentSidebarServerId,
  useSidebarEntriesMap,
  useSidebarModelStores,
} from "./model-provider";

/**
 * The In progress and Recent shortcut sections at the top of the workspace list.
 * Rendered outside the workspace projection: they list agents of the currently
 * selected host, fold through the same collapsed-sections store as Pinned, and
 * navigate with the shared `navigateToAgent` route owner.
 */
export const SidebarAgentShortcuts = memo(function SidebarAgentShortcuts() {
  const { t } = useTranslation();
  const serverId = useCurrentSidebarServerId();
  const stores = useSidebarModelStores();
  const agents = useSessionStore((state) =>
    serverId ? (state.sessions[serverId]?.agents ?? null) : null,
  );
  const workspaces = useSessionStore((state) =>
    serverId ? (state.sessions[serverId]?.workspaces ?? null) : null,
  );
  const entries = useSidebarEntriesMap(stores.entriesStore);
  const collapsedInProgress = useSidebarCollapsedSectionsStore(
    (state) => state.collapsedInProgress,
  );
  const collapsedRecent = useSidebarCollapsedSectionsStore((state) => state.collapsedRecent);
  const toggleInProgress = useSidebarCollapsedSectionsStore(
    (state) => state.toggleInProgressCollapsed,
  );
  const toggleRecent = useSidebarCollapsedSectionsStore((state) => state.toggleRecentCollapsed);

  const sections = useMemo(
    () => buildAgentShortcutSections(agents ? [...agents.values()] : []),
    [agents],
  );

  const resolveWorkspaceName = useCallback(
    (agent: AgentShortcutAgent): string => {
      if (!agent.workspaceId || !serverId) return "";
      const entry = entries.get(`${serverId}:${agent.workspaceId}`);
      if (entry) return entry.name;
      const workspace = workspaces?.get(agent.workspaceId);
      return workspace?.name ?? "";
    },
    [entries, serverId, workspaces],
  );

  if (!serverId || (sections.inProgress.length === 0 && sections.recent.length === 0)) {
    return null;
  }

  const showInProgress = sections.inProgress.length > 0;
  return (
    <>
      {showInProgress ? (
        <AgentShortcutSection
          serverId={serverId}
          title={t("sidebar.inProgress.title")}
          collapsed={collapsedInProgress}
          onToggle={toggleInProgress}
          agents={sections.inProgress}
          overflowCount={sections.inProgressTotal - sections.inProgress.length}
          resolveWorkspaceName={resolveWorkspaceName}
          ruled={false}
          testID="sidebar-in-progress-section"
          headerTestID="sidebar-in-progress-section-header"
          listTestID="sidebar-in-progress-list"
        />
      ) : null}
      {sections.recent.length > 0 ? (
        <AgentShortcutSection
          serverId={serverId}
          title={t("sidebar.recent.title")}
          collapsed={collapsedRecent}
          onToggle={toggleRecent}
          agents={sections.recent}
          overflowCount={0}
          resolveWorkspaceName={resolveWorkspaceName}
          ruled={showInProgress}
          testID="sidebar-recent-section"
          headerTestID="sidebar-recent-section-header"
          listTestID="sidebar-recent-list"
        />
      ) : null}
    </>
  );
});

function AgentShortcutSection({
  serverId,
  title,
  collapsed,
  onToggle,
  agents,
  overflowCount,
  resolveWorkspaceName,
  ruled,
  testID,
  headerTestID,
  listTestID,
}: {
  serverId: string;
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  agents: readonly AgentShortcutAgent[];
  overflowCount: number;
  resolveWorkspaceName: (agent: AgentShortcutAgent) => string;
  ruled: boolean;
  testID: string;
  headerTestID: string;
  listTestID: string;
}) {
  return (
    <View testID={testID}>
      <SidebarSectionHeader
        title={title}
        collapsed={collapsed}
        onToggle={onToggle}
        ruled={ruled}
        testID={headerTestID}
      />
      {collapsed ? null : (
        <SidebarSectionBody first="row" last="row">
          <View testID={listTestID}>
            {agents.map((agent) => (
              <AgentShortcutRow
                key={agent.id}
                serverId={serverId}
                agent={agent}
                workspaceName={resolveWorkspaceName(agent)}
              />
            ))}
            {overflowCount > 0 ? (
              <Text style={styles.overflowCount} testID={`${testID}-overflow-count`}>
                +{overflowCount}
              </Text>
            ) : null}
          </View>
        </SidebarSectionBody>
      )}
    </View>
  );
}

const AgentShortcutRow = memo(function AgentShortcutRow({
  serverId,
  agent,
  workspaceName,
}: {
  serverId: string;
  agent: AgentShortcutAgent;
  workspaceName: string;
}) {
  const { t } = useTranslation();
  const title = agent.title?.trim() ? agent.title : t("agentList.fallbackTitle");
  const handlePress = useCallback(() => {
    navigateToAgent({ serverId, agentId: agent.id });
  }, [agent.id, serverId]);

  return (
    <PressRow
      style={styles.row}
      highlightStyle={sidebarGroupStyles.headerPressed}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={title}
      pressTestID={`sidebar-agent-shortcut-row-${agent.id}`}
      contentStyle={styles.rowContent}
    >
      <View style={styles.statusSlot}>
        <AgentStatusDot
          status={agent.status}
          requiresAttention={agent.requiresAttention ?? false}
          attentionReason={agent.attentionReason ?? null}
          pendingPermissionCount={agent.pendingPermissions?.length ?? 0}
          showInactive
        />
      </View>
      <View style={styles.textColumn}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {workspaceName ? (
          <Text style={styles.workspaceName} numberOfLines={1}>
            {workspaceName}
          </Text>
        ) : null}
      </View>
    </PressRow>
  );
});

const styles = StyleSheet.create((theme) => {
  const metrics = sidebarMetrics(theme.fontSize.base);
  return {
    row: {
      minHeight: metrics.rowHeight,
      marginBottom: metrics.itemGap,
      paddingVertical: metrics.rowPadding,
      paddingLeft: theme.spacing[2],
      paddingRight: SIDEBAR_CONTENT_END_INSET,
      borderRadius: theme.borderRadius.lg,
      userSelect: "none",
    },
    rowContent: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: theme.spacing[2],
      width: "100%",
    },
    statusSlot: {
      width: densityIconBox("md"),
      height: metrics.titleLine,
      flexShrink: 0,
      alignItems: "center",
      justifyContent: "center",
    },
    textColumn: {
      flex: 1,
      minWidth: 0,
    },
    title: {
      color: theme.colors.foreground,
      fontSize: theme.fontSize.base,
      fontWeight: "400",
      lineHeight: metrics.titleLine,
    },
    workspaceName: {
      color: theme.colors.foregroundMuted,
      fontSize: theme.fontSize.sm,
      lineHeight: metrics.textLine,
    },
    overflowCount: {
      color: theme.colors.foregroundMuted,
      fontSize: theme.fontSize.sm,
      paddingLeft: theme.spacing[2],
      paddingBottom: metrics.itemGap,
    },
  };
});
