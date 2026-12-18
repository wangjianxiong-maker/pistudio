"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface EnterpriseOrg {
  id: string;
  name: string;
  slug: string;
}

interface EnterpriseStatus {
  authenticated: boolean;
  authBaseUrl: string;
  user?: { name: string; orgId: string; department?: string; position?: string };
  gateway?: { models: string[]; baseUrl: string; maskedKey: string };
  orgs?: EnterpriseOrg[];
}

export function EnterpriseAccount({ onSessionReloaded }: { onSessionReloaded?: () => void }) {
  const [status, setStatus] = useState<EnterpriseStatus | null>(null);
  const [orgs, setOrgs] = useState<EnterpriseOrg[]>([]);
  const [orgId, setOrgId] = useState("");
  const [busy, setBusy] = useState<"login" | "logout" | "sync" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waitingUrl, setWaitingUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollDeadline = useRef(0);

  const stopPolling = useCallback(() => {
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = null;
    pollDeadline.current = 0;
    setWaitingUrl(null);
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/enterprise/identity", { cache: "no-store" });
      const data = await response.json() as EnterpriseStatus & { error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setStatus(data);
      if (Array.isArray(data.orgs) && data.orgs.length > 0) {
        setOrgs(data.orgs);
        setOrgId((current) => (
          data.orgs!.some((org) => org.id === current) ? current : data.orgs![0].id
        ));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void load();
    return () => stopPolling();
  }, [load, stopPolling]);

  const poll = useCallback(async (attemptId: string) => {
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login_poll", attemptId }),
      });
      const data = await response.json() as { status?: string; user?: { name: string }; error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      if (data.status === "authenticated") {
        stopPolling();
        setBusy(null);
        setNotice(`已登录${data.user?.name ? `：${data.user.name}` : ""}，已切换公司模型`);
        await load();
        onSessionReloaded?.();
        return;
      }
      if (data.status === "expired" || Date.now() > pollDeadline.current) {
        stopPolling();
        setBusy(null);
        setError("企业登录已过期，请重新发起登录");
      }
    } catch (cause) {
      stopPolling();
      setBusy(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [load, onSessionReloaded, stopPolling]);

  const startLogin = async () => {
    if (!orgId) return;
    stopPolling();
    setBusy("login");
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login_start", orgId }),
      });
      const data = await response.json() as { attemptId?: string; url?: string; error?: string };
      if (!response.ok || data.error || !data.attemptId || !data.url) {
        throw new Error(data.error || `HTTP ${response.status}`);
      }
      setWaitingUrl(data.url);
      window.open(data.url, "_blank", "noopener,noreferrer");
      pollDeadline.current = Date.now() + 5 * 60 * 1000;
      pollTimer.current = setInterval(() => void poll(data.attemptId!), 1500);
    } catch (cause) {
      setBusy(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const logout = async () => {
    setBusy("logout");
    setError(null);
    setNotice(null);
    stopPolling();
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setNotice("已退出企业登录，恢复使用自己的模型");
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
      const data = await response.json() as { error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setNotice("已同步公司模型");
      await load();
      onSessionReloaded?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="enterprise-account">
      <h3 className="enterprise-account-heading">iWork 账号</h3>
      <div className="enterprise-account-card">
        {status?.authenticated ? (
          <>
            <div className="enterprise-account-row">
              <div className="enterprise-account-info">
                <div className="enterprise-account-name">
                  {status.user?.name || "已登录"}
                  {status.user?.department ? <span> · {status.user.department}</span> : null}
                </div>
                <div className="enterprise-account-meta">
                  {status.gateway
                    ? `公司模型 ${status.gateway.models.length} 个 · ${status.gateway.baseUrl}`
                    : "正在准备公司模型网关"}
                </div>
              </div>
              <div className="enterprise-account-actions">
                <button type="button" className="enterprise-account-btn" disabled={busy !== null} onClick={() => void sync()}>
                  {busy === "sync" ? "同步中…" : "同步公司模型"}
                </button>
                <button type="button" className="enterprise-account-btn" disabled={busy !== null} onClick={() => void logout()}>
                  {busy === "logout" ? "退出中…" : "退出登录"}
                </button>
              </div>
            </div>
          </>
        ) : (
          <div className="enterprise-account-row">
            <div className="enterprise-account-info">
              <div className="enterprise-account-name">登录后使用公司模型</div>
              <div className="enterprise-account-meta">未登录时继续使用你自己配置的模型</div>
            </div>
            <div className="enterprise-account-actions">
              {orgs.length > 1 && (
                <select
                  className="enterprise-account-select"
                  value={orgId}
                  disabled={busy !== null}
                  aria-label="选择登录组织"
                  onChange={(event) => setOrgId(event.target.value)}
                >
                  {orgs.map((org) => (
                    <option key={org.id} value={org.id}>{org.name}</option>
                  ))}
                </select>
              )}
              <button type="button" className="enterprise-account-btn is-primary" disabled={busy !== null || !orgId} onClick={() => void startLogin()}>
                {busy === "login" ? "等待扫码…" : "企业微信登录"}
              </button>
            </div>
          </div>
        )}
        {waitingUrl && busy === "login" && (
          <div className="enterprise-account-meta">
            请在新打开的页面完成企业微信登录，完成后会自动切换公司模型。
            <a className="enterprise-account-link" href={waitingUrl} target="_blank" rel="noreferrer">重新打开登录页</a>
          </div>
        )}
        {notice && <div className="enterprise-account-notice" role="status">{notice}</div>}
        {error && <div className="enterprise-account-error" role="alert">{error}</div>}
      </div>
    </section>
  );
}
