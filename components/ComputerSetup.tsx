"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./ComputerSetup.module.css";

type Status = {
  backend?: "cua";
  local: boolean;
  secure: boolean;
  remote: boolean;
  online: boolean;
  name?: string;
  ax?: boolean;
  screen?: boolean;
  compatible?: boolean;
  ticket?: string;
  busy?: boolean;
  code?: string;
};
export async function computerRequest(
  action: string,
  remote: boolean,
  session?: string,
  kind?: string,
  signal?: AbortSignal,
): Promise<Status> {
  const response = await fetch("/api/computer-use", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, remote, session, kind }),
    signal,
  });
  const status = await response.json();
  if (!response.ok) throw new Error(status.error || "助手连接失败");
  return status;
}
export function ComputerSetup({
  onReady,
  onClose,
}: {
  onReady: (remote: boolean) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<Status>();
  const [remote, setRemote] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const node = dialog.current!;

    return () => {
      node.close();
      pending.current?.abort();
    };
  }, []);
  const ready = useRef(onReady);
  useEffect(() => {
    ready.current = onReady;
  }, [onReady]);
  useEffect(() => {
    if ((status || error) && !dialog.current?.open) dialog.current?.showModal();
  }, [status, error]);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await computerRequest(
          "status",
          remote,
          undefined,
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          if (
            response.local &&
            !remote &&
            response.online &&
            response.compatible &&
            response.ax &&
            response.screen &&
            !response.busy
          ) {
            ready.current(false);
            return;
          }
          setStatus(response);
          if (!response.local) setRemote(true);
        }
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message);
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 2200);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [busy, remote]);
  async function perform(action: string, kind?: string) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(action);
    setError("");
    try {
      const value = await computerRequest(
        action,
        remote,
        undefined,
        kind,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (action === "code") setCode(value.code ?? "");
      else if (action === "revoke") {
        setCode("");
        setStatus(undefined);
      } else setStatus(value);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      pending.current = null;
      setBusy("");
    }
  }
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-label="电脑控制"
      onCancel={onClose}
    >
      <header>
        电脑控制
        <button type="button" aria-label="关闭" onClick={onClose}>
          ×
        </button>
      </header>
      {status?.local && status.secure && (
        <label>
          <input
            disabled={!!busy}
            type="checkbox"
            checked={remote}
            onChange={(e) => {
              setRemote(e.target.checked);
              setError("");
            }}
          />{" "}
          使用远程 Mac
        </label>
      )}
      {status && status.remote === remote && (
        <>
          <section>
            <span>{status.name || (remote ? "远程 Mac" : "本机 Mac")}</span>
            <span>{status.online ? "已连接" : "未连接"}</span>
          </section>
          {!remote && (!status.online || !status.compatible) && (
            <button
              className={styles.primary}
              disabled={!!busy}
              type="button"
              onClick={() => perform("start")}
            >
              {busy
                ? "正在启动…"
                : status.online
                  ? "更新并启动助手"
                  : "安装并启动助手"}
            </button>
          )}
          {remote && !status.online && (
            <>
              <p>
                在目标 Mac 打开{" "}
                <a
                  href="https://github.com/wangjianxiong-maker/pistudio/releases/latest/download/PiStudio-Control.zip"
                  target="_blank"
                  rel="noreferrer"
                >
                  PiStudio Control
                </a>
                ，核对站点 {location.origin}，填写 Web 密码和配对码。
              </p>
              <section>
                <code>{code}</code>
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => perform("code")}
                >
                  生成配对码
                </button>
              </section>
              {code && <p>两分钟内有效，仅供自己的设备使用。</p>}
            </>
          )}
          {remote && status.online && !status.compatible && (
            <p role="alert">请更新并重启 PiStudio Control。</p>
          )}
          {status.online && status.compatible && (
            <>
              {(["ax", "screen"] as const)
                .filter((kind) => !status[kind])
                .map((kind) => (
                  <section key={kind}>
                    <span>{kind === "ax" ? "辅助功能" : "屏幕录制"}</span>
                    {status[kind] ? (
                      "已授权"
                    ) : remote ? (
                      "在目标 Mac 菜单栏点 Pi 授权"
                    ) : (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => perform("permission", kind)}
                      >
                        去授权
                      </button>
                    )}
                  </section>
                ))}
              {!remote && status.ax && !status.screen && (
                <p>
                  请在系统设置的屏幕录制列表中打开 <strong>PiStudio Control</strong>，不是 PiStudio。
                </p>
              )}
              <p>
                发送后可按任务打开和操作多个应用。窗口内容和截图可能发送给模型并保存在会话记录中。按
                ⌃⌥⌘ . 随时停止。
              </p>
              <button
                type="button"
                className={styles.primary}
                disabled={!status.ax || !status.screen || status.busy || !!busy}
                onClick={() => onReady(remote)}
              >
                {status.busy ? "其他会话正在使用" : "使用电脑控制"}
              </button>
            </>
          )}
          {remote && (status.online || code) && (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => perform("revoke")}
            >
              解除配对
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
