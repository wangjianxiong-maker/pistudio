import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { readModelsConfig, writeModelsConfig } from "./models-config-store";
import { invalidateModelsCache } from "./models-cache";

/**
 * Company (UCAS / iWork enterprise) login and gateway provisioning. The auth
 * service is the university's deployed `ucas-proxy`: enterprise WeChat OAuth
 * signs in, then an internal API key opens the company model gateway. Logging
 * out removes the generated provider and leaves the user's own models alone.
 */

export const ENTERPRISE_PROVIDER_ID = "ucas";
const DEFAULT_AUTH_BASE = "https://pivot.ucas.com.cn:23090";

export interface EnterpriseUser {
  id: string;
  orgId: string;
  name: string;
  role?: string;
  email?: string;
  department?: string;
  position?: string;
  monthlyBudgetUsd?: number | null;
}

export interface EnterpriseOrganization {
  id: string;
  name: string;
  slug: string;
}

export interface EnterpriseGateway {
  providerId: string;
  baseUrl: string;
  publicBaseUrl: string;
  internalBaseUrl: string | null;
  keyId: string;
  maskedKey: string;
  models: string[];
  syncedAt: string;
}

interface EnterpriseStore {
  authBaseUrl: string;
  token: string;
  user: EnterpriseUser;
  orgId: string;
  gateway?: EnterpriseGateway;
}

interface PendingLogin {
  secret: string;
  orgId: string;
  expiresAt: number;
}

const pendingLogins: Map<string, PendingLogin> = (() => {
  const store = globalThis as Record<symbol, Map<string, PendingLogin> | undefined>;
  const key = Symbol.for("pistudio:enterprise-login-pending");
  return (store[key] ??= new Map());
})();

export function enterpriseAuthBaseUrl(): string {
  return (process.env.PI_ENTERPRISE_AUTH_URL || DEFAULT_AUTH_BASE).replace(/\/+$/, "");
}

export function enterpriseStorePath(): string {
  return join(getAgentDir(), "enterprise-identity.json");
}

function readStore(): EnterpriseStore | null {
  try {
    const raw = readFileSync(enterpriseStorePath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<EnterpriseStore>;
    if (!parsed || typeof parsed.token !== "string" || !parsed.token || !parsed.user || typeof parsed.user !== "object") return null;
    return parsed as EnterpriseStore;
  } catch {
    return null;
  }
}

function writeStore(store: EnterpriseStore): void {
  const file = enterpriseStorePath();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(store, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
}

function removeStore(): void {
  try {
    const file = enterpriseStorePath();
    if (existsSync(file)) unlinkSync(file);
  } catch {
    // ignore
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function toUser(raw: unknown, fallbackOrgId: string): EnterpriseUser | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const id = data.id !== undefined ? String(data.id) : "";
  const orgId = typeof data.org_id === "string" ? data.org_id : fallbackOrgId;
  const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : "";
  if (!id || !name) return null;
  return {
    id,
    orgId,
    name,
    ...(typeof data.role === "string" ? { role: data.role } : {}),
    ...(typeof data.email === "string" ? { email: data.email } : {}),
    ...(typeof data.department === "string" ? { department: data.department } : {}),
    ...(typeof data.position === "string" ? { position: data.position } : {}),
    monthlyBudgetUsd: typeof data.monthly_budget === "number" ? data.monthly_budget : null,
  };
}

async function authFetch(path: string, token?: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(path, enterpriseAuthBaseUrl()), {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

export async function listEnterpriseOrganizations(): Promise<{
  orgs: EnterpriseOrganization[];
  llmBaseUrl: string;
  llmBaseUrlInternal: string | null;
}> {
  const response = await authFetch("/api/auth/orgs");
  const data = await readJson(response);
  if (!response.ok || !data || typeof data !== "object") {
    throw new Error(`无法读取企业组织列表（HTTP ${response.status}）`);
  }
  const body = data as { orgs?: unknown; llm_base_url?: unknown; llm_base_url_internal?: unknown };
  const orgs = Array.isArray(body.orgs)
    ? body.orgs.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const org = item as Record<string, unknown>;
        const id = org.id !== undefined ? String(org.id) : "";
        if (!id) return [];
        const name = typeof org.name === "string" ? org.name : id;
        const slug = typeof org.slug === "string" ? org.slug : id;
        return [{ id, name, slug }];
      })
    : [];
  return {
    orgs,
    llmBaseUrl: typeof body.llm_base_url === "string" ? body.llm_base_url : "",
    llmBaseUrlInternal: typeof body.llm_base_url_internal === "string" && body.llm_base_url_internal ? body.llm_base_url_internal : null,
  };
}

export async function startEnterpriseLogin(orgId: string): Promise<{ attemptId: string; url: string }> {
  const startResponse = await authFetch("/api/auth/handoff/start", undefined, {
    method: "POST",
    body: JSON.stringify({ org_id: orgId }),
  });
  const started = await readJson(startResponse);
  const record = started && typeof started === "object" ? started as Record<string, unknown> : {};
  const handoffId = typeof record.handoff_id === "string" ? record.handoff_id : "";
  const secret = typeof record.handoff_secret === "string" ? record.handoff_secret : "";
  if (!startResponse.ok || !handoffId || !secret) {
    throw new Error(`发起企业登录失败（HTTP ${startResponse.status}）`);
  }
  pendingLogins.set(handoffId, {
    secret,
    orgId,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  const callback = new URL("/callback", enterpriseAuthBaseUrl());
  callback.searchParams.set("uwork_nonce", handoffId);
  const authorize = new URL("/api/auth/authorize", enterpriseAuthBaseUrl());
  authorize.searchParams.set("redirect_uri", callback.toString());
  authorize.searchParams.set("org_id", orgId);
  const authResponse = await authFetch(authorize.toString());
  const authData = await readJson(authResponse);
  const url = authData && typeof authData === "object" && typeof (authData as { url?: unknown }).url === "string"
    ? (authData as { url: string }).url
    : "";
  if (!authResponse.ok || !url) {
    pendingLogins.delete(handoffId);
    throw new Error(`获取企业登录地址失败（HTTP ${authResponse.status}）`);
  }
  return { attemptId: handoffId, url };
}

function normalizeGatewayBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return /\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

async function probeReachable(url: string): Promise<boolean> {
  try {
    await fetch(url, { method: "GET", signal: AbortSignal.timeout(2500) });
    return true;
  } catch {
    return false;
  }
}

async function endpointsFromOrgs(): Promise<{ publicBaseUrl: string; internalBaseUrl: string | null }> {
  const response = await authFetch("/api/auth/orgs");
  const data = await readJson(response);
  const body = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const publicBaseUrl = typeof body.llm_base_url === "string" ? normalizeGatewayBaseUrl(body.llm_base_url) : "";
  const internalBaseUrl = typeof body.llm_base_url_internal === "string" && body.llm_base_url_internal
    ? normalizeGatewayBaseUrl(body.llm_base_url_internal)
    : null;
  if (!publicBaseUrl) throw new Error("企业网关未返回模型服务地址");
  return { publicBaseUrl, internalBaseUrl };
}

async function provisionGateway(token: string): Promise<EnterpriseGateway> {
  // 1. Reuse an active key or generate one.
  const keysResponse = await authFetch("/api/keys", token);
  const keysData = await readJson(keysResponse);
  const keys = keysData && typeof keysData === "object" && Array.isArray((keysData as { keys?: unknown }).keys)
    ? (keysData as { keys: Array<Record<string, unknown>> }).keys
    : [];
  let keyId = "";
  let maskedKey = "";
  const activeKey = keys.find((item) => String(item.status ?? "").toLowerCase() !== "revoked");
  if (activeKey) {
    keyId = String(activeKey.id ?? "");
    maskedKey = typeof activeKey.masked_key === "string" ? activeKey.masked_key : "";
  }
  let apiKey = "";
  if (keyId) {
    const reveal = await authFetch(`/api/keys/${encodeURIComponent(keyId)}/reveal`, token);
    const revealData = await readJson(reveal);
    apiKey = revealData && typeof revealData === "object" && typeof (revealData as { key?: unknown }).key === "string"
      ? (revealData as { key: string }).key
      : "";
  }
  if (!apiKey) {
    const generated = await authFetch("/api/keys/generate", token, {
      method: "POST",
      body: JSON.stringify({ alias: "PiStudio" }),
    });
    const data = await readJson(generated);
    const rec = data && typeof data === "object" ? data as Record<string, unknown> : {};
    keyId = rec.id !== undefined ? String(rec.id) : "";
    maskedKey = typeof rec.masked_key === "string" ? rec.masked_key : "";
    apiKey = typeof rec.key === "string" ? rec.key : "";
    if (!generated.ok || !apiKey) throw new Error(`生成企业网关密钥失败（HTTP ${generated.status}）`);
  }
  // 2. Choose the reachable gateway endpoint.
  const { publicBaseUrl, internalBaseUrl } = await endpointsFromOrgs();
  let baseUrl = publicBaseUrl;
  if (internalBaseUrl && await probeReachable(`${internalBaseUrl}/models`)) baseUrl = internalBaseUrl;
  // 3. Read the company model list (plan models, else all gateway models).
  let models: string[] = [];
  try {
    const plan = await authFetch("/api/usage/models", token);
    const planData = await readJson(plan);
    if (plan.ok && planData && typeof planData === "object") {
      const record = planData as { models?: unknown; unrestricted?: unknown };
      if (Array.isArray(record.models)) {
        models = record.models.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
      }
      if (models.length === 0 && record.unrestricted) {
        const list = await fetch(`${baseUrl}/models`, {
          headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(10_000),
        });
        const listData = await readJson(list);
        const data = listData && typeof listData === "object" && Array.isArray((listData as { data?: unknown }).data)
          ? (listData as { data: Array<{ id?: unknown }> }).data
          : [];
        models = data
          .map((item) => (typeof item.id === "string" ? item.id.trim() : ""))
          .filter(Boolean);
      }
    }
  } catch {
    // The endpoint list below may still work.
  }
  if (models.length === 0) {
    try {
      const list = await fetch(`${baseUrl}/models`, {
        headers: { Accept: "application/json", Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(10_000),
      });
      const listData = await readJson(list);
      const data = listData && typeof listData === "object" && Array.isArray((listData as { data?: unknown }).data)
        ? (listData as { data: Array<{ id?: unknown }> }).data
        : [];
      models = data.map((item) => (typeof item.id === "string" ? item.id.trim() : "")).filter(Boolean);
    } catch {
      // handled by the empty-model refusal below
    }
  }
  models = [...new Set(models)];
  if (models.length === 0) throw new Error("企业网关没有可用模型");
  // 4. Write the UCAS provider into models.json (single managed entry).
  const config = readModelsConfig();
  const providers = config.providers && typeof config.providers === "object" && !Array.isArray(config.providers)
    ? { ...(config.providers as Record<string, unknown>) }
    : {};
  providers[ENTERPRISE_PROVIDER_ID] = {
    name: "单位模型（UCAS）",
    api: "openai-completions",
    baseUrl,
    apiKey,
    models: models.map((id) => ({ id, name: id })),
  };
  writeModelsConfig({ ...config, providers });
  return {
    providerId: ENTERPRISE_PROVIDER_ID,
    baseUrl,
    publicBaseUrl,
    internalBaseUrl,
    keyId,
    maskedKey,
    models,
    syncedAt: new Date().toISOString(),
  };
}

export async function pollEnterpriseLogin(attemptId: string): Promise<{
  status: "pending" | "authenticated" | "expired";
  user?: EnterpriseUser;
  gateway?: EnterpriseGateway;
}> {
  const pending = pendingLogins.get(attemptId);
  if (!pending) return { status: "expired" };
  if (pending.expiresAt <= Date.now()) {
    pendingLogins.delete(attemptId);
    return { status: "expired" };
  }
  const response = await authFetch("/api/auth/handoff/claim", undefined, {
    method: "POST",
    body: JSON.stringify({ handoff_id: attemptId, handoff_secret: pending.secret }),
  });
  if (response.status === 202) return { status: "pending" };
  if (!response.ok) {
    pendingLogins.delete(attemptId);
    return { status: "expired" };
  }
  const data = await readJson(response);
  const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const token = typeof record.token === "string" ? record.token : "";
  const user = toUser(record.user, pending.orgId);
  if (!token || !user || user.orgId !== pending.orgId) {
    pendingLogins.delete(attemptId);
    return { status: "expired" };
  }
  pendingLogins.delete(attemptId);
  const store: EnterpriseStore = {
    authBaseUrl: enterpriseAuthBaseUrl(),
    token,
    user,
    orgId: pending.orgId,
  };
  const gateway = await provisionGateway(token).catch(() => undefined);
  if (gateway) store.gateway = gateway;
  writeStore(store);
  invalidateModelsCache();
  return { status: "authenticated", user, ...(gateway ? { gateway } : {}) };
}

export async function refreshEnterpriseSession(): Promise<EnterpriseStore | null> {
  const store = readStore();
  if (!store) return null;
  try {
    const response = await authFetch("/api/auth/refresh", store.token, { method: "POST" });
    if (response.status === 401 || response.status === 403) {
      removeStore();
      return null;
    }
    if (!response.ok) return store;
    const data = await readJson(response);
    const record = data && typeof data === "object" ? data as Record<string, unknown> : {};
    const token = typeof record.token === "string" && record.token ? record.token : store.token;
    const user = toUser(record.user, store.orgId) ?? store.user;
    const next: EnterpriseStore = { ...store, token, user };
    if (!next.gateway) {
      const gateway = await provisionGateway(token).catch(() => undefined);
      if (gateway) next.gateway = gateway;
    }
    if (next.token !== store.token || JSON.stringify(next.user) !== JSON.stringify(store.user) || next.gateway) {
      writeStore(next);
    }
    return next;
  } catch {
    return store;
  }
}

export async function syncEnterpriseGateway(): Promise<EnterpriseGateway | null> {
  const store = await refreshEnterpriseSession() ?? readStore();
  if (!store) throw new Error("请先登录企业账号");
  const gateway = await provisionGateway(store.token);
  writeStore({ ...store, gateway });
  invalidateModelsCache();
  return gateway;
}

export function logoutEnterprise(): void {
  removeStore();
  try {
    const config = readModelsConfig();
    if (config.providers && typeof config.providers === "object" && !Array.isArray(config.providers)) {
      const providers = { ...(config.providers as Record<string, unknown>) };
      if (Object.hasOwn(providers, ENTERPRISE_PROVIDER_ID)) {
        delete providers[ENTERPRISE_PROVIDER_ID];
        writeModelsConfig({ ...config, providers });
      }
    }
  } catch {
    // A models.json that cannot be read is left untouched.
  }
  invalidateModelsCache();
}

export function enterpriseStatusCached(): {
  authenticated: boolean;
  authBaseUrl: string;
  user?: EnterpriseUser;
  gateway?: EnterpriseGateway;
} {
  const store = readStore();
  if (!store) return { authenticated: false, authBaseUrl: enterpriseAuthBaseUrl() };
  return {
    authenticated: true,
    authBaseUrl: store.authBaseUrl || enterpriseAuthBaseUrl(),
    user: store.user,
    ...(store.gateway ? { gateway: store.gateway } : {}),
  };
}

export function enterpriseManagedDefault(): { provider: string; modelId: string } | null {
  const store = readStore();
  const modelId = store?.gateway?.models?.[0];
  if (!store?.token || !modelId) return null;
  return { provider: ENTERPRISE_PROVIDER_ID, modelId };
}

export async function enterpriseStatus(): Promise<{
  authenticated: boolean;
  authBaseUrl: string;
  user?: EnterpriseUser;
  gateway?: EnterpriseGateway;
  orgs?: EnterpriseOrganization[];
}> {
  const orgs = await listEnterpriseOrganizations().then((result) => result.orgs).catch(() => undefined);
  const store = await refreshEnterpriseSession();
  const base = (store?.authBaseUrl || enterpriseAuthBaseUrl());
  return {
    authenticated: Boolean(store),
    authBaseUrl: base,
    ...(store ? { user: store.user, ...(store.gateway ? { gateway: store.gateway } : {}) } : {}),
    ...(orgs ? { orgs } : {}),
  };
}
