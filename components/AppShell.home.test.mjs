import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createJiti } from "jiti";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const start = source.indexOf("  const [startAtHome,");
const end = source.indexOf("  // Persist every active-session transition", start);
assert.ok(start >= 0 && end > start);
const setup = stripTypeScriptTypes(source.slice(start, end));
const { getInitialNavigation, withTabOpen } = await createJiti(import.meta.url).import("../lib/initial-navigation.ts");

function mount(search, remembered) {
  const navigation = getInitialNavigation(new URLSearchParams(search));
  const requests = [];
  let effect;
  const context = {
    initialNavigation: navigation, initialSessionId: navigation.sessionId,
    useState: (init) => [init(), () => {}], useRef: (current) => ({ current }),
    useCallback: (fn) => fn, useEffect: (fn) => { effect = fn; },
    getTabOpen: () => remembered, withTabOpen, AbortController, queueMicrotask,
    setInitialNavigation: (update) => Object.assign(navigation, update(navigation)),
    fetch: (url) => new Promise((resolve) => requests.push({ url, resolve })),
  };
  vm.createContext(context);
  vm.runInContext(setup, context);
  effect()?.();
  effect();
  return { requests, navigation, leave: () => vm.runInContext("invalidateWorkspaceRestore()", context) };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const previous = { kind: "session", sessionId: "previous" };
const folder = { ok: true, json: async () => ({ cwd: "/fresh" }) };

test("a bare address with an old chat creates exactly one new workspace under Strict Mode", async () => {
  const { requests, navigation } = mount("", previous);
  await settle();
  assert.deepEqual(requests.map((r) => r.url), ["/api/default-cwd"]);
  requests[0].resolve(folder);
  await settle();
  assert.equal(navigation.requestedCwd, "/fresh");
  assert.equal(navigation.sessionId, null);
});

test("a late workspace response yields to a sidebar pick", async () => {
  const { requests, navigation, leave } = mount("", null);
  await settle();
  leave();
  requests[0].resolve(folder);
  await settle();
  assert.equal(navigation.requestedCwd, null);
});

test("session links, folder links and new-task drafts need no new workspace", async () => {
  const linked = mount("session=linked", previous);
  const folderLink = mount("cwd=/project", previous);
  const draft = mount("", { kind: "new", cwd: "/draft" });
  await settle();
  for (const page of [linked, folderLink, draft]) assert.equal(page.requests.length, 0);
  assert.equal(linked.navigation.sessionId, "linked");
  assert.equal(folderLink.navigation.requestedCwd, "/project");
  assert.equal(draft.navigation.requestedCwd, "/draft");
});
