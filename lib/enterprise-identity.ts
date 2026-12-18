import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { readModelsConfig, writeModelsConfig } from "./models-config-store";
import { invalidateModelsCache } from "./models-cache";

/**
 * Unit account (iWork / UWork admin backend) login and model provisioning.
 * The address is the one configured in iWork (optionally the same
 * `unit-admin-origin.txt`), login is username/password with a session cookie,
 * and the server returns the company models proxied through its model gateway.
 */

const DEFAULT_ADMIN_ORIGIN = "http://127.0.0.1:5174";
const OWNED_PROVIDER_PREFIX = "unit-";

export interface UnitAccountModel {
  id: string;
  name: string;
  modelId: string;
  token: string;
  providerId: string;
}

export interface UnitAccountUser {
  username: string;
  displayName?: string;
  avatarUrl?: string;
  departmentName?: string;
  phone?: string;
  email?: string;
}

interface UnitStore {
  adminOrigin: string;
  cookie: string;
  user: UnitAccountUser;
  models: Array<{ id: string; name: string; modelId: string; token: string; providerId: string }>;
  syncedAt: string;
}

export function unitStorePath(): string {
  return join(getAgentDir(), "unit-account.json");
}

function normalizeOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== "/") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function originFromUworkFile(): string | null {
  const candidates = [
    join(homedir(), "Library", "Application Support", "UWork", "unit-admin-origin.txt"),
    join(homedir(), "Library", "Application Support", "iWork", "unit-admin-origin.txt"),
  ];
  for (const file of candidates) {
    try {
      const origin = normalizeOrigin(readFileSync(file, "utf8"));
      if (origin) return origin;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export function defaultUnitAdminOrigin(): string {
  return normalizeOrigin(process.env.PI_UNIT_ADMIN_URL)
    ?? normalizeOrigin(process.env.UWORK_ADMIN_URL)
    ?? originFromUworkFile()
    ?? DEFAULT_ADMIN_ORIGIN;
}

function readStore(): UnitStore | null {
  try {
    const parsed = JSON.parse(readFileSync(unitStorePath(), "utf8")) as Partial<UnitStore>;
    if (!parsed || typeof parsed !== "object") return null;
    const adminOrigin = normalizeOrigin(parsed.adminOrigin) ?? defaultUnitAdminOrigin();
    return {
      adminOrigin,
      cookie: typeof parsed.cookie === "string" ? parsed.cookie : "",
      user: parsed.user && typeof parsed.user === "object" ? parsed.user as UnitAccountUser : { username: "" },
      models: Array.isArray(parsed.models) ? parsed.models : [],
      syncedAt: typeof parsed.syncedAt === "string" ? parsed.syncedAt : "",
    };
  } catch {
    return null;
  }
}

function writeStore(store: UnitStore): void {
  writeFileSync(unitStorePath(), JSON.stringify(store, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
}

function removeStore(): void {
  try {
    if (existsSync(unitStorePath())) unlinkSync(unitStorePath());
  } catch {
    // ignore
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text.trim()) return undefined as T;
  return JSON.parse(text) as T;
}

function cookieFromSetCookie(value: string | null): string {
  const match = value?.match(/(?:^|,\s*)ccsc_session=([^;]+)/u);
  return match?.[1] ? `ccsc_session=${match[1]}` : "";
}

async function unitRequest(
  origin: string,
  path: string,
  cookie: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  return fetch(new URL(path, `${origin}/`).href, {
    ...init,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
}

function unitProviderId(id: string): string {
  return `${OWNED_PROVIDER_PREFIX}${id.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
}

async function readUnitModels(origin: string, cookie: string): Promise<UnitAccountModel[]> {
  const response = await unitRequest(origin, "/api/models/runtime", cookie);
  if (!response.ok) throw new Error(`读取单位模型失败（HTTP ${response.status}）`);
  const models = await readJson<Array<{ id?: unknown; name?: unknown; modelId?: unknown; token?: unknown }>>(response);
  if (!Array.isArray(models)) return [];
  return models.flatMap((model) => {
    const id = model.id !== undefined ? String(model.id) : "";
    const modelId = typeof model.modelId === "string" ? model.modelId : "";
    const token = typeof model.token === "string" ? model.token : "";
    if (!id || !modelId || !token) return [];
    return [{
      id,
      name: typeof model.name === "string" && model.name.trim() ? model.name.trim() : modelId,
      modelId,
      token,
      providerId: unitProviderId(id),
    }];
  });
}

async function readUnitUser(origin: string, cookie: string): Promise<UnitAccountUser | null> {
  const response = await unitRequest(origin, "/api/me", cookie);
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`读取单位账号失败（HTTP ${response.status}）`);
  const data = await readJson<Partial<UnitAccountUser>>(response);
  if (!data || typeof data.username !== "string") return null;
  return {
    username: data.username,
    displayName: typeof data.displayName === "string" ? data.displayName : undefined,
    avatarUrl: typeof data.avatarUrl === "string" ? data.avatarUrl : undefined,
    departmentName: typeof data.departmentName === "string" ? data.departmentName : undefined,
    phone: typeof data.phone === "string" ? data.phone : undefined,
    email: typeof data.email === "string" ? data.email : undefined,
  };
}

function writeUnitProviders(origin: string, models: UnitAccountModel[]): void {
  const config = readModelsConfig();
  const providers = config.providers && typeof config.providers === "object" && !Array.isArray(config.providers)
    ? { ...(config.providers as Record<string, unknown>) }
    : {};
  for (const key of Object.keys(providers)) {
    if (key.startsWith(OWNED_PROVIDER_PREFIX)) delete providers[key];
  }
  for (const model of models) {
    providers[model.providerId] = {
      name: model.name,
      api: "openai-completions",
      baseUrl: `${origin}/api/model-gateway/${encodeURIComponent(model.id)}/v1`,
      apiKey: model.token,
      models: [{ id: model.modelId, name: model.name }],
    };
  }
  writeModelsConfig({ ...config, providers });
  invalidateModelsCache();
}

function removeUnitProviders(): void {
  try {
    const config = readModelsConfig();
    if (config.providers && typeof config.providers === "object" && !Array.isArray(config.providers)) {
      const providers = { ...(config.providers as Record<string, unknown>) };
      let changed = false;
      for (const key of Object.keys(providers)) {
        if (key.startsWith(OWNED_PROVIDER_PREFIX)) {
          delete providers[key];
          changed = true;
        }
      }
      if (changed) writeModelsConfig({ ...config, providers });
    }
  } catch {
    // Leave an unreadable models.json untouched.
  }
  invalidateModelsCache();
}

export async function saveUnitAdminOrigin(raw: string): Promise<string> {
  const origin = normalizeOrigin(raw);
  if (!origin) throw new Error("请输入完整的 HTTP 或 HTTPS 后台地址，仅包含主机和端口");
  const store = readStore();
  writeStore({
    adminOrigin: origin,
    cookie: store?.adminOrigin === origin ? store.cookie : "",
    user: store?.adminOrigin === origin ? store.user : { username: "" },
    models: store?.adminOrigin === origin ? store.models : [],
    syncedAt: store?.adminOrigin === origin ? store.syncedAt : "",
  });
  return origin;
}

export async function loginUnitAccount(input: {
  username: string;
  password: string;
  adminOrigin?: string;
}): Promise<UnitStatus> {
  const origin = input.adminOrigin ? normalizeOrigin(input.adminOrigin) : null;
  if (input.adminOrigin && !origin) throw new Error("请输入完整的 HTTP 或 HTTPS 后台地址，仅包含主机和端口");
  const store = readStore();
  const adminOrigin = origin ?? store?.adminOrigin ?? defaultUnitAdminOrigin();
  const response = await unitRequest(adminOrigin, "/api/login", "", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: input.username, password: input.password }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || "单位后台登录失败");
  }
  const cookie = cookieFromSetCookie(response.headers.get("set-cookie"));
  if (!cookie) throw new Error("单位后台未返回登录会话");
  const [user, models] = await Promise.all([
    readUnitUser(adminOrigin, cookie),
    readUnitModels(adminOrigin, cookie),
  ]);
  if (!user) throw new Error("单位账号未返回用户信息");
  writeUnitProviders(adminOrigin, models);
  const next: UnitStore = {
    adminOrigin,
    cookie,
    user,
    models,
    syncedAt: new Date().toISOString(),
  };
  writeStore(next);
  return {
    authenticated: true,
    adminOrigin,
    user,
    models: models.map((model) => ({ id: model.id, name: model.name, modelId: model.modelId, providerId: model.providerId })),
    syncedAt: next.syncedAt,
  };
}

export async function syncUnitAccount(): Promise<UnitStatus> {
  const store = readStore();
  if (!store?.cookie) throw new Error("请先登录单位账号");
  const [user, models] = await Promise.all([
    readUnitUser(store.adminOrigin, store.cookie),
    readUnitModels(store.adminOrigin, store.cookie),
  ]);
  if (!user) {
    removeStore();
    removeUnitProviders();
    throw new Error("单位登录已失效，请重新登录");
  }
  writeUnitProviders(store.adminOrigin, models);
  const next: UnitStore = {
    ...store,
    user,
    models,
    syncedAt: new Date().toISOString(),
  };
  writeStore(next);
  return {
    authenticated: true,
    adminOrigin: next.adminOrigin,
    user,
    models: models.map((model) => ({ id: model.id, name: model.name, modelId: model.modelId, providerId: model.providerId })),
    syncedAt: next.syncedAt,
  };
}

export async function logoutUnitAccount(): Promise<void> {
  const store = readStore();
  if (store?.cookie) {
    try {
      await unitRequest(store.adminOrigin, "/api/logout", store.cookie, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    } catch {
      // Log out locally even when the server is unreachable.
    }
  }
  removeStore();
  removeUnitProviders();
}

export interface UnitStatus {
  authenticated: boolean;
  adminOrigin: string;
  user?: UnitAccountUser;
  models?: Array<{ id: string; name: string; modelId: string; providerId: string }>;
  syncedAt?: string;
}

export async function unitAccountStatus(): Promise<UnitStatus> {
  const store = readStore();
  const adminOrigin = store?.adminOrigin ?? defaultUnitAdminOrigin();
  if (!store?.cookie) return { authenticated: false, adminOrigin };
  try {
    const user = await readUnitUser(adminOrigin, store.cookie);
    if (!user) {
      writeStore({ ...store, cookie: "", user: { username: "" }, models: [], syncedAt: "" });
      removeUnitProviders();
      return { authenticated: false, adminOrigin };
    }
    const models = store.models.length > 0 ? store.models : await readUnitModels(adminOrigin, store.cookie);
    if (models.length !== store.models.length || !store.syncedAt) {
      writeStore({ ...store, user, models, syncedAt: store.syncedAt || new Date().toISOString() });
      writeUnitProviders(adminOrigin, models);
    }
    return {
      authenticated: true,
      adminOrigin,
      user,
      models: models.map((model) => ({ id: model.id, name: model.name, modelId: model.modelId, providerId: model.providerId })),
      syncedAt: store.syncedAt,
    };
  } catch {
    return {
      authenticated: Boolean(store.cookie),
      adminOrigin,
      user: store.user,
      models: store.models.map((model) => ({ id: model.id, name: model.name, modelId: model.modelId, providerId: model.providerId })),
      syncedAt: store.syncedAt,
    };
  }
}

export function unitManagedDefault(): { provider: string; modelId: string } | null {
  const store = readStore();
  const first = store?.cookie ? store.models[0] : undefined;
  if (!first) return null;
  return { provider: first.providerId, modelId: first.modelId };
}
