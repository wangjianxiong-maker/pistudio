import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

// Through jiti: the module imports values of other modules without extensions.
const jiti = createJiti(import.meta.url);
const {
  archiveDeleteQuestion,
  archiveGroupMenuItems,
  archiveMenuItems,
  groupMenuItems,
  projectDeleteQuestion,
  sessionMenuItems,
  uploadMenuItems,
} = await jiti.import("./sidebar-menus.ts");
const { translateMessage } = await jiti.import("./i18n/format.ts");
const { getLocalePlugin } = await jiti.import("./i18n/registry.ts");
const messages = { en: getLocalePlugin("en").messages };
const t = (key, params) => translateMessage("en", key, messages, params);

const idle = { running: false, awaiting: false, unread: false, selected: false, transient: false };

/** Each item as "id: label [icon]" with its flags; a separator as "-". */
function shown(items) {
  return items.map((item) => (item.type === "separator"
    ? "-"
    : `${item.id}: ${item.label} [${item.icon}]${item.shortcut ? ` ${item.shortcut}` : ""}${item.danger ? " danger" : ""}${item.disabled ? " disabled" : ""}${item.disabledReason ? ` (${item.disabledReason})` : ""}`));
}

function item(items, id) {
  const found = items.find((entry) => entry.type === "item" && entry.id === id);
  assert.ok(found, `${id} is offered`);
  return found;
}

/** Selects an item as the menu would, recording whether it asked to stay open. */
function select(items, id, shiftKey = false) {
  let keptOpen = false;
  item(items, id).onSelect({ shiftKey, keepOpen: () => { keptOpen = true; } });
  return keptOpen;
}

function project(key, overrides = {}) {
  return { key, root: key, name: key.split("/").pop(), customName: null, pinned: false, current: false, ...overrides };
}

/** Group menu actions that record what was called. */
function groupActions(calls) {
  const record = (name) => (...args) => calls.push([name, ...args]);
  return {
    edit: record("edit"),
    setPinned: record("setPinned"),
    archive: record("archive"),
    deleteProject: record("deleteProject"),
    openInFileManager: record("openInFileManager"),
  };
}

test("a session row's menu labels sessionMenuEntries(): Delete asks first, a running family's Archive says why it waits", () => {
  const runs = [];
  const items = sessionMenuItems({ context: "group", status: { ...idle, running: true } }, t, (id, shiftKey) => runs.push([id, shiftKey]));
  assert.deepEqual(shown(items), [
    "pin: Pin [pin] P",
    "rename: Rename [pencil] R",
    "fork: Fork [fork] F",
    "mark-unread: Mark as unread [dot] U",
    "archive: Archive [archive] A disabled (Running)",
    "insert-into-chat: Insert into chat [message] I",
    "open-new-tab: Open in new tab [open-new-tab] T",
    "-",
    "delete: Delete… [trash] D danger",
  ]);
  // The separator's id is its place, unique in the menu.
  assert.equal(items[7].id, "separator-7");
  // The action and Shift reach the sidebar; the menu closes after it.
  assert.equal(select(items, "delete", true), false);
  assert.equal(select(items, "pin"), false);
  assert.deepEqual(runs, [["delete", true], ["pin", false]]);

  assert.deepEqual(
    shown(sessionMenuItems({ context: "pinned", status: { ...idle, unread: true } }, t, () => {})).slice(0, 4),
    ["unpin: Unpin [pin-off] P", "rename: Rename [pencil] R", "fork: Fork [fork] F", "mark-read: Mark as read [dot-outline] U"],
  );
  assert.equal(item(sessionMenuItems({ context: "archive", status: idle }, t, () => {}), "unarchive").icon, "restore");
  // A transient session has no menu.
  assert.deepEqual(sessionMenuItems({ context: "group", status: { ...idle, transient: true } }, t, () => {}), []);
});

test("a project's menu offers only edit, pin, archive, open in Finder and delete", () => {
  const alpha = project("/work/alpha", { current: true });
  const calls = [];
  const items = groupMenuItems({ project: alpha, archivableCount: 4, fileManagerLabel: "Open in Finder" }, groupActions(calls), t);
  assert.deepEqual(shown(items), [
    "rename-project: Edit project [pencil]",
    "pin-project: Pin project [pin]",
    "archive-project: Archive project [archive]",
    "open-in-file-manager: Open in Finder [folder-open]",
    "delete-project: Delete project [trash] danger",
  ]);
  for (const id of ["rename-project", "pin-project", "archive-project", "open-in-file-manager", "delete-project"]) {
    assert.equal(select(items, id), false, id);
  }
  assert.deepEqual(calls, [["edit"], ["setPinned", true], ["archive"], ["openInFileManager"], ["deleteProject"]]);

  const pinned = project("/work/pinned", { pinned: true });
  const noFinder = groupMenuItems({ project: pinned, archivableCount: 0, fileManagerLabel: null }, groupActions([]), t);
  assert.match(shown(noFinder).join("\n"), /pin-project: Unpin project \[pin-off\]/);
  assert.equal(item(noFinder, "archive-project").disabled, true);
  assert.equal(noFinder.some((entry) => entry.id === "open-in-file-manager"), false);
});

test("the archive's menus: a project header's two, the bar's fold, Restore all and the two deletes", () => {
  const calls = [];
  const header = archiveGroupMenuItems(4, {
    restoreAll: () => calls.push("restoreAll"),
    askDelete: () => calls.push("askDelete"),
  }, t);
  assert.deepEqual(shown(header), [
    "restore-all: Restore all · 4 [restore]",
    "-",
    "delete-all: Delete all… · 4 [trash] danger",
  ]);
  assert.equal(select(header, "restore-all"), false);
  assert.equal(select(header, "delete-all"), true);
  assert.deepEqual(calls.splice(0), ["restoreAll", "askDelete"]);
  assert.deepEqual(shown(archiveGroupMenuItems(0, { restoreAll() {}, askDelete() {} }, t)).filter((line) => line !== "-").map((line) => line.endsWith(" disabled")), [true, true]);

  const actions = {
    setAllExpanded: (expanded) => calls.push(["setAllExpanded", expanded]),
    restoreAll: () => calls.push(["restoreAll"]),
    askDelete: (scope) => calls.push(["askDelete", scope]),
  };
  const bar = archiveMenuItems({ groupCount: 3, foldedCount: 1, allCount: 6, oldCount: 2 }, actions, t);
  assert.deepEqual(shown(bar), [
    "collapse-all: Collapse all projects [chevron]",
    "expand-all: Expand all projects [chevron-down]",
    "-",
    "restore-all: Restore all · 6 [restore]",
    "delete-old: Delete archived over 30 days ago… · 2 [trash] danger",
    "delete-all: Delete all… · 6 [trash] danger",
  ]);
  for (const id of ["collapse-all", "expand-all", "restore-all"]) assert.equal(select(bar, id), false, id);
  assert.equal(select(bar, "delete-old"), true);
  assert.equal(select(bar, "delete-all"), true);
  assert.deepEqual(calls, [["setAllExpanded", false], ["setAllExpanded", true], ["restoreAll"], ["askDelete", "old"], ["askDelete", "all"]]);

  // Every project folded: nothing to collapse; none folded: nothing to expand; an empty archive: nothing to restore or delete.
  const disabled = (input) => archiveMenuItems(input, actions, t).filter((entry) => entry.type === "item" && entry.disabled).map((entry) => entry.id);
  assert.deepEqual(disabled({ groupCount: 2, foldedCount: 2, allCount: 1, oldCount: 0 }), ["collapse-all", "delete-old"]);
  assert.deepEqual(disabled({ groupCount: 0, foldedCount: 0, allCount: 0, oldCount: 0 }), ["collapse-all", "expand-all", "restore-all", "delete-old", "delete-all"]);
});

test("the Upload key's menu picks files or a folder", () => {
  const picks = [];
  const items = uploadMenuItems((kind) => picks.push(kind), t);
  assert.deepEqual(shown(items), ["upload-files: Upload files [file]", "upload-folder: Upload folder [folder]"]);
  select(items, "upload-files");
  select(items, "upload-folder");
  assert.deepEqual(picks, ["files", "folder"]);
});

test("a delete question names what goes and how many running families are kept", () => {
  const alpha = { name: "alpha", root: "/work/alpha" };
  assert.deepEqual(projectDeleteQuestion(alpha, { ids: ["a", "b"], running: 0 }, t), {
    heading: "Delete all sessions in alpha",
    headingTitle: "/work/alpha",
    notes: ["Pinned and archived sessions go too. This can’t be undone."],
    count: 2,
  });
  assert.deepEqual(projectDeleteQuestion(alpha, { ids: [], running: 3 }, t).notes, [
    "Pinned and archived sessions go too. This can’t be undone.",
    "Sessions running now are kept (3).",
  ]);

  assert.deepEqual(archiveDeleteQuestion({ projectKey: "/work/alpha" }, alpha, 4, t), {
    heading: "Delete archived sessions in alpha",
    headingTitle: "/work/alpha",
    notes: ["Their subagent sessions go too. This can’t be undone."],
    count: 4,
  });
  const all = archiveDeleteQuestion("all", null, 7, t);
  assert.equal(all.heading, "Delete all archived sessions");
  assert.equal(all.headingTitle, undefined);
  assert.equal(all.count, 7);
  assert.equal(archiveDeleteQuestion("old", null, 1, t).heading, "Delete sessions archived over 30 days ago");
});
