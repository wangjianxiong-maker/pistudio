import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { BrowserControl, type BrowserArgs } from "./browser-control";

export class BrowserSession {
  readonly control = new BrowserControl();
  readonly key = randomUUID();
  private pending?: { ticket: string; expires: number };
  private turn?: AbortController;
  private queue = Promise.resolve();
  private viewQueue = Promise.resolve();
  private manual = false;
  private manualOnly = false;
  private disposed = false;
  private opened = false;
  private refresh = false;
  private resume?: () => void;
  private idle?: NodeJS.Timeout;
  constructor(
    readonly allowed: () => boolean,
    private readonly onIdle?: () => void,
  ) {}
  get closed() {
    return this.disposed;
  }

  issue() {
    if (!this.allowed() || this.disposed || this.turn)
      throw new Error("请在空闲的主会话启用浏览器操作");
    const ticket = randomUUID();
    this.pending = { ticket, expires: Date.now() + 60000 };
    this.touch();
    return { ticket, key: this.key };
  }
  /** Open the browser directly for the user (no model turn, local panel only). */
  openManual() {
    if (!this.allowed() || this.disposed) throw new Error("请在空闲的主会话启用浏览器操作");
    if (this.turn) throw new Error("当前会话正在运行，请等待结束后再打开内置浏览器");
    if (this.opened) return { key: this.key, manualOnly: this.manualOnly };
    this.opened = true;
    this.manual = true;
    this.manualOnly = true;
    this.touch();
    return { key: this.key, manualOnly: true };
  }
  begin(ticket: unknown) {
    if (
      !this.pending ||
      ticket !== this.pending.ticket ||
      Date.now() >= this.pending.expires ||
      !this.allowed() ||
      this.disposed
    )
      return false;
    this.pending = undefined;
    this.turn = new AbortController();
    this.refresh = false;
    this.manualOnly = false;
    this.manual = false;
    this.opened = true;
    this.touch();
    return true;
  }
  private touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.onIdle) this.onIdle();
      else void this.close();
    }, 15 * 60_000);
    this.idle.unref();
  }
  private serial<T>(run: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      if (this.disposed || !this.opened || !this.allowed())
        throw new Error("浏览器已关闭或插件已停用");
      this.touch();
      return run();
    });
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  end() {
    this.turn?.abort();
    this.turn = undefined;
    this.resume?.();
  }
  async close() {
    this.end();
    this.disposed = true;
    clearTimeout(this.idle);
    await this.queue;
    await this.control.close();
  }
  async model(args: BrowserArgs, cancel?: AbortSignal) {
    if (!this.turn) throw new Error("请从加号选择浏览器操作并发送任务");
    const signal = cancel
      ? AbortSignal.any([this.turn.signal, cancel])
      : this.turn.signal;
    while (true) {
      signal.throwIfAborted();
      if (this.manual) {
        await new Promise<void>((resolve) => {
          const done = () => {
            this.resume = undefined;
            signal.removeEventListener("abort", done);
            resolve();
          };
          this.resume = done;
          signal.addEventListener("abort", done, { once: true });
        });
      }
      const result = await this.serial(async () => {
        signal.throwIfAborted();
        if (this.manual) return;
        if (this.refresh) {
          this.refresh = false;
          const current = await this.control.execute(
            { action: "snapshot" },
            signal,
          );
          return {
            ...current,
            data: {
              ...current.data,
              note: "用户已交还控制。原操作未执行，请根据新页面决定下一步。",
            },
          };
        }
        const value = await this.control.execute(args, signal);
        if (args.action === "closeAll") this.opened = false;
        signal.throwIfAborted();
        return value;
      });
      if (result) return result;
    }
  }
  panel(
    args: BrowserArgs & {
      since?: number;
      epoch?: number;
      x?: number;
      y?: number;
      target?: number;
      width?: number;
      height?: number;
    },
  ) {
    if (args.action === "view") {
      if (!this.disposed && this.opened && this.allowed()) {
        const cached = this.control.liveFrame(args.since ?? -1);
        if (cached) {
          this.touch();
          return Promise.resolve({ ...cached, manual: this.manual });
        }
      }
      // Viewing must not wait behind an AI action (such as a long page wait).
      // Read-only views share their own queue; edits and control still belong
      // to the model/manual operation queue below.
      const result = this.viewQueue.then(async () => {
        if (this.disposed || !this.opened || !this.allowed())
          throw new Error("浏览器已关闭或插件已停用");
        this.touch();
        return {
          ...(await this.control.view(args.since ?? -1)),
          manual: this.manual,
        };
      });
      this.viewQueue = result.then(
        () => {},
        () => {},
      );
      return result;
    }
    // Stop starting a new model action as soon as the human asks for the
    // page. In-flight browser work still finishes before `take` returns.
    if (args.action === "take") this.manual = true;
    return this.serial(async () => {
      if (args.action === "resize") {
        await this.control.resize(args.width ?? 0, args.height ?? 0);
      } else if (args.action === "take" || args.action === "give") {
        this.manual = args.action === "take";
        this.control.invalidate();
        if (!this.manual) {
          this.refresh = true;
          this.resume?.();
        }
      } else if (args.action !== "view") {
        if (!this.manual) throw new Error("请先接管浏览器");
        if (["pointer", "wheel", "insert", "key"].includes(args.action))
          await this.control.input(args);
        else if (
          [
            "open",
            "switch",
            "close",
            "goto",
            "back",
            "forward",
            "reload",
          ].includes(args.action)
        ) {
          const current = await this.control.view(-1);
          if (args.epoch !== current.epoch || args.tab !== current.tab)
            throw new Error("页面已经变化");
          if (args.url !== undefined && typeof args.url !== "string")
            throw new Error("网址格式无效");
          await this.control.execute({
            action: args.action,
            url: args.url,
            tab: args.target,
          });
        } else throw new Error("不支持的操作");
      }
      return {
        ...(await this.control.view(args.since ?? -1)),
        manual: this.manual,
        manualOnly: this.manualOnly,
      };
    });
  }
}

function createBrowserHub() {
  const sessions = new Map<string, BrowserSession>();
  return {
    sessions,
    ticket: new AsyncLocalStorage<unknown>(),
    remove(id: string, expected?: BrowserSession) {
      const current = sessions.get(id);
      if (current && (!expected || expected === current)) {
        sessions.delete(id);
        void current.close();
      }
    },
  };
}
const shared = globalThis as typeof globalThis & {
  piBrowserHub?: ReturnType<typeof createBrowserHub>;
};
export const browserHub = (shared.piBrowserHub ??= createBrowserHub());
