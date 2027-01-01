import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";

export type Packet = Record<string, unknown>;
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
type Pending = {
  message: Packet;
  sent: boolean;
  finish: (value?: Packet, reason?: string) => void;
};
type Grant = {
  session: string;
  id: string;
  ticket: string;
  ready: boolean;
  expires: number;
  started: boolean;
  allowed: () => boolean;
};

// One helper per transport, one controlling turn per helper. No retry queue.
export class ControlDevice {
  private lastSeen = 0;
  private pending?: Pending;
  private wake?: () => void;
  private grant?: Grant;
  private stopRequested = false;
  private closed = false;
  private name = "";
  private compatible = false;
  private ax = false;
  private screen = false;
  constructor(
    readonly proofHash: string,
    readonly remote: boolean,
  ) {}
  get online() {
    return !this.closed && Date.now() - this.lastSeen < 10000;
  }
  status(session: string) {
    this.check();
    return {
      online: this.online,
      remote: this.remote,
      name: this.name,
      ax: this.ax,
      screen: this.screen,
      compatible: this.compatible,
      authorized: this.grant?.session === session && this.grant.ready,
      busy: !!this.grant && this.grant.session !== session,
    };
  }
  private check() {
    if (
      this.grant &&
      (Date.now() >= this.grant.expires ||
        !this.grant.allowed() ||
        (!this.online && !this.pending))
    )
      this.stop();
  }
  stop(session?: string) {
    if (session && this.grant?.session !== session) return;
    this.grant = undefined;
    this.stopRequested = true;
    this.pending?.finish(undefined, "电脑控制已停止");
    this.wake?.();
  }
  close() {
    this.closed = true;
    this.stop();
  }
  async poll(body: Packet): Promise<Packet> {
    if (this.closed) return { action: "quit" };
    if (this.wake) throw new Error("重复连接");
    if (this.lastSeen && !this.online && this.grant?.ready) this.stop();
    this.lastSeen = Date.now();
    this.name = typeof body.name === "string" ? body.name.slice(0, 80) : "Mac";
    this.compatible = body.protocol === 2;
    this.ax = body.ax === true;
    this.screen = body.screen === true;
    this.check();
    const pending = this.pending;
    if (
      this.grant?.ready &&
      (!this.compatible ||
        body.lease !== this.grant.id ||
        !this.ax ||
        !this.screen)
    )
      this.stop();
    if (pending?.sent && pending === this.pending) {
      if (pending.message.id !== body.id) this.stop();
      else
        pending.finish(
          body.result as Packet,
          typeof body.error === "string" ? body.error.slice(0, 300) : undefined,
        );
    }
    if (!this.stopRequested && !this.pending)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => this.wake?.(), 1500);
        this.wake = () => {
          clearTimeout(timer);
          this.wake = undefined;
          resolve();
        };
      });
    this.check();
    if (this.closed) return { action: "quit" };
    if (this.stopRequested) {
      this.stopRequested = false;
      return { action: "stop", id: randomUUID() };
    }
    if (!this.pending || this.pending.sent) return {};
    this.pending.sent = true;
    return this.pending.message;
  }
  private request(
    message: Packet,
    timeout: number,
    signal?: AbortSignal,
  ): Promise<Packet> {
    if (!this.online || this.pending || signal?.aborted)
      throw new Error("助手离线或忙碌");
    return new Promise((resolve, reject) => {
      const cancel = () => this.stop();
      const timer = setTimeout(cancel, timeout);
      this.pending = {
        message: { ...message, id: randomUUID() },
        sent: false,
        finish: (value, reason) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancel);
          this.pending = undefined;
          if (reason || !value || typeof value !== "object")
            reject(new Error(reason || "助手无响应"));
          else resolve(value);
        },
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.wake?.();
    });
  }
  permission(kind: string) {
    if (this.grant || !["screen", "ax"].includes(kind))
      throw new Error("请先停止控制");
    return this.request({ action: "permission", kind }, 60000);
  }
  async authorize(
    session: string,
    allowed: () => boolean,
    signal?: AbortSignal,
  ) {
    if (!this.compatible) throw new Error("请更新并重新启动 PiStudio Control");
    if (this.grant || !this.ax || !this.screen || !allowed())
      throw new Error("请检查授权、插件状态和工具权限");
    const grant: Grant = {
      session,
      id: randomUUID(),
      expires: Date.now() + 300000,
      ticket: randomUUID(),
      ready: false,
      started: false,
      allowed,
    };
    this.grant = grant;
    try {
      const result = await this.request(
        { action: "authorize", protocol: 2, session, lease: grant.id },
        60000,
        signal,
      );
      if (this.grant !== grant || !allowed() || result?.authorized !== true)
        throw new Error("授权失效");
      grant.ready = true;
      return grant.ticket;
    } catch (error) {
      if (this.grant === grant) this.stop();
      throw error;
    }
  }
  cancel(session: string, ticket: string) {
    if (this.grant?.ticket === ticket) this.stop(session);
  }
  begin(session: string, selected: boolean, ticket: unknown) {
    this.check();
    if (this.grant?.session !== session || !this.grant.ready) return false;
    if (this.grant.started) {
      this.stop();
      return false;
    }
    if (!selected || ticket !== this.grant.ticket) {
      this.stop();
      return false;
    }
    this.grant.started = true;
    return true;
  }
  async execute(session: string, args: Packet, signal?: AbortSignal) {
    this.check();
    const grant = this.grant;
    if (!grant?.started || grant.session !== session || !this.online)
      throw new Error("请从加号选择电脑控制并发送任务");
    if (
      ![
        "listApps",
        "windows",
        "observe",
        "press",
        "setValue",
        "click",
        "scroll",
        "drag",
        "type",
        "key",
      ].includes(String(args.action))
    )
      throw new Error("操作无效");
    const result = await this.request(
      { ...args, lease: grant.id },
      9000,
      signal,
    );
    if (this.grant !== grant || !grant.allowed()) throw new Error("授权已撤销");
    return result;
  }
}

// Cua Driver owns its macOS permission prompts. PiStudio owns the turn lifetime.
export class CuaTurns {
  private lease?: { session: string; ticket: string; allowed: () => boolean; started: boolean; controller: AbortController; timer: NodeJS.Timeout };
  issue(session: string, allowed: () => boolean) {
    if (this.lease || !allowed()) throw new Error("电脑控制忙碌或未启用");
    const controller = new AbortController();
    const ticket = randomUUID();
    const timer = setTimeout(() => this.stop(session, ticket), 300000);
    timer.unref();
    this.lease = { session, ticket, allowed, started: false, controller, timer };
    return ticket;
  }
  begin(session: string, ticket: unknown) {
    const lease = this.lease;
    if (!lease || lease.session !== session || lease.ticket !== ticket || lease.started || !lease.allowed()) return false;
    lease.started = true;
    return true;
  }
  current(session: string) {
    const lease = this.lease;
    if (lease?.session === session && lease.started && lease.allowed())
      return { ticket: lease.ticket, signal: lease.controller.signal };
  }
  stop(session: string, ticket?: string) {
    const lease = this.lease;
    if (!lease || lease.session !== session || (ticket !== undefined && ticket !== lease.ticket)) return;
    this.lease = undefined;
    clearTimeout(lease.timer);
    lease.controller.abort();
  }
}

export class ControlHub {
  readonly cua = new CuaTurns();
  readonly promptTicket = new AsyncLocalStorage<unknown>();
  local?: ControlDevice;
  remote?: ControlDevice;
  private pairing?: { hash: string; expires: number; attempts: number };
  issueCode() {
    if (this.remote?.online) throw new Error("请先解除当前配对");
    const code = randomBytes(12).toString("base64url");
    this.pairing = {
      hash: digest(code),
      expires: Date.now() + 120000,
      attempts: 0,
    };
    return code;
  }
  pair(code: string, proof: string) {
    const pending = this.pairing;
    if (
      !pending ||
      ++pending.attempts > 5 ||
      pending.expires <= Date.now() ||
      pending.hash !== digest(code) ||
      proof.length < 40
    )
      throw new Error("配对码无效或已过期");
    this.pairing = undefined;
    this.remote?.close();
    this.remote = new ControlDevice(digest(proof), true);
  }
  revoke() {
    this.pairing = undefined;
    this.remote?.close();
    this.remote = undefined;
  }
  stop(session: string) {
    this.cua.stop(session);
    this.local?.stop(session);
    this.remote?.stop(session);
  }
}
const state = globalThis as typeof globalThis & { piControlHub?: ControlHub };
if (state.piControlHub && !state.piControlHub.cua) {
  state.piControlHub.local?.close();
  state.piControlHub.remote?.close();
  state.piControlHub = undefined;
}
export const controlHub = (state.piControlHub ??= new ControlHub());
