"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { copyText } from "@/lib/clipboard";
import {
  formatClientDiagnostic,
  recordClientError,
  type ClientDiagnosticEntry,
} from "@/lib/client-diagnostics";

interface Props {
  area: string;
  label?: string;
  sessionId?: string;
  resetKey?: string | number | null;
  onAskAgent?: (diagnostic: string) => void;
  children: ReactNode;
}

interface State {
  failed: boolean;
  diagnostic: ClientDiagnosticEntry | null;
  copied: boolean;
}

export class PanelErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, diagnostic: null, copied: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    const diagnostic = recordClientError({
      error,
      area: this.props.area,
      source: "boundary",
      componentStack: info.componentStack,
      sessionId: this.props.sessionId,
    });
    this.setState({ diagnostic });
  }

  componentDidUpdate(previous: Props) {
    if (previous.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false, diagnostic: null, copied: false });
    }
  }

  private retry = () =>
    this.setState({ failed: false, diagnostic: null, copied: false });

  private copy = () => {
    const diagnostic = this.state.diagnostic;
    if (!diagnostic) return;
    void copyText(formatClientDiagnostic(diagnostic)).then(
      () => {
        this.setState({ copied: true });
        setTimeout(() => {
          if (this.state.copied) this.setState({ copied: false });
        }, 1500);
      },
      () => {},
    );
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { label, area, onAskAgent } = this.props;
    const diagnostic = this.state.diagnostic;
    return (
      <div
        role="alert"
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 8,
          padding: "14px 16px",
          margin: 0,
          width: "100%",
          minWidth: 0,
          color: "var(--text-muted)",
          background: "var(--bg)",
          fontSize: 13,
          lineHeight: 1.5,
        }}
      >
        <div style={{ color: "var(--text)", fontSize: 13.5 }}>
          {label ?? area} 出错了
        </div>
        <div style={{ maxWidth: "100%", overflowWrap: "anywhere" }}>
          {diagnostic
            ? `${diagnostic.name}: ${diagnostic.message}`
            : "界面渲染出现错误，其他区域不受影响。"}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          <button type="button" onClick={this.retry} style={actionStyle}>
            重试
          </button>
          {diagnostic && (
            <button type="button" onClick={this.copy} style={actionStyle}>
              {this.state.copied ? "已复制诊断" : "复制诊断"}
            </button>
          )}
          {diagnostic && onAskAgent && (
            <button
              type="button"
              onClick={() =>
                onAskAgent(formatClientDiagnostic(diagnostic, true))
              }
              style={actionStyle}
            >
              让助手排查
            </button>
          )}
        </div>
      </div>
    );
  }
}

const actionStyle = {
  padding: "4px 9px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "transparent",
  color: "var(--text)",
  fontSize: 12,
  cursor: "pointer",
} as const;
