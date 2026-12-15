"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { readJsonOrThrow } from "@/lib/fetch-json";
import { errorMessage } from "@/lib/errors";
import { CloseIcon, FolderIcon, FolderPlusIcon } from "./SidebarIcons";

interface DirectoryEntry {
  name: string;
  path: string;
}

interface BrowseResponse {
  path?: string;
  parentPath?: string | null;
  directories?: DirectoryEntry[];
  drives?: DirectoryEntry[];
  error?: string;
}

interface Props {
  initialPath?: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onCreate: (path: string, projectName: string) => void;
}

function getPathLeaf(targetPath: string): string {
  const trimmed = targetPath.replace(/[\\/]+$/, "");
  if (!trimmed) return targetPath;
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? targetPath;
}

async function fetchDirectories(directory?: string): Promise<BrowseResponse> {
  const query = directory ? `?path=${encodeURIComponent(directory)}` : "";
  const response = await fetch(`/api/cwd/browse${query}`);
  return readJsonOrThrow<BrowseResponse>(response);
}

export function UWorkProjectCreateDialog({
  initialPath = "",
  busy = false,
  error,
  onCancel,
  onCreate,
}: Props) {
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [selectedPath, setSelectedPath] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [pathInput, setPathInput] = useState(initialPath);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [directories, setDirectories] = useState<DirectoryEntry[]>([]);
  const [drives, setDrives] = useState<DirectoryEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  const navigateTo = useCallback(async (target?: string) => {
    setLoading(true);
    setBrowseError(null);
    try {
      const data = await fetchDirectories(target);
      setCurrentPath(data.path ?? "");
      setPathInput(data.path ?? "");
      setParentPath(data.parentPath ?? null);
      setDirectories(data.directories ?? []);
      setDrives(data.drives ?? null);
    } catch (err) {
      setBrowseError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const openBrowser = useCallback(() => {
    setBrowsing(true);
    void navigateTo(selectedPath || currentPath || initialPath || undefined);
  }, [selectedPath, currentPath, initialPath, navigateTo]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        if (browsing) setBrowsing(false);
        else onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [browsing, busy, onCancel]);

  const handleBrowseSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!pathInput.trim()) return;
    void navigateTo(pathInput.trim());
  };

  const confirmFolder = (folderPath: string) => {
    const clean = folderPath.trim();
    if (!clean) return;
    setSelectedPath(clean);
    if (!nameEdited || !name.trim()) {
      setName(getPathLeaf(clean));
    }
    setBrowsing(false);
  };

  const handleCreate = () => {
    if (!selectedPath || busy) return;
    onCreate(selectedPath, name.trim() || getPathLeaf(selectedPath));
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="uwork-modal-backdrop motion-open-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={browsing ? "选择文件夹" : "创建项目"}
        className="uwork-project-dialog motion-open-dialog"
      >
        <div className="uwork-project-dialog-header">
          <h2 className="uwork-project-dialog-title">
            {browsing ? "选择文件夹" : "创建项目"}
          </h2>
          <button
            type="button"
            className="uwork-icon-btn"
            onClick={browsing ? () => setBrowsing(false) : onCancel}
            disabled={busy}
            aria-label="关闭"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        {browsing ? (
          <div className="uwork-project-browser">
            <form onSubmit={handleBrowseSubmit} className="uwork-project-browser-bar">
              <button
                type="button"
                className="uwork-project-browser-btn"
                disabled={loading || !parentPath}
                onClick={() => parentPath && void navigateTo(parentPath)}
                title="返回上级目录"
                aria-label="返回上级目录"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m18 15-6-6-6 6" />
                </svg>
              </button>
              <input
                type="text"
                value={pathInput}
                onChange={(event) => setPathInput(event.target.value)}
                placeholder="输入目录路径..."
                className="uwork-project-input uwork-project-path-input"
              />
              <button
                type="submit"
                className="uwork-project-browser-btn"
                disabled={loading || !pathInput.trim()}
              >
                前往
              </button>
            </form>

            <div className="uwork-project-browser-list scrollbar-subtle">
              {loading ? (
                <div className="uwork-project-browser-empty">正在加载目录…</div>
              ) : drives !== null ? (
                drives.map((drive) => (
                  <button
                    key={drive.path}
                    type="button"
                    className="uwork-project-browser-row"
                    onClick={() => void navigateTo(drive.path)}
                  >
                    <FolderIcon size={15} className="uwork-project-row-icon" />
                    <span className="uwork-project-row-name">{drive.name}</span>
                  </button>
                ))
              ) : directories.length > 0 ? (
                directories.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    className="uwork-project-browser-row"
                    onClick={() => void navigateTo(entry.path)}
                  >
                    <FolderIcon size={15} className="uwork-project-row-icon" />
                    <span className="uwork-project-row-name">{entry.name}</span>
                  </button>
                ))
              ) : (
                <div className="uwork-project-browser-empty">此目录下没有子文件夹</div>
              )}
              {browseError && <div className="uwork-project-error">{browseError}</div>}
            </div>

            <div className="uwork-project-dialog-footer">
              <button
                type="button"
                className="uwork-btn-ghost"
                onClick={() => setBrowsing(false)}
              >
                返回
              </button>
              <button
                type="button"
                className="uwork-btn-primary"
                disabled={!currentPath && !pathInput.trim()}
                onClick={() => confirmFolder(pathInput.trim() || currentPath)}
              >
                选择此文件夹
              </button>
            </div>
          </div>
        ) : (
          <div className="uwork-project-form">
            <div className="uwork-project-field">
              <label htmlFor="uwork-project-name" className="uwork-project-label">
                项目名称
              </label>
              <input
                id="uwork-project-name"
                type="text"
                autoFocus
                disabled={busy}
                value={name}
                placeholder="新建项目"
                onChange={(event) => {
                  setName(event.target.value);
                  setNameEdited(true);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && selectedPath) {
                    event.preventDefault();
                    handleCreate();
                  }
                }}
                className="uwork-project-input"
              />
            </div>

            <div className="uwork-project-field">
              <span className="uwork-project-label">目录</span>
              {selectedPath ? (
                <div className="uwork-project-roots-box">
                  <div className="uwork-project-root-row">
                    <FolderIcon size={16} className="uwork-project-row-icon" />
                    <div className="uwork-project-root-info">
                      <span className="uwork-project-root-name">{getPathLeaf(selectedPath)}</span>
                      <span className="uwork-project-root-path" title={selectedPath}>{selectedPath}</span>
                    </div>
                    <span className="uwork-project-primary-badge">主目录</span>
                    <button
                      type="button"
                      className="uwork-icon-btn"
                      onClick={() => setSelectedPath("")}
                      aria-label="移除目录"
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                  <button
                    type="button"
                    className="uwork-project-change-row"
                    onClick={openBrowser}
                    disabled={busy}
                  >
                    <FolderPlusIcon size={15} className="uwork-project-row-icon" />
                    <span>更换文件夹</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="uwork-project-dropzone"
                  onClick={openBrowser}
                  disabled={busy}
                >
                  <span className="uwork-project-dropzone-icon">
                    <FolderPlusIcon size={18} />
                  </span>
                  <span className="uwork-project-dropzone-title">选择文件夹</span>
                  <span className="uwork-project-dropzone-hint">选择一个本地文件夹作为项目根目录</span>
                </button>
              )}
            </div>

            {error && (
              <p role="alert" className="uwork-project-error">
                {error}
              </p>
            )}

            <div className="uwork-project-dialog-footer">
              <button
                type="button"
                className="uwork-btn-ghost"
                onClick={onCancel}
                disabled={busy}
              >
                取消
              </button>
              <button
                type="button"
                className="uwork-btn-primary"
                disabled={busy || !selectedPath}
                onClick={handleCreate}
              >
                {busy ? "创建中…" : "创建"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
