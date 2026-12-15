import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  createAutomation,
  deleteAutomation,
  ensureAutomationSchedulerStarted,
  listAutomations,
  stopAllAutomationJobs,
  updateAutomation,
  validateCronExpression,
} = await jiti.import("./automations.ts");
const { describeCron } = await jiti.import("./cron-format.ts");

test("validateCronExpression accepts valid 5-field cron and rejects invalid ones", () => {
  const res = validateCronExpression("0 9 * * 1-5");
  assert.ok(typeof res.nextRunAt === "string" && res.nextRunAt.length > 0);
  assert.throws(() => validateCronExpression("not-a-cron"), /Cron/);
  assert.throws(() => validateCronExpression(""), /不能为空/);
});

test("describeCron formats common schedules into Chinese", () => {
  assert.equal(describeCron("0 9 * * 1-5"), "工作日 09:00");
  assert.equal(describeCron("*/15 * * * *"), "每 15 分钟");
  assert.equal(describeCron("30 18 * * *"), "每天 18:30");
  assert.equal(describeCron("0 10 * * 1"), "每周一 10:00");
});

test("automations CRUD persists to disk and updates nextRunAt", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "pistudio-auto-"));
  const storeFile = path.join(dir, "automations.json");
  try {
    ensureAutomationSchedulerStarted(storeFile);
    assert.deepEqual(listAutomations(), []);

    const created = createAutomation({
      name: "每日巡检",
      prompt: "检查仓库状态",
      cron: "0 9 * * *",
      cwd: null,
      enabled: true,
    });
    assert.equal(created.name, "每日巡检");
    assert.equal(created.enabled, true);
    assert.ok(created.nextRunAt);

    const paused = updateAutomation(created.id, { enabled: false });
    assert.equal(paused.enabled, false);
    assert.equal(paused.nextRunAt, null);

    // Reload from disk into a fresh scheduler state
    stopAllAutomationJobs();
    ensureAutomationSchedulerStarted(storeFile);
    const reloaded = listAutomations();
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].id, created.id);
    assert.equal(reloaded[0].enabled, false);

    deleteAutomation(created.id);
    assert.equal(listAutomations().length, 0);
  } finally {
    stopAllAutomationJobs();
    rmSync(dir, { recursive: true, force: true });
  }
});
