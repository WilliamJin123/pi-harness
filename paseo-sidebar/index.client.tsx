// A Paseo plugin: the sidebar lists every session under its folder, not every workspace.
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SessionList } from "./client/session-list";

export default function contribute(client: PluginClientContext) {
	client.addSidebarView({ id: "sessions", title: "Sessions by folder", description: "One row per session, grouped by the folder it started in.", Component: SessionList });
	return () => {};
}
