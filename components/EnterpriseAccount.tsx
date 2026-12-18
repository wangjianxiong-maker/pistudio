"use client";

import { useCallback, useEffect, useState } from "react";

export interface UnitAccountStatus {
  authenticated: boolean;
  adminOrigin: string;
  user?: {
    username: string;
    displayName?: string;
    departmentName?: string;
    avatarUrl?: string;
    phone?: string;
    email?: string;
  };
  models?: Array<{ id: string; name: string; modelId: string; providerId: string }>;
  syncedAt?: string;
}

export function EnterpriseAccount({
  status,
  onOpenLogin,
  onChanged,
  onSessionReloaded,
}: {
  status: UnitAccountStatus | null;
  onOpenLogin: () => void;
  onChanged: () => void;
  onSessionReloaded?: () => void;
}) {
  const [busy, setBusy] = useState<"sync" | "logout" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => { setError(null); setNotice(null); }, [status?.authenticated]);

  const sync = useCallback(async () => {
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
      setNotice("已同步单位模型");
      onChanged();
      onSessionReloaded?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }, [onChanged, onSessionReloaded]);

  const logout = useCallback(async () => {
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
      onChanged();
      onSessionReloaded?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }, [onChanged, onSessionReloaded]);

  return (
    <div className="unit-user-settings">
      {status?.authenticated ? (
        <div className="unit-user-card">
          <div className="unit-user-profile">
            <div className="unit-user-avatar" aria-hidden="true">
              {status.user?.avatarUrl
                ? <img src={status.user.avatarUrl} alt="" />
                : (status.user?.displayName || status.user?.username || "U").slice(0, 1).toUpperCase()}
            </div>
            <div className="unit-user-info">
              <div className="unit-user-name">{status.user?.displayName || status.user?.username || "已登录"}</div>
              <div className="unit-user-meta">
                {[status.user?.departmentName, status.user?.username].filter(Boolean).join(" · ") || status.adminOrigin}
              </div>
            </div>
          </div>
          <div className="unit-user-grid">
            <div><span>用户名</span><strong>{status.user?.username || "—"}</strong></div>
            <div><span>部门</span><strong>{status.user?.departmentName || "未分配部门"}</strong></div>
            <div><span>手机号</span><strong>{status.user?.phone || "—"}</strong></div>
            <div><span>邮箱</span><strong>{status.user?.email || "—"}</strong></div>
            <div><span>单位后台</span><strong>{status.adminOrigin}</strong></div>
            <div><span>单位模型</span><strong>{status.models?.length ?? 0} 个</strong></div>
          </div>
          <div className="unit-user-actions">
            <button type="button" className="unit-user-btn" disabled={busy !== null} onClick={() => void sync()}>
              {busy === "sync" ? "同步中…" : "同步单位模型"}
            </button>
            <button type="button" className="unit-user-btn" disabled={busy !== null} onClick={() => void logout()}>
              {busy === "logout" ? "退出中…" : "退出登录"}
            </button>
          </div>
        </div>
      ) : (
        <div className="unit-user-card">
          <div className="unit-user-promo">
            <div className="unit-user-promo-title">登录后使用单位模型</div>
            <div className="unit-user-promo-desc">未登录时继续使用你自己配置的模型。</div>
            <div className="unit-user-promo-origin">单位后台：{status?.adminOrigin || "未配置"}</div>
          </div>
          <button type="button" className="unit-user-btn is-primary" onClick={onOpenLogin}>登录单位账号</button>
        </div>
      )}
      {notice && <div className="unit-user-notice" role="status">{notice}</div>}
      {error && <div className="unit-user-error" role="alert">{error}</div>}
    </div>
  );
}
