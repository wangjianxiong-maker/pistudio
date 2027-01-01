// Browser contract only. All native requests, agent starts and messages stay in Playwright.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const origin = process.env.PISTUDIO_TEST_URL || "http://127.0.0.1:30141";
try {
  for (const installed of [false, true, "cua"])
    for (const quick of [false, true]) {
      const page = await browser.newPage({
        viewport: quick
          ? { width: 500, height: 654 }
          : { width: 1200, height: 800 },
      });
      page.setDefaultTimeout(13000);
      if (quick)
        await page.addInitScript((cwd) => {
          window.__PI_QUICK__ = true;
          localStorage.setItem("pistudio.quick.cwd", cwd);
        }, process.cwd());
      const device = {
        local: true,
        compatible: true,
        ...(installed === "cua" ? { backend: "cua" } : {}),
        online: installed === true,
        ax: installed === true,
        screen: installed === true,
        remote: false,
        name: "Test Mac",
      };
      const events = [];
      await page.route("**/api/claude-plugins**", (route) =>
        route.fulfill({
          json: {
            installed: [
              {
                id: "computer-use",
                name: "computer-use",
                displayName: "电脑控制",
                enabled: true,
                resources: { skills: ["computer-use"] },
              },
            ],
          },
        }),
      );
      await page.route("**/api/computer-use", (route) => {
        const body = route.request().postDataJSON();
        events.push(body);
        if (body.action === "start") {
          device.online = true;
          if (installed) { device.ax = true; device.screen = true; }
        }
        if (body.action === "permission") device[body.kind] = true;
        if (body.action === "authorize") device.ticket = "test-ticket";
        return route.fulfill({ json: device });
      });
      await page.route("**/api/agent/new", (route) =>
        route.fulfill({ json: { success: true, sessionId: "control-test" } }),
      );
      await page.route("**/api/agent/control-test**", (route) => {
        if (route.request().url().includes("/events"))
          return route.fulfill({
            contentType: "text/event-stream",
            body: 'data: {"type":"connected","isStreaming":false}\n\n',
          });
        return route.fulfill({ json: { success: true, data: [] } });
      });
      const ready = quick
        ? null
        : page.waitForResponse((r) => r.url().includes("/api/agent/running"));
      await page.goto(
        origin +
          (quick ? "/?quick=1" : "/?cwd=" + encodeURIComponent(process.cwd())),
        {
          waitUntil: "domcontentloaded",
        },
      );
      await ready;
      const input = page.locator(".chat-input-textarea").last();
      await input.fill("查看测试窗口");
      await page.locator(".uwork-composer-plus-btn").last().click();
      await page
        .locator(".uwork-plus-plugin-item")
        .filter({ hasText: "电脑控制" })
        .last()
        .click();
      const modal = page.getByRole("dialog", { name: "电脑控制" });
      await input.waitFor();
      if (!installed) {
        await modal.waitFor();
        assert.equal(
          await input.inputValue(),
          "查看测试窗口",
          "draft before setup",
        );
        for (let i = 0; i < 2; i++)
          await modal.getByText("去授权").first().click();
        await modal.waitFor({ state: "hidden" });
      } else {
        assert.equal(await modal.count(), 0, "ready Mac opens no setup panel");
      }
      await page
        .locator(".uwork-composer-inline-wrap")
        .filter({ hasText: "电脑控制" })
        .last()
        .waitFor();
      const prompt = page.waitForRequest(
        (r) =>
          r.url().endsWith("/api/agent/control-test") &&
          r.method() === "POST" &&
          r.postDataJSON().type === "prompt",
      );
      await page.locator(".uwork-send-btn").last().click();
      const { message, computerTicket } = (await prompt).postDataJSON();
      assert.equal(message, "[使用插件：电脑控制] 查看测试窗口");
      assert.equal(computerTicket, "test-ticket");
      assert.equal(
        events.find((e) => e.action === "authorize").session,
        "control-test",
      );
      assert.ok(!events.some((e) => e.action === "stop"));
      if (installed === "cua") {
        assert.ok(events.every(({ action }) => ["status", "authorize"].includes(action)));
      }
      await page.close();
      console.log(quick ? "quick passed" : "main passed");
    }
} finally {
  await browser.close();
}
