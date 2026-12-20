/**
 * The session sidebar's popup menus as items: labels, icons by name, counts,
 * disabled states and the order they come in, with each item's action passed
 * in. Pure, so the rules (Move up/down within a band, the fold items'
 * disabled states, a delete question's notes) are testable without React;
 * `SessionSidebar` puts the icons in (`SidebarMenuIcon` names one) and hands
 * the items to `SidebarMenu`. What a session row offers is
 * `sessionMenuEntries()` (lib/sidebar-actions.ts); this labels it.
 */

import type { MessageKey, Translate } from "./i18n/types";
import type { SessionRowContext, SidebarFamilyStatus, SidebarProject } from "./session-tree";
import { sessionMenuEntries, type SessionMenuActionId } from "./sidebar-actions";

/** An item's icon, by name: the sidebar draws it (components/SidebarIcons.tsx). */
export type SidebarMenuIcon =
  | "open-new-tab"
  | "message"
  | "pin"
  | "pin-off"
  | "pencil"
  | "fork"
  | "dot-outline"
  | "dot"
  | "archive"
  | "restore"
  | "trash"
  | "folder"
  | "folder-open"
  | "list-tree"
  | "file"
  | "chevron"
  | "chevron-up"
  | "chevron-down";

/** What an item's action is told (`SidebarMenuSelectEvent`). */
export interface SidebarMenuSelect {
  shiftKey: boolean;
  keepOpen(): void;
}

/** A menu item as `SidebarMenuItem` takes it, its icon named. */
export type SidebarMenuEntry =
  | {
      type: "item";
      id: string;
      label: string;
      icon: SidebarMenuIcon;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      disabledReason?: string;
      onSelect: (event: SidebarMenuSelect) => void;
    }
  | { type: "separator"; id: string };

/** The archive bar's deletes: every archived session, or those archived over 30 days ago. */
export type ArchiveDeleteScope = "all" | "old";

const SESSION_ACTION_LABEL_KEYS: Record<SessionMenuActionId, MessageKey> = {
  "open-new-tab": "sidebar.openInNewTab",
  "insert-into-chat": "sidebar.insertIntoChat",
  pin: "sidebar.pin",
  unpin: "sidebar.unpin",
  rename: "sidebar.rename",
  fork: "sidebar.fork",
  "mark-read": "sidebar.markRead",
  "mark-unread": "sidebar.markUnread",
  archive: "sidebar.archive",
  unarchive: "sidebar.unarchive",
  delete: "sidebar.delete",
};

const SESSION_ACTION_ICONS: Record<SessionMenuActionId, SidebarMenuIcon> = {
  "open-new-tab": "open-new-tab",
  "insert-into-chat": "message",
  pin: "pin",
  unpin: "pin-off",
  rename: "pencil",
  fork: "fork",
  "mark-read": "dot-outline",
  "mark-unread": "dot",
  archive: "archive",
  unarchive: "restore",
  delete: "trash",
};

/**
 * A session row's menu (`sessionMenuEntries()`), labelled. Delete asks
 * first (its "…"), unless Shift was held: `run` is told.
 */
export function sessionMenuItems(
  row: { context: SessionRowContext; status: SidebarFamilyStatus },
  t: Translate,
  run: (id: SessionMenuActionId, shiftKey: boolean) => void,
): SidebarMenuEntry[] {
  return sessionMenuEntries(row.context, row.status).map((entry, index): SidebarMenuEntry => {
    if (entry.kind === "separator") return { type: "separator", id: `separator-${index}` };
    const label = t(SESSION_ACTION_LABEL_KEYS[entry.id]);
    return {
      type: "item",
      id: entry.id,
      label: entry.id === "delete" ? `${label}…` : label,
      icon: SESSION_ACTION_ICONS[entry.id],
      shortcut: entry.shortcut,
      danger: entry.id === "delete",
      disabled: entry.disabledReason !== undefined,
      disabledReason: entry.disabledReason === "running" ? t("sidebar.cannotArchiveRunning") : undefined,
      onSelect: ({ shiftKey }) => run(entry.id, shiftKey),
    };
  });
}

export interface GroupMenuInput {
  project: SidebarProject;
  /** Live families Archive project would move to the archive (running ones stay). */
  archivableCount: number;
  /** The OS file manager item's label; null where the server cannot open one for this browser. */
  fileManagerLabel: string | null;
  /** Whether this project can open the in-app file explorer. */
  canViewFiles?: boolean;
}

/** What a project's menu offers: the project itself, its archive, and removing it from the list. */
export interface GroupMenuActions {
  edit(): void;
  setPinned(pinned: boolean): void;
  archive(): void;
  deleteProject(): void;
  viewFiles(): void;
  openInFileManager(): void;
}

/** A project group's ⋯ menu: Edit project, Pin/Unpin, Archive project, Open in Finder, Delete project. */
export function groupMenuItems(input: GroupMenuInput, actions: GroupMenuActions, t: Translate): SidebarMenuEntry[] {
  const { project, archivableCount, fileManagerLabel } = input;
  return [
    {
      type: "item",
      id: "rename-project",
      label: t("sidebar.editProject"),
      icon: "pencil",
      onSelect: () => actions.edit(),
    },
    {
      type: "item",
      id: "pin-project",
      label: t(project.pinned ? "sidebar.unpinProject" : "sidebar.pinProject"),
      icon: project.pinned ? "pin-off" : "pin",
      onSelect: () => actions.setPinned(!project.pinned),
    },
    {
      type: "item",
      id: "archive-project",
      label: t("sidebar.archiveProject"),
      icon: "archive",
      disabled: archivableCount === 0,
      onSelect: () => actions.archive(),
    },
    ...(input.canViewFiles ? [{
      type: "item" as const,
      id: "view-project-files",
      label: t("sidebar.viewFiles"),
      icon: "list-tree" as const,
      onSelect: () => actions.viewFiles(),
    }] : []),
    ...(fileManagerLabel === null ? [] : [{
      type: "item" as const,
      id: "open-in-file-manager",
      label: fileManagerLabel,
      icon: "folder-open" as const,
      onSelect: () => actions.openInFileManager(),
    }]),
    {
      type: "item",
      id: "delete-project",
      label: t("sidebar.deleteProject"),
      icon: "trash",
      danger: true,
      onSelect: () => actions.deleteProject(),
    },
  ];
}

/** An archive project header's ⋯: Restore all, Delete all… (`count` archived families). */
export function archiveGroupMenuItems(
  count: number,
  actions: { restoreAll(): void; askDelete(): void },
  t: Translate,
): SidebarMenuEntry[] {
  return [
    {
      type: "item",
      id: "restore-all",
      label: t("sidebar.restoreAllArchived", { count }),
      icon: "restore",
      disabled: count === 0,
      onSelect: () => actions.restoreAll(),
    },
    { type: "separator", id: "separator-delete" },
    {
      type: "item",
      id: "delete-all",
      label: t("sidebar.deleteAllArchived", { count }),
      icon: "trash",
      danger: true,
      disabled: count === 0,
      onSelect: ({ keepOpen }) => {
        keepOpen();
        actions.askDelete();
      },
    },
  ];
}

export interface ArchiveMenuInput {
  /** The archive's projects, and how many of them are folded. */
  groupCount: number;
  foldedCount: number;
  /** Archived families, and those archived over 30 days ago. */
  allCount: number;
  oldCount: number;
}

/** The archive bar's ⋯: fold or unfold every project, Restore all, the two deletes. */
export function archiveMenuItems(
  input: ArchiveMenuInput,
  actions: { setAllExpanded(expanded: boolean): void; restoreAll(): void; askDelete(scope: ArchiveDeleteScope): void },
  t: Translate,
): SidebarMenuEntry[] {
  const { groupCount, foldedCount, allCount, oldCount } = input;
  return [
    {
      type: "item",
      id: "collapse-all",
      label: t("sidebar.collapseAllGroups"),
      icon: "chevron",
      disabled: foldedCount === groupCount,
      onSelect: () => actions.setAllExpanded(false),
    },
    {
      type: "item",
      id: "expand-all",
      label: t("sidebar.expandAllGroups"),
      icon: "chevron-down",
      disabled: foldedCount === 0,
      onSelect: () => actions.setAllExpanded(true),
    },
    { type: "separator", id: "separator-sessions" },
    {
      type: "item",
      id: "restore-all",
      label: t("sidebar.restoreAllArchived", { count: allCount }),
      icon: "restore",
      disabled: allCount === 0,
      onSelect: () => actions.restoreAll(),
    },
    {
      type: "item",
      id: "delete-old",
      label: t("sidebar.deleteOldArchived", { count: oldCount }),
      icon: "trash",
      danger: true,
      disabled: oldCount === 0,
      onSelect: ({ keepOpen }) => {
        keepOpen();
        actions.askDelete("old");
      },
    },
    {
      type: "item",
      id: "delete-all",
      label: t("sidebar.deleteAllArchived", { count: allCount }),
      icon: "trash",
      danger: true,
      disabled: allCount === 0,
      onSelect: ({ keepOpen }) => {
        keepOpen();
        actions.askDelete("all");
      },
    },
  ];
}

/** The files' Upload key: files, or a folder with its subfolders. */
export function uploadMenuItems(pick: (kind: "files" | "folder") => void, t: Translate): SidebarMenuEntry[] {
  return [
    { type: "item", id: "upload-files", label: t("sidebar.uploadFiles"), icon: "file", onSelect: () => pick("files") },
    { type: "item", id: "upload-folder", label: t("sidebar.uploadFolder"), icon: "folder", onSelect: () => pick("folder") },
  ];
}

/** What a menu's delete question says; `count` is what Delete would delete now. */
export interface DeleteQuestion {
  heading: string;
  /** The heading's tooltip: the project's path. */
  headingTitle?: string;
  notes: string[];
  count: number;
}

/**
 * A project's "Delete all sessions…": what goes, and how many families are
 * kept because they run or wait for input (`deletable`, familiesToDelete()).
 */
export function projectDeleteQuestion(
  project: Pick<SidebarProject, "name" | "root">,
  deletable: { ids: readonly string[]; running: number },
  t: Translate,
): DeleteQuestion {
  return {
    heading: t("sidebar.deleteProjectSessionsHeading", { name: project.name }),
    headingTitle: project.root,
    notes: [
      t("sidebar.deleteProjectSessionsMessage"),
      ...(deletable.running > 0 ? [t("sidebar.deleteProjectSessionsRunning", { count: deletable.running })] : []),
    ],
    count: deletable.ids.length,
  };
}

/**
 * The archive's deletes: a project header's Delete all… (`project`), or the
 * bar's two (`scope`); `count` archived families. An archived family never
 * runs, so nothing is kept back.
 */
export function archiveDeleteQuestion(
  scope: ArchiveDeleteScope | { projectKey: string },
  project: Pick<SidebarProject, "name" | "root"> | null,
  count: number,
  t: Translate,
): DeleteQuestion {
  return {
    heading: project
      ? t("sidebar.deleteArchivedInProjectHeading", { name: project.name })
      : t(scope === "old" ? "sidebar.deleteOldArchivedHeading" : "sidebar.deleteAllArchivedHeading"),
    headingTitle: project?.root,
    notes: [t("sidebar.deleteArchivedMessage")],
    count,
  };
}
