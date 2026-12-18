"use client";

import { useState } from "react";
import { Settings } from "lucide-react";

const ARTWORKS = ["/signin/aurora.webp", "/signin/dunes.webp", "/signin/venice.webp", "/signin/lavender.webp"];

interface Props {
  adminOrigin: string;
  onClose: () => void;
  onLoggedIn: () => void;
}

export function UnitLoginOverlay({ adminOrigin, onClose, onLoggedIn }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [origin, setOrigin] = useState(adminOrigin);
  const [originOpen, setOriginOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [artwork] = useState(() => ARTWORKS[Math.floor(Math.random() * ARTWORKS.length)]);

  const saveOrigin = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_origin", adminOrigin: origin }),
      });
      const data = await response.json() as { adminOrigin?: string; error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setOrigin(data.adminOrigin || origin);
      setOriginOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/enterprise/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", username: username.trim(), password, adminOrigin: origin }),
      });
      const data = await response.json() as { authenticated?: boolean; error?: string };
      if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
      setPassword("");
      onLoggedIn();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="unit-login-overlay" role="dialog" aria-modal="true" aria-label="登录工作台">
      <div className="unit-login-layout">
      <div className="unit-login-art" aria-hidden="true">
        <img src={artwork} alt="" fetchPriority="high" />
      </div>
      <div className="unit-login-panel">
        {originOpen ? (
          <form className="unit-login-card" onSubmit={(event) => void saveOrigin(event)}>
            <h1 className="unit-login-title">后台地址设置</h1>
            <label className="unit-login-field">
              <span>单位后台地址</span>
              <input
                type="url"
                required
                value={origin}
                placeholder="http://host:port"
                autoFocus
                onChange={(event) => setOrigin(event.target.value)}
              />
            </label>
            <button type="submit" className="unit-login-submit" disabled={busy}>保存地址</button>
            <button type="button" className="unit-login-skip" disabled={busy} onClick={() => { setOriginOpen(false); setError(""); }}>
              返回登录
            </button>
            {error && <output className="unit-login-error" aria-live="polite">{error}</output>}
          </form>
        ) : (
          <form className="unit-login-card" onSubmit={(event) => void login(event)}>
            <div className="unit-login-brand-row">
              <span className="unit-login-brand-small">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icons/icon.svg" alt="" width={36} height={36} />
                <span>PiStudio</span>
              </span>
              <button
                type="button"
                className="unit-login-gear"
                aria-label="后台地址设置"
                title="后台地址设置"
                disabled={busy}
                onClick={() => { setError(""); setOriginOpen(true); }}
              >
                <Settings size={20} strokeWidth={1.7} />
              </button>
            </div>
            <h1 className="unit-login-title">登录工作台</h1>
            <label className="unit-login-field">
              <span>用户名 / 手机号 / 邮箱</span>
              <input
                name="username"
                autoComplete="username"
                value={username}
                disabled={busy}
                onChange={(event) => setUsername(event.target.value)}
                required
              />
            </label>
            <label className="unit-login-field">
              <span>密码</span>
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </label>
            <button type="submit" className="unit-login-submit" disabled={busy || !username.trim() || !password}>
              {busy ? "正在登录…" : "登录"}
            </button>
            <button type="button" className="unit-login-skip" disabled={busy} onClick={onClose}>
              跳过登录，继续使用
            </button>
            <output className="unit-login-error" aria-live="polite">{error}</output>
            <div className="unit-login-origin">{origin}</div>
          </form>
        )}
      </div>
      </div>
    </div>
  );
}
