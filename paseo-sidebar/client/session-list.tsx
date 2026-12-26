import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import { type AgentRef, type PluginSidebarViewProps, type ProjectRef, useAgent, useAgents, usePaseo, useProject, useProjects, useWorkspaceLayout, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useOneTab } from "./one-tab";
import { ago, hasOwnIcon, stateOf } from "./rows";

type Shared = PluginSidebarViewProps & { now: number };

// Start values William may change.
const ROW = { height: 34, touchHeight: 46, radius: 8, gap: 10, dot: 7, icon: 16, folderGap: 14, selected: 0.1, hover: 0.05 };

const folded = new Set<string>(); // folder keys, for as long as the app is open

export function SessionList(props: PluginSidebarViewProps) {
	const projects = useProjects({ orderBy: "displayName" }); // a fixed order, so folders never jump
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return (
		<ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 16 }}>
			{projects.map((p) => (
				<Folder key={p.key} project={p} now={now} {...props} />
			))}
		</ScrollView>
	);
}

function Folder({ project, ...shared }: Shared & { project: ProjectRef }) {
	const { theme, layout, navigation, dismiss } = shared;
	const me = useProject(project);
	const [open, setOpen] = useState(!folded.has(project.key));
	const places = useWorkspaces({ where: (w) => w.project?.key === project.key && !w.background, orderBy: "createdAt" });
	const mine = new Set(places.map((w) => w.key));
	// Helpers that another session started stay out. The newest session is on top, so rows never jump.
	const sessions = useAgents({ where: (a) => !a.background && !a.parentAgent && mine.has(a.workspace.key), orderBy: ["createdAt", "desc"] });
	// All sessions of a folder share its first workspace, so a new one goes there too.
	const home = places[0];
	const panes = useWorkspaceLayout(home?.id ?? "");
	const newest = useAgent(sessions[0] ?? "");
	const paseo = usePaseo();
	const toast = useToast();
	useOneTab(sessions.map((a) => a.id));
	if (!me) return null;
	const toggle = () => {
		if (open) folded.add(project.key);
		else folded.delete(project.key);
		setOpen(!open);
	};
	// With the model and thinking level of the folder's newest session. An empty folder gets Paseo's own form.
	const add = async () => {
		if (!home) navigation.openProject(project);
		else navigation.openWorkspace(home);
		dismiss();
		if (!home || !newest) return;
		try {
			const made = await paseo.workspaces.ref(home).agents.create({
				config: { provider: newest.model ? `${newest.provider}/${newest.model}` : newest.provider, ...(newest.thinkingOptionId && { thinkingOptionId: newest.thinkingOptionId }) },
			});
			panes.open({ panelId: "paseo/agent", params: { agentId: made.id } });
		} catch (e) {
			toast.error(e instanceof Error ? e.message : String(e));
		}
	};
	const size = theme.fontSize?.base ?? 14;
	return (
		<View style={{ marginTop: ROW.folderGap }}>
			<View style={{ flexDirection: "row", alignItems: "center" }}>
				<Pressable
					accessibilityRole="button"
					accessibilityState={{ expanded: open }}
					accessibilityLabel={`${me.displayName}, ${sessions.length} sessions`}
					onPress={toggle}
					style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: ROW.gap, height: layout.compact ? ROW.touchHeight : ROW.height, paddingHorizontal: 8 }}
				>
					{hasOwnIcon(me.iconRevision) ? (
						<ProjectIcon project={project} size={ROW.icon} />
					) : (
						<Icon name={open ? "FolderOpen" : "Folder"} size={ROW.icon} color={theme.colors.foregroundMuted} />
					)}
					<Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: size, fontWeight: "500" }}>
						{me.displayName}
					</Text>
					{!open && sessions.length > 0 && <Text style={{ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12 }}>{sessions.length}</Text>}
				</Pressable>
				<IconButton label={`New session in ${me.displayName}`} icon="Plus" onPress={add} {...shared} />
			</View>
			{open && sessions.map((s) => <Session key={s.key} session={s} {...shared} />)}
		</View>
	);
}

function Session({ session, ...shared }: Shared & { session: AgentRef }) {
	const { theme, layout, active, navigation, dismiss, now } = shared;
	const a = useAgent(session);
	const [hover, setHover] = useState(false);
	if (!a) return null;
	const state = stateOf(a);
	const on = active.agent?.key === session.key;
	const name = a.title?.trim() || "New session";
	const bright = on || state.color !== null;
	return (
		<View
			onPointerEnter={() => setHover(true)}
			onPointerLeave={() => setHover(false)}
			style={{ flexDirection: "row", alignItems: "center", borderRadius: ROW.radius, overflow: "hidden" }}
		>
			{(on || hover) && <Tint theme={theme} strength={on ? ROW.selected : ROW.hover} />}
			<Pressable
				accessibilityRole="button"
				accessibilityState={{ selected: on }}
				accessibilityLabel={`${name}, ${state.word}`}
				onPress={() => {
					navigation.openAgent(session);
					dismiss();
				}}
				style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: ROW.gap, height: layout.compact ? ROW.touchHeight : ROW.height, paddingHorizontal: 8 }}
			>
				<View style={{ width: ROW.icon, alignItems: "center" }}>
					{state.busy ? (
						<ActivityIndicator size={12} color={theme.colors.accent} />
					) : (
						<View style={{ width: ROW.dot, height: ROW.dot, borderRadius: ROW.dot, backgroundColor: theme.colors[state.color ?? "foregroundMuted"], opacity: state.color ? 1 : 0.3 }} />
					)}
				</View>
				<Text numberOfLines={1} style={{ flex: 1, color: bright ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: theme.fontSize?.base ?? 14 }}>
					{name}
				</Text>
				{!hover && <Text style={{ color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12, fontVariant: ["tabular-nums"] }}>{ago(a.lastActivityAt, now)}</Text>}
			</Pressable>
			{hover && !layout.compact && <SplitButton a={a} {...shared} />}
		</View>
	);
}

function SplitButton({ a, ...shared }: Shared & { a: PluginAgentSnapshot }) {
	const panes = useWorkspaceLayout(a.workspaceId);
	const toast = useToast();
	const split = () => {
		try {
			const target = { panelId: "paseo/agent", params: { agentId: a.id } };
			const tab = panes.get().tabs.find((t) => t.panelId === target.panelId && t.params.agentId === a.id);
			shared.navigation.openWorkspace(a.workspace);
			if (tab) panes.move(tab.id, { type: "beside" });
			else panes.open(target, { placement: { type: "beside" } });
		} catch (e) {
			toast.error(e instanceof Error ? e.message : String(e));
		}
	};
	return <IconButton label="Open in split" icon="Columns2" onPress={split} {...shared} />;
}

/** A wash of the text color, so it shows on any theme's sidebar. */
const Tint = ({ theme, strength }: { theme: Shared["theme"]; strength: number }) => (
	<View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: theme.colors.foreground, opacity: strength }} />
);

function IconButton({ label, icon, onPress, theme, layout }: Shared & { label: string; icon: string; onPress(): void }): ReactNode {
	const [hover, setHover] = useState(false);
	const size = layout.compact ? 44 : 26;
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			onPress={onPress}
			onHoverIn={() => setHover(true)}
			onHoverOut={() => setHover(false)}
			style={{ width: size, height: size, marginRight: 4, borderRadius: 6, alignItems: "center", justifyContent: "center", overflow: "hidden" }}
		>
			{hover && <Tint theme={theme} strength={ROW.selected} />}
			<Icon name={icon} size={15} color={hover ? theme.colors.foreground : theme.colors.foregroundMuted} />
		</Pressable>
	);
}
