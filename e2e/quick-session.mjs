// Run against npm run dev. All test prompts and the session stream stay in Playwright.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.PISTUDIO_TEST_URL || "http://127.0.0.1:30141";
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const context = await browser.newContext({ viewport: { width: 1080, height: 750 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const panel = page.locator(".quick-session");
  const input = panel.locator(".chat-input-textarea");
  const toggle = () => page.keyboard.press("Alt+Space");
  let starts = 0;
  await page.route("**/api/agent/new", route => {
    starts++;
    assert.equal(route.request().postDataJSON().cwd, process.cwd());
    return route.fulfill({ json: { success: true, sessionId: "quick-test" } });
  });
  await page.route("**/api/agent/quick-test**", route => route.request().url().includes("/events")
    ? route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"connected","isStreaming":false}\n\n' })
    : route.fulfill({ json: { success: true, data: {} } }));
  await page.goto(`${base}/?cwd=${encodeURIComponent(process.cwd())}`, { waitUntil: "domcontentloaded" });
  await page.locator(".quick-launch").waitFor();
  const main = page.locator(".workspace-stage .chat-input-textarea").first();
  await page.waitForResponse(response => response.url().includes("/api/agent/running"));
  await main.fill("主会话草稿");
  await page.waitForFunction(() => document.activeElement?.value === "主会话草稿");
  const url = page.url();
  await toggle();
  assert.equal(await panel.getByRole("button", { name: "隐藏临时会话" }).count(), 0);
  await input.fill("临时草稿");
  await input.press("Escape");
  assert.ok(await panel.isVisible());
  await toggle();
  await panel.waitFor({ state: "hidden" });
  await toggle();
  await input.waitFor();
  assert.equal(await input.inputValue(), "临时草稿");
  await toggle();
  await panel.waitFor({ state: "hidden" });
  assert.equal(await main.inputValue(), "主会话草稿");
  assert.equal(page.url(), url);
  assert.equal(starts, 0);

  await page.setViewportSize({ width: 320, height: 600 });
  await page.addInitScript(() => { window.__PI_QUICK__ = true; });
  await page.goto(`${base}/?quick=1`, { waitUntil: "domcontentloaded" });
  await panel.locator(".quick-no-project").waitFor();
  await page.evaluate(cwd => {
    window.__PI_QUICK__ = true;
    localStorage.setItem("pistudio.quick.cwd", cwd);
    window.dispatchEvent(new Event("storage"));
  }, process.cwd());
  await input.waitFor();
  assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
  await page.setViewportSize({ width: 500, height: 654 });
  const plus = panel.locator(".uwork-composer-plus-btn");
  const model = panel.locator(".model-selector > button");
  await model.waitFor();
  assert.equal(await panel.locator(".quick-mic, .quick-project").count(), 0);
  assert.ok((await model.boundingBox()).x > 190);
  await plus.click();
  await panel.locator(".uwork-plus-menu").waitFor();
  assert.equal(await page.title(), "PiStudio Quick Draft");
  await page.evaluate(() => {
    window.titles = [];
    new MutationObserver(() => window.titles.push(document.title)).observe(document.querySelector("title"), { childList: true });
  });
  const anchor = await plus.boundingBox();
  for (const trigger of [model, plus, model, plus]) {
    await trigger.click();
    const menu = panel.locator(trigger === plus ? ".uwork-plus-menu" : ".uwork-model-popover");
    await menu.waitFor();
    const bounds = await menu.boundingBox();
    const card = await panel.locator(".uwork-composer-card").boundingBox();
    assert.ok(Math.abs(bounds.y + bounds.height - (card.y - 6)) <= 1);
    assert.deepEqual(await plus.boundingBox(), anchor);
  }
  assert.deepEqual(await page.evaluate(() => window.titles), []);
  await plus.click();
  await page.waitForFunction(() => document.title === "PiStudio Quick Draft");
  await page.mouse.click(8, 15);
  await page.waitForFunction(() => document.title === "PiStudio Quick Hide");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await input.fill("你好");
  assert.equal(starts, 0);
  await input.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("PiStudio Quick Chat"));
  await page.setViewportSize({ width: 500, height: 654 });
  await page.locator(".quick-session.expanded").waitFor();
  await panel.getByText("你好", { exact: true }).waitFor();
  assert.equal(starts, 1);
  assert.equal(await panel.locator("header strong").innerText(), "PiStudio");
  const actions = await panel.locator("header button").evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect().left));
  assert.equal(actions.length, 2);
  assert.ok(actions[1] - actions[0] <= 40 && actions[0] > 350);
  assert.match(await panel.locator("header strong").evaluate(el => getComputedStyle(el, "::before").backgroundImage), /icons\/icon\.svg/);
  await page.mouse.click(8, 15);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await page.title(), "PiStudio Quick Chat");
  assert.ok(await panel.locator("header[data-tauri-drag-region]").count());
  assert.equal(await panel.locator("button[data-tauri-drag-region]").count(), 0);
  const newChat = panel.getByRole("button", { name: "新建临时会话" });
  await newChat.hover();
  assert.equal(await newChat.evaluate(el => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
  assert.equal(await panel.locator("header button").count(), 2);
  assert.equal(await page.title(), "PiStudio Quick Chat");
  const mainWindow = await page.context().newPage();
  await mainWindow.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return;
      document.documentElement.setAttribute("data-pistudio", "macos");
      observer.disconnect();
    }).observe(document, { childList: true });
  });
  await mainWindow.route("**/api/**/quick-test**", route => route.fulfill({ status: 404, json: {} }));
  await mainWindow.goto(`${base}/?cwd=${encodeURIComponent(process.cwd())}`, { waitUntil: "domcontentloaded" });
  await mainWindow.locator(".workspace-stage .chat-input-textarea").first().waitFor();
  await mainWindow.waitForResponse(response => response.url().includes("/api/agent/running"));
  await panel.getByRole("button", { name: "在主窗口打开" }).click();
  await mainWindow.waitForFunction(() => location.search === "?session=quick-test", null, { timeout: 5000 });
  await mainWindow.close();
  assert.equal(await page.title(), "PiStudio Quick Main");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await panel.getByRole("button", { name: "新建临时会话" }).click();
  await page.waitForFunction(() => document.title === "PiStudio Quick Draft");
  assert.equal(await input.inputValue(), "");
  assert.equal(starts, 1);
} finally {
  await browser.close();
}
