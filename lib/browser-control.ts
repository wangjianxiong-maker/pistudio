import {
  chromium,
  type BrowserContext,
  type Frame,
  type Page,
} from "playwright-core";
import type { CDPSession } from "playwright-core";
import { join } from "node:path";

export type BrowserArgs = {
  action: string;
  url?: string;
  ref?: string;
  text?: string;
  key?: string;
  tab?: number;
  ms?: number;
  delta?: number;
  option?: string;
};
type Ref = { frame: Frame; selector: string };

const browserScript = ({
  prefix,
  limit,
}: {
  prefix: string;
  limit: number;
}) => {
  const found: Array<Record<string, unknown>> = [];
  const selector =
    'a[href],button,input,textarea,select,summary,[contenteditable="true"],[contenteditable=""],[role="button"],[role="link"],[role="textbox"],[role="searchbox"],[role="combobox"],[role="checkbox"],[role="radio"],[role="tab"],[role="menuitem"],[role="option"],[onclick]';
  const textOf = (value: unknown, max = 140) =>
    String(value ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  function walk(root: Document | ShadowRoot) {
    for (const old of root.querySelectorAll("[data-pistudio-ref]"))
      old.removeAttribute("data-pistudio-ref");
    for (const el of root.querySelectorAll(selector)) {
      if (found.length >= limit) return;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (
        rect.width < 1 ||
        rect.height < 1 ||
        style.visibility === "hidden" ||
        style.display === "none" ||
        (el as HTMLElement).hidden
      )
        continue;
      const tag = el.tagName.toLowerCase();
      const input = el as HTMLInputElement;
      const type = (input.type || "").toLowerCase();
      if (
        type === "hidden" ||
        type === "password" ||
        /password|one-time-code|cc-/.test(input.autocomplete || "")
      )
        continue;
      const label =
        el.getAttribute("aria-label") ||
        input.labels?.[0]?.innerText ||
        (tag === "input" ? input.placeholder : "") ||
        el.getAttribute("title") ||
        (tag === "input" &&
        ["button", "submit", "checkbox", "radio"].includes(type)
          ? input.value
          : "") ||
        (input as HTMLElement).innerText ||
        input.getAttribute("alt") ||
        input.getAttribute("name") ||
        "";
      if (!label && !["button", "submit", "checkbox", "radio"].includes(type))
        continue;
      const role =
        el.getAttribute("role") ||
        ({
          a: "link",
          button: "button",
          input:
            type === "checkbox"
              ? "checkbox"
              : type === "radio"
                ? "radio"
                : "textbox",
          textarea: "textbox",
          select: "combobox",
          summary: "button",
        }[tag] ??
          "control");
      const ref = `${prefix}e${found.length + 1}`;
      el.setAttribute("data-pistudio-ref", ref);
      const row: Record<string, unknown> = {
        ref,
        role,
        name: textOf(label),
        tag,
      };
      if (tag === "a") row.href = (el as HTMLAnchorElement).href.slice(0, 300);
      if (["input", "textarea", "select"].includes(tag) && type !== "password")
        row.value = textOf(input.value).slice(0, 200);
      if (input.disabled || el.getAttribute("aria-disabled") === "true")
        row.disabled = true;
      if (
        ["checkbox", "radio"].includes(type) ||
        ["checkbox", "radio"].includes(role)
      )
        row.checked = input.checked;
      if (el.getAttribute("aria-expanded"))
        row.expanded = el.getAttribute("aria-expanded");
      found.push(row);
    }
    for (const el of root.querySelectorAll("*"))
      if (el.shadowRoot) walk(el.shadowRoot);
  }
  walk(document);
  return {
    title: document.title,
    url: location.href,
    text: textOf(document.body?.innerText, 7000),
    elements: found,
  };
};

export class BrowserControl {
  private context?: BrowserContext;
  private active?: Page;
  private tabs = new WeakMap<Page, number>();
  private ids = new Map<number, Page>();
  private nextTab = 1;
  private refs = new Map<string, Ref>();
  private generation = 0;

  private size = { width: 1100, height: 780 };
  async resize(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const size = {
      width: Math.max(320, Math.min(2048, Math.round(width))),
      height: Math.max(200, Math.min(1600, Math.round(height))),
    };
    if (size.width === this.size.width && size.height === this.size.height)
      return;
    this.detach();
    this.epoch++;
    this.cursor = undefined;
    this.size = size;
    await Promise.all(
      [...this.ids.values()].map((page) =>
        page.setViewportSize(size).catch(() => {}),
      ),
    );
  }
  private cast?: CDPSession;
  private castPage?: Page;
  private idle?: NodeJS.Timeout;
  private frame = "";
  private revision = 0;
  private epoch = 0;
  private cursor?: { x: number; y: number };
  private detach() {
    clearTimeout(this.idle);
    void this.cast?.detach().catch(() => {});
    this.cast = undefined;
    this.castPage = undefined;
    this.screenInfo = undefined;
    this.frame = "";
    this.revision++;
  }
  async close() {
    this.detach();
    this.ids.clear();
    this.refs.clear();
    const browser = this.context?.browser();
    this.context = undefined;
    this.active = undefined;
    await browser?.close().catch(() => {});
  }
  private opening?: Promise<void>;
  private async page() {
    if (!this.context) {
      if (!this.opening) {
        this.opening = this.openContext().finally(() => {
          this.opening = undefined;
        });
      }
      await this.opening;
    }
    if (!this.context) throw new Error("浏览器启动失败");
    if (!this.active || this.active.isClosed()) {
      this.active =
        this.context.pages().find((p) => !p.isClosed()) ??
        (await this.context.newPage());
      this.remember(this.active);
    }
    return this.active;
  }
  private async openContext() {
    {
      const executablePath =
        process.env.PI_STUDIO_DESKTOP === "1"
          ? process.env.PISTUDIO_CHROMIUM ||
            join(
              process.cwd(),
              "bin",
              "browser-use",
              "chromium",
              process.platform === "win32"
                ? "chrome-headless-shell.exe"
                : "chrome-headless-shell",
            )
          : undefined;
      const browser = await chromium.launch({
        executablePath,
        headless: true,
        chromiumSandbox: true,
      });
      try {
        this.context = await browser.newContext({
          viewport: this.size,
          acceptDownloads: false,
          serviceWorkers: "block",
        });
        // A rendered site must never gain access to the local workbench APIs.
        await this.context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          const local =
            ["localhost", "[::1]", "0.0.0.0", "[::]"].includes(url.hostname) ||
            url.hostname.startsWith("127.") ||
            url.hostname.endsWith(".localhost");
          if (local && ["30141", "30142", process.env.PORT].includes(url.port))
            return route.abort();
          return route.continue();
        });
      } catch (error) {
        await browser.close();
        throw error;
      }
      const context = this.context;
      context.on("close", () => {
        if (this.context !== context) return;
        this.detach();
        this.context = undefined;
        this.active = undefined;
        this.refs.clear();
        this.ids.clear();
      });
      const pages = context.pages();
      for (const p of pages) this.remember(p);
      this.active = pages[pages.length - 1] ?? (await context.newPage());
      this.remember(this.active);
      context.on("dialog", (d) => d.dismiss().catch(() => {}));
      context.on("page", (p) => {
        this.remember(p);
        if (!this.active || this.active.isClosed()) this.active = p;
        else
          void p
            .opener()
            .then((opener) => {
              if (opener && opener === this.active && !p.isClosed()) {
                this.active = p;
                this.invalidate();
              }
            })
            .catch(() => {});
      });
    }
  }
  private remember(page: Page) {
    if (!this.tabs.has(page)) {
      const id = this.nextTab++;
      this.tabs.set(page, id);
      this.ids.set(id, page);
      page.on("close", () => {
        this.ids.delete(id);
        if (page === this.castPage) this.detach();
      });
      page.on("framenavigated", (frame) => {
        if (page === this.active && frame === page.mainFrame()) {
          this.epoch++;
          this.refs.clear();
          this.frame = "";
          this.revision++;
          this.cursor = undefined;
        }
      });
    }
  }
  invalidate() {
    this.refs.clear();
    this.epoch++;
  }
  private screenInfo?: {
    tabs: { id: number; title: string; active: boolean }[];
    updated: number;
  };
  liveFrame(since: number) {
    const page = this.active;
    if (
      !page ||
      page !== this.castPage ||
      !this.cast ||
      !this.screenInfo ||
      Date.now() - this.screenInfo.updated > 600 ||
      this.screenInfo.tabs.length !== this.ids.size
    )
      return;
    return {
      ...this.size,
      tabs: this.screenInfo.tabs,
      url: page.url(),
      epoch: this.epoch,
      tab: this.tabs.get(page),
      revision: this.revision,
      image: since === this.revision ? undefined : this.frame,
      cursor: this.cursor,
    };
  }
  async view(since: number) {
    const page = await this.page();
    if (this.castPage !== page || !this.cast) {
      const viewport = page.viewportSize();
      if (
        viewport?.width !== this.size.width ||
        viewport?.height !== this.size.height
      )
        await page.setViewportSize(this.size);
      this.detach();
      const cast = await page.context().newCDPSession(page);
      this.cast = cast;
      this.castPage = page;
      cast.on("Page.screencastFrame", ({ data, sessionId }) => {
        if (this.cast !== cast) return;
        this.frame = data;
        this.revision++;
        void cast
          .send("Page.screencastFrameAck", { sessionId })
          .catch(() => {});
      });
      try {
        await cast.send("Page.startScreencast", {
          format: "jpeg",
          quality: 74,
          maxWidth: this.size.width,
          maxHeight: this.size.height,
        });
      } catch (error) {
        this.detach();
        throw error;
      }
    }
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.detach(), 3500);
    const tabs = await Promise.all(
      [...this.ids.entries()].map(async ([id, p]) => ({
        id,
        title: await p.title().catch(() => ""),
        active: p === page,
      })),
    );
    this.screenInfo = { tabs, updated: Date.now() };
    return {
      ...this.size,
      tabs,
      url: page.url(),
      epoch: this.epoch,
      tab: this.tabs.get(page),
      revision: this.revision,
      image: since === this.revision ? undefined : this.frame,
      cursor: this.cursor,
    };
  }
  async input(args: BrowserArgs & { x?: number; y?: number; epoch?: number }) {
    const page = await this.page();
    if (args.tab !== this.tabs.get(page) || args.epoch !== this.epoch)
      throw new Error("页面已经变化");
    const { action, x, y, text, key } = args;
    if (action === "pointer" || action === "wheel") {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x! < 0 ||
        y! < 0 ||
        x! >= this.size.width ||
        y! >= this.size.height
      )
        throw new Error("坐标无效");
      if (action === "pointer") await page.mouse.click(x!, y!);
      else {
        await page.mouse.move(x!, y!);
        await page.mouse.wheel(
          0,
          Math.max(-1500, Math.min(1500, Number(args.delta) || 0)),
        );
      }
    } else if (action === "insert" && typeof text === "string")
      await page.keyboard.insertText(text);
    else if (
      action === "key" &&
      typeof key === "string" &&
      /^(Backspace|Enter|Delete|Tab|Escape|Arrow(Up|Down|Left|Right)|Home|End|ControlOrMeta\+a)$/.test(
        key,
      )
    )
      await page.keyboard.press(key);
    else throw new Error("无效输入");
  }
  private async snapshot(page: Page) {
    await page
      .waitForLoadState("domcontentloaded", { timeout: 5000 })
      .catch(() => {});
    await page.waitForTimeout(100).catch(() => {});
    this.refs.clear();
    const generation = ++this.generation;
    const elements: Array<Record<string, unknown>> = [];
    let text = "";
    for (const [frameIndex, frame] of page.frames().entries()) {
      try {
        const data = await frame.evaluate(browserScript, {
          prefix: `s${generation}-f${frameIndex}-`,
          limit: Math.max(0, 100 - elements.length),
        });
        if (frame === page.mainFrame()) text = data.text;
        for (const item of data.elements) {
          const ref = String(item.ref);
          this.refs.set(ref, {
            frame,
            selector: `[data-pistudio-ref="${ref}"]`,
          });
          elements.push(item);
        }
      } catch {}
      if (elements.length >= 100) break;
    }
    return {
      title: await page.title().catch(() => ""),
      url: page.url(),
      text,
      elements,
    };
  }
  private locate(ref: string | undefined) {
    if (!ref) throw new Error("缺少元素 ref，请先 snapshot 获取");
    const hit = this.refs.get(ref);
    if (!hit) throw new Error("ref 已失效，请使用最新 snapshot 的 ref");
    return hit.frame.locator(hit.selector).first();
  }
  async execute(raw: BrowserArgs, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const action = raw.action;
    if (action === "closeAll") {
      await this.close();
      return { data: { closed: true } };
    }
    if (action === "tabs") {
      const page = await this.page();
      const tabs = [];
      for (const p of this.context!.pages().filter((p) => !p.isClosed())) {
        this.remember(p);
        tabs.push({
          tab: this.tabs.get(p),
          active: p === page,
          title: await p.title().catch(() => ""),
          url: p.url(),
        });
      }
      return { data: { tabs } };
    }
    if (action === "open") {
      const first = await this.page();
      const page =
        raw.url && first.url() === "about:blank" && this.ids.size === 1
          ? first
          : await this.context!.newPage();
      this.remember(page);
      this.active = page;
      if (raw.url) await this.navigate(page, raw.url);
      return { data: await this.snapshot(page) };
    }
    if (action === "switch") {
      const page = this.ids.get(raw.tab ?? -1);
      if (!page || page.isClosed()) throw new Error("未找到标签页，请先 tabs");
      this.active = page;
      await page.bringToFront();
      return { data: await this.snapshot(page) };
    }
    const page = await this.page();
    if (action === "snapshot") return { data: await this.snapshot(page) };
    if (action === "close") {
      await page.close();
      this.active = undefined;
      const next = await this.page();
      return { data: await this.snapshot(next) };
    }
    if (action === "goto") {
      if (!raw.url) throw new Error("缺少网址");
      await this.navigate(page, raw.url);
    } else if (action === "back")
      await page.goBack({ waitUntil: "domcontentloaded", timeout: 15000 });
    else if (action === "forward")
      await page.goForward({ waitUntil: "domcontentloaded", timeout: 15000 });
    else if (action === "reload")
      await page.reload({ waitUntil: "domcontentloaded", timeout: 15000 });
    else if (action === "click" || action === "check") {
      const before = this.context!.pages().length;
      const element = this.locate(raw.ref);
      const box = await element.boundingBox({ timeout: 3000 });
      if (box)
        this.cursor = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await element.click({ timeout: 6000 });
      await page.waitForTimeout(250);
      const pages = this.context!.pages().filter((p) => !p.isClosed());
      if (pages.length > before) this.active = pages[pages.length - 1];
    } else if (action === "fill") {
      if (raw.text === undefined) throw new Error("缺少要输入的文字");
      await this.locate(raw.ref).fill(raw.text, { timeout: 6000 });
    } else if (action === "select") {
      if (!raw.option) throw new Error("缺少选项值");
      await this.locate(raw.ref).selectOption(raw.option);
    } else if (action === "press") {
      if (!raw.key) throw new Error("缺少按键名");
      if (raw.ref) await this.locate(raw.ref).press(raw.key);
      else await page.keyboard.press(raw.key);
    } else if (action === "scroll") {
      const delta = Math.max(-5000, Math.min(5000, raw.delta ?? 650));
      await page.mouse
        .move(this.size.width / 2, this.size.height / 2)
        .catch(() => {});
      await page.mouse.wheel(0, delta);
    } else if (action === "wait") {
      await page.waitForTimeout(Math.max(0, Math.min(15000, raw.ms ?? 1000)));
    } else if (action === "screenshot") {
      const data = await page.screenshot({
        type: "jpeg",
        quality: 65,
        mask: page
          .frames()
          .map((frame) =>
            frame.locator(
              "input[type=password],input[autocomplete*=password],input[autocomplete=one-time-code],input[autocomplete^=cc-]",
            ),
          ),
      });
      return {
        data: { title: await page.title(), url: page.url() },
        image: data.toString("base64"),
      };
    } else throw new Error("不支持的操作");
    signal?.throwIfAborted();
    return { data: await this.snapshot(await this.page()) };
  }
  private async navigate(page: Page, value: string) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error("请输入完整网址，例如 https://example.com");
    }
    if (!["http:", "https:"].includes(url.protocol))
      throw new Error("仅支持 http 和 https 页面");
    await page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
  }
}
