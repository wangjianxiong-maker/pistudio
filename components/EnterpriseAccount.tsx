"use client";

import { useCallback, useEffect, useState } from "react";

interface UnitUser {
  username: string;
  displayName?: string;
  departmentName?: string;
  email?: string;
}

interface UnitStatus {
  authenticated: boolean;
  adminOrigin: string;
  user?: UnitUser;
  models?: Array<{ id: string; name: string; modelId: string; providerId: string }>;
  syncedAt?: string;
}

export function EnterpriseAccount({ onSessionReloaded }: { onSessionReloaded?: () => void }) {
  const [status, setStatus] = useState<UnitStatus | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"login" | "logout" | "sync" | "origin" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [originOpen, setOriginOpen] = useState(false);
  const [originDraft, setOriginDraft] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/enterprise/identity", { cache: "no-store" });
      const data = await response.json() as UnitStatus & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setStatus(data);
      setOriginDraft(data.adminOrigin || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setBusy("login");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "login",
          username: username.trim(),
          password,
          ...(originDraft.trim() ? { adminOrigin: originDraft.trim() } : {}),
        }),
      });
      const data = await response.json() as UnitStatus & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setStatus(data);
      setPassword("");
      setNotice(`已登录${data.user?.displayName || data.user?.username ? `：${data.user?.displayName || data.user?.username}` : ""}，已切换单位模型`);
      onSessionReloaded?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const logout = async () => {
    setBusy("logout");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setNotice("已退出单位账号，恢复使用自己的模型");
      await load();
      onSessionReloaded?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const sync = async () => {
    setBusy("sync");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      });
      const data = await response.json() as UnitStatus & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setStatus(data);
      setNotice("已同步单位模型");
      onSessionReloaded?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  const saveOrigin = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy("origin");
    setError(null);
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_origin", adminOrigin: originDraft }),
      });
      const data = await response.json() as { adminOrigin?: string; error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setStatus((current) => (current ? { ...current, adminOrigin: data.adminOrigin ?? current.adminOrigin } : current));
      setOriginOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="enterprise-account">
      <h3 className="enterprise-account-heading">单位账号</h3>
      <div className="enterprise-account-card">
        {status?.authenticated ? (
          <div className="enterprise-account-row">
            <div className="enterprise-account-info">
              <div className="enterprise-account-name">
                {status.user?.displayName || status.user?.username || "已登录"}
                {status.user?.departmentName ? <span> · {status.user.departmentName}</span> : null}
              </div>
              <div className="enterprise-account-meta">
                {status.models && status.models.length > 0
                  ? `单位模型 ${status.models.length} 个 · ${status.adminOrigin}`
                  : `已连接单位后台 · ${status.adminOrigin}`}
              </div>
            </div>
            <div className="enterprise-account-actions">
              <button type="button" className="enterprise-account-btn" disabled={busy !== null} onClick={() => void sync()}>
                {busy === "sync" ? "同步中…" : "同步单位模型"}
              </button>
              <button type="button" className="enterprise-account-btn" disabled={busy !== null} onClick={() => void logout()}>
                {busy === "logout" ? "退出中…" : "退出登录"}
              </button>
            </div>
          </div>
        ) : (
          <form className="enterprise-account-form" onSubmit={(event) => void login(event)}>
            <div className="enterprise-account-headline">
              <div>
                <div className="enterprise-account-name">登录后使用单位模型</div>
                <div className="enterprise-account-meta">未登录时继续使用你自己配置的模型 · {status?.adminOrigin}</div>
              </div>
              <button
                type="button"
                className="enterprise-account-btn"
                disabled={busy !== null}
                onClick={() => {
                  setError(null);
                  setOriginDraft(status?.adminOrigin || originDraft);
                  setOriginOpen((open) => !open);
                }}
              >
                后台地址
              </button>
            </div>
            {originOpen && (
              <div className="enterprise-account-origin">
                <input
                  type="url"
                  className="enterprise-account-input"
                  placeholder="http://host:port"
                  aria-label="单位后台地址"
                  value={originDraft}
                  onChange={(event) => setOriginDraft(event.target.value)}
                />
                <button type="button" className="enterprise-account-btn" disabled={busy !== null} onClick={(event) => void saveOrigin(event)}>
                  {busy === "origin" ? "保存中…" : "保存地址"}
                </button>
              </div>
            )}
            <div className="enterprise-account-fields">
              <input
                className="enterprise-account-input"
                type="text"
                name="username"
                autoComplete="username"
                placeholder="用户名 / 手机号 / 邮箱"
                aria-label="用户名"
                value={username}
                disabled={busy !== null}
                onChange={(event) => setUsername(event.target.value)}
              />
              <input
                className="enterprise-account-input"
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="密码"
                aria-label="密码"
                value={password}
                disabled={busy !== null}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button type="submit" className="enterprise-account-btn is-primary" disabled={busy !== null || !username.trim() || !password}>
                {busy === "login" ? "登录中…" : "登录"}
              </button>
            </div>
          </form>
        )}
        {notice && <div className="enterprise-account-notice" role="status">{notice}</div>}
        {error && <div className="enterprise-account-error" role="alert">{error}</div>}
      </div>
    </section>
  );
}
