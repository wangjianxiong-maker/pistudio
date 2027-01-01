"use client";

import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  SlidersHorizontal,
  Plus,
  Ellipsis,
  Check,
  ArrowUpRight,
  Download,
  FolderOpen,
  LayoutGrid,
  List,
  Search,
  Star,
  Upload,
  X,
  RefreshCw,
  ArchiveRestore,
  EyeOff,
  Files,
  MessageSquarePlus,
  PanelRightOpen,
} from "lucide-react";
import { encodeFilePathForApi } from "@/lib/file-paths";
import { isImagePath, isVideoPath, IMAGE_PREVIEW_MAX_BYTES } from "@/lib/file-types";
import { fileUploadItems, uploadFiles, uploadTotalBytes, MAX_UPLOAD_TOTAL_BYTES } from "@/lib/file-upload-client";
import {
  groupMaterials,
  materialType,
  materialTypes,
  filterMaterials,
  mergeMaterial,
  type Material,
} from "@/lib/materials";
import { ZCodeFileBadgeIcon } from "./ZCodeFileIcon";

const MaterialPreviewPane = lazy(() =>
  import("./MaterialPreviewPane").then((m) => ({ default: m.MaterialPreviewPane })),
);
const tabs = ["全部", "收藏", "我上传的", "对话生成", "已隐藏"];
const url = (file: Material, mode: string) => `/api/files/${encodeFilePathForApi(file.path)}?type=${mode}`;
const date = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;

async function post<T>(body: object): Promise<T> {
  const response = await fetch("/api/materials", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "操作失败");
  return result;
}

function Modal({ children, close, title }: { children: ReactNode; close: () => void; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return createPortal(
    <dialog
      className="materials-dialog"
      ref={dialog}
      aria-label={title}
      onCancel={close}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </dialog>,
    document.body,
  );
}

export function Cover({ file, movie }: { file: Material; movie?: Material }) {
  const [broken, setBroken] = useState(false);
  if (!broken && isImagePath(file.path) && file.size <= IMAGE_PREVIEW_MAX_BYTES) {
    return (
      // Local authenticated previews must be requested by the viewer's browser.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        alt=""
        loading="lazy"
        src={`${url(file, "read")}&v=${file.modified}`}
        onError={() => setBroken(true)}
      />
    );
  }
  if (!broken && /\.pdf$/i.test(file.name))
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className="mat-page"
        alt=""
        loading="lazy"
        src={`/api/materials?cover=${file.id}&v=${file.modified}`}
        onError={() => setBroken(true)}
      />
    );
  const video = isVideoPath(file.path) ? file : movie;
  if (!broken && video)
    return (
      <video
        muted
        playsInline
        preload="metadata"
        src={`${url(video, "read")}&v=${video.modified}#t=0.1`}
        onError={() => setBroken(true)}
      />
    );
  const type = materialType(file.name);
  if (!broken && /\.docx$/i.test(file.name) && file.size <= 10 * 1024 * 1024) {
    return (
      <span className="mat-paper">
        <iframe
          sandbox=""
          tabIndex={-1}
          aria-hidden="true"
          title={file.name}
          loading="lazy"
          src={url(file, "preview") + "&cover=1&v=" + file.modified}
          onError={() => setBroken(true)}
        />
      </span>
    );
  }
  return (
    <span className="mat-sheet" data-type={type} aria-hidden="true">
      <ZCodeFileBadgeIcon fileName={file.name} colored size={28} />
      <b>{file.name.replace(/\.[^.]+$/, "")}</b>
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

interface Props {
  onClose?: () => void;
  onUse?: (files: string[]) => void;
  onNewTask?: () => void;
  onSource?: (id: string) => boolean;
  catalogVersion?: string;
}

export function MaterialsPanel({ onClose, onUse, onSource, onNewTask, catalogVersion }: Props) {
  const [files, setFiles] = useState<Material[]>([]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("全部");
  const [kind, setKind] = useState("");
  const [sort, setSort] = useState("最新修改");
  const [list, setList] = useState(false);
  const [opened, setOpened] = useState<Material[]>([]);
  const [active, setActive] = useState("");
  function closePreview(id?: string) {
    const index = opened.findIndex((file) => file.id === id);
    const remaining = id ? opened.filter((file) => file.id !== id) : [];
    setOpened(remaining);
    if (!id || active === id) setActive(remaining[Math.min(index, remaining.length - 1)]?.id ?? "");
  }
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<string | null>(null);
  const [tasks, setTasks] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest(".mat-menu-host"))) setMenu(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenu(null);
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [menu]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [limit, setLimit] = useState(48);
  const mounted = useRef(false);
  const loadingRef = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => setRevision((n) => n + 1);
  useEffect(() => {
    const visible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function load() {
      loadingRef.current = true;
      setError("");
      const items = new Map<string, Material>();
      let offset: number | null = 0;
      let errors = 0;
      try {
        while (offset !== null) {
          const response: Response = await fetch(`/api/materials?offset=${offset}`, {
            signal,
            cache: "no-store",
          });
          if (!response.ok) throw new Error("读取资料失败");
          const page: { items: Material[]; next: number | null; errors: number } = await response.json();
          signal.throwIfAborted();
          for (const file of page.items) mergeMaterial(items, file);
          errors += page.errors;
          if (offset === 0 && items.size) setFiles((prev) => (prev.length ? prev : [...items.values()]));
          offset = page.next;
        }
        setFiles([...items.values()]);
        setSelected((ids) => ids.filter((id) => items.has(id) && !items.get(id)?.hidden));

        if (errors) setError(`${errors} 个对话未能读取`);
      } catch {
        if (!signal.aborted) setError("暂时无法读取资料空间");
      } finally {
        if (!signal.aborted) {
          loadingRef.current = false;
          setLoading(false);
          timer = window.setTimeout(() => {
            if (!document.hidden) refresh();
          }, 60000);
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [revision, catalogVersion]);

  const filtered = useMemo(() => filterMaterials(files, query, tab, kind, sort), [files, kind, query, sort, tab]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  function toggle(file: Material, action: "favorite" | "hidden") {
    void run(async () => {
      const value = !file[action];
      await post({ action, ids: [file.id], value });
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, [action]: value } : f)));
      if (action === "hidden") {
        setMenu(null);
        setSelected((prev) => prev.filter((id) => id !== file.id));
        setNotice(value ? "已隐藏，原文件仍保留在本机" : "已恢复");
      }
      // A scan started before the edit may still have the old flags.
      if (loadingRef.current) refresh();
    });
  }
  function applySelection(ids: string[]) {
    void run(async () => {
      if (ids.length > 100) throw new Error("一次最多选择 100 份资料");
      const { paths } = await post<{ paths: string[] }>({ action: "resolve", ids });
      if (!mounted.current) return;
      if (onClose && onUse) {
        if (paths.some((path) => /["\r\n\t]/.test(path))) throw new Error("文件名包含无法引用的字符，请先重命名");
        onUse(paths);
        return;
      }
      const byId = new Map(files.map((file) => [file.id, file]));
      const next = ids.map((id, index) => {
        const file = byId.get(id);
        if (!file || file.path !== paths[index]) throw new Error("资料已变更，请刷新后重试");
        return file;
      });
      setOpened((previous) => [
        ...previous,
        ...next.filter((file) => !previous.some((item) => item.id === file.id)),
      ]);
      setActive(next[0].id);
      setSelected([]);
    });
  }
  function upload(picked: File[]) {
    if (!picked.length) return;
    void run(async () => {
      const items = fileUploadItems(picked);
      if (uploadTotalBytes(items) > MAX_UPLOAD_TOTAL_BYTES) throw new Error("一次最多上传 100 MB");
      if (picked.some((f) => f.name.startsWith("."))) throw new Error("请勿上传隐藏文件");
      const { directory } = await post<{ directory: string }>({ action: "upload" });
      const { status, data } = await uploadFiles(directory, items, "error");
      refresh();
      if (status === 409 || data.conflicts?.length) throw new Error("存在同名资料，请改名后再上传");
      if (status >= 400 || data.errors?.length) throw new Error(data.error || "部分文件上传失败");
      setTasks(false);
      setTab("我上传的");
      setQuery("");
      setKind("");
      setSort("最新修改");
      setLimit(48);
    });
  }
  function switchMenu(id: string) {
    setMenu((current) => (current === id ? null : id));
  }
  function chooseCategory(category: string) {
    setTasks(category === "任务");
    setTab((previous) =>
      category === "收藏" ? "收藏" : materialTypes.includes(category) && previous !== "收藏" ? previous : "全部",
    );
    setKind(materialTypes.includes(category) ? category : "");
    setLimit(48);
    setMenu(null);
  }
  const categories = ["全部", "任务", "收藏", ...materialTypes];
  const category = tasks ? "任务" : kind || (tab === "收藏" ? "收藏" : "全部");
  const movies = useMemo(
    () =>
      new Map(
        files.filter((f) => !f.hidden && isVideoPath(f.path)).map((f) => [f.path.replace(/\.[^.]+$/, ""), f]),
      ),
    [files],
  );
  const groups = useMemo(() => groupMaterials(filtered, tasks), [filtered, tasks]);
  const select = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
  function source(id: string) {
    setMenu(null);
    if (!onSource?.(id)) setNotice("来源对话已不可用");
  }
  const choose = onClose ? "插入对话" : "打开";
  const ActionIcon = onClose ? MessageSquarePlus : PanelRightOpen;
  const message = (notice || error) && (
    <div role="status" className="mat-status">
      {notice || error}
      <button
        onClick={() => {
          setNotice("");
          refresh();
        }}
      >
        刷新
      </button>
    </div>
  );
  const panel = (
    <div className="automations-page scrollbar-subtle materials-page">
      <div className="automations-container iwork-store-container">
        <header className="iwork-store-header">
          <h1 className="zauto-home-tab is-active">资料空间</h1>
          <div className="mat-head-actions">
            <label className="mat-search">
              <Search size={16} />
              <input
                type="search"
                aria-label="搜索资料或来源"
                placeholder="搜索"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(48);
                }}
              />
            </label>
            <input
              hidden
              type="file"
              multiple
              ref={input}
              onChange={(e) => {
                upload(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <div className="mat-menu-host">
              <button
                className="mat-primary"
                aria-expanded={menu === "create"}
                disabled={busy}
                onClick={() => switchMenu("create")}
              >
                <Plus size={16} />
                {onClose ? "添加" : "创建"}
              </button>
              {menu === "create" && (
                <div className="mat-menu">
                  {onNewTask && (
                    <button onClick={onNewTask}>
                      <MessageSquarePlus />
                      新建任务
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setMenu(null);
                      input.current?.click();
                    }}
                  >
                    <Upload />
                    上传资料
                  </button>
                </div>
              )}
            </div>
            {onClose && (
              <button className="mat-icon" aria-label="关闭" onClick={onClose}>
                <X />
              </button>
            )}
          </div>
        </header>
        <div className="mat-tools">
          <nav
            className="mat-tabs"
            aria-label="资料类型"
            onWheel={(e) => {
              if (
                Math.abs(e.deltaY) > Math.abs(e.deltaX) &&
                e.currentTarget.scrollWidth > e.currentTarget.clientWidth
              )
                e.currentTarget.scrollLeft += e.deltaY;
            }}
          >
            {categories.map((t) => (
              <button
                key={t}
                aria-pressed={category === t}
                onClick={(e) => {
                  chooseCategory(t);
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="mat-menu-host">
            <button
              className="mat-icon"
              aria-label="筛选与排序"
              title="筛选与排序"
              aria-expanded={menu === "filter"}
              aria-pressed={(tab !== "全部" && tab !== "收藏") || sort !== "最新修改"}
              onClick={() => switchMenu("filter")}
            >
              <SlidersHorizontal />
            </button>
            {menu === "filter" && (
              <div className="mat-menu">
                {tabs.map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setTab(t);
                      if (t === "收藏" || t === "全部") setKind("");
                      setTasks(false);
                      setLimit(48);
                      setMenu(null);
                    }}
                  >
                    {t}
                    <Check style={{ visibility: t === tab ? "visible" : "hidden" }} />
                  </button>
                ))}
                <hr />
                {["最新修改", "名称", "大小"].map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setSort(t);
                      setMenu(null);
                    }}
                  >
                    {t}
                    <Check style={{ visibility: t === sort ? "visible" : "hidden" }} />
                  </button>
                ))}
                <hr />
                <button
                  onClick={() => {
                    setMenu(null);
                    setLoading(true);
                    refresh();
                  }}
                >
                  <RefreshCw />
                  刷新
                </button>
              </div>
            )}
          </div>
          {[LayoutGrid, List].map((Icon, i) => (
            <button
              key={i}
              className="mat-icon"
              aria-pressed={list === !!i}
              aria-label={i ? "列表视图" : "卡片视图"}
              onClick={() => setList(!!i)}
            >
              <Icon />
            </button>
          ))}
        </div>
        {tab !== "全部" && tab !== "收藏" && (
          <button className="mat-chip" onClick={() => setTab("全部")}>
            {tab}
            <X size={13} />
          </button>
        )}
        {message}
        {loading && <div role="status" aria-label="正在整理资料" className="mat-progress" />}
        {!loading && !groups.size && (
          <div className="mat-empty">
            <Files size={36} strokeWidth={1.3} />
            {query || kind ? "没有匹配的资料" : "暂无资料"}
          </div>
        )}
        {[...groups].slice(0, limit).map(([groupId, group]) => (
          <section key={groupId} className="mat-group">
            {tasks && (
              <div className="mat-task-title">
                <button disabled={!onSource} onClick={() => source(groupId)}>
                  {group.title}
                  {onSource && <ArrowUpRight size={15} />}
                </button>
              </div>
            )}
            <div className={list ? "mat-list" : "mat-grid"}>
              {list && !tasks && (
                <div className="mat-columns mat-labels">
                  <span>名称</span>
                  <span>修改时间</span>
                  <span>大小</span>
                  <span>来源</span>
                </div>
              )}
              {group.files.slice(0, limit).map((file) => {
                const checked = selected.includes(file.id);
                const key = groupId + file.id;
                const expanded = menu === key;
                return (
                  <article
                    className="mat-item"
                    data-hidden={file.hidden}
                    data-checked={checked}
                    data-open={expanded}
                    key={file.id}
                  >
                    <button
                      className="mat-open mat-columns"
                      disabled={busy || file.hidden}
                      title={file.name}
                      aria-current={active === file.id ? "true" : undefined}
                      onClick={() =>
                        !file.hidden && (onClose || selected.length ? select(file.id) : applySelection([file.id]))
                      }
                    >
                      {!list && (
                        <span className="mat-cover">
                          <Cover
                            key={file.modified}
                            file={file}
                            movie={/\.blend$/i.test(file.path) ? movies.get(file.path.slice(0, -6)) : undefined}
                          />
                        </span>
                      )}
                      <span className="mat-name">
                        {list && <ZCodeFileBadgeIcon fileName={file.name} colored size={20} />}
                        <span>{file.name}</span>
                      </span>
                      {list && (
                        <>
                          <span className="mat-date">{date.format(file.modified)}</span>
                          <span className="mat-size">{size(file.size)}</span>
                          <span className="mat-origin">
                            {file.uploaded ? "我上传的" : file.sources[0]?.title}
                          </span>
                        </>
                      )}
                    </button>
                    {!file.hidden && (
                      <input
                        type="checkbox"
                        className="mat-check"
                        aria-label={`选择 ${file.name}`}
                        checked={checked}
                        onChange={() => select(file.id)}
                      />
                    )}
                    <div className="mat-actions">
                      <button
                        className="mat-icon mat-star"
                        aria-label={file.favorite ? "取消收藏" : "收藏"}
                        aria-pressed={file.favorite}
                        disabled={busy}
                        onClick={() => toggle(file, "favorite")}
                      >
                        <Star fill={file.favorite ? "currentColor" : "none"} />
                      </button>
                      <div className="mat-menu-host">
                        <button
                          className="mat-icon"
                          aria-label={`更多操作 ${file.name}`}
                          aria-expanded={expanded}
                          onClick={() => switchMenu(key)}
                        >
                          <Ellipsis />
                        </button>
                        {expanded && (
                          <div
                            className="mat-menu"
                            ref={(node) => {
                              if (node) node.scrollIntoView({ block: "nearest", inline: "nearest" });
                            }}
                          >
                            {!file.hidden && (
                              <button
                                onClick={() => {
                                  setMenu(null);
                                  applySelection([file.id]);
                                }}
                              >
                                <ActionIcon />
                                {choose}
                              </button>
                            )}
                            {onSource &&
                              file.sources.map((s) => (
                                <button key={s.id} title={s.title} onClick={() => source(s.id)}>
                                  <ArrowUpRight />
                                  <span>{file.sources.length === 1 ? "返回来源对话" : s.title}</span>
                                </button>
                              ))}
                            <a href={url(file, "download")} download={file.name} onClick={() => setMenu(null)}>
                              <Download />
                              下载
                            </a>
                            <button
                              onClick={() => {
                                setMenu(null);
                                void run(async () => {
                                  const r = await fetch("/api/open-in-explorer", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ reveal: file.path }),
                                  });
                                  if (!r.ok) throw new Error("仅支持在本机打开可访问的文件");
                                });
                              }}
                            >
                              <FolderOpen />
                              在文件夹中显示
                            </button>
                            <hr />
                            <button onClick={() => toggle(file, "hidden")}>
                              {file.hidden ? <ArchiveRestore /> : <EyeOff />}
                              {file.hidden ? "恢复" : "隐藏"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
        {(groups.size > limit || [...groups.values()].some((g) => g.files.length > limit)) && (
          <button className="iwork-header-btn" onClick={() => setLimit((n) => n + 48)}>
            显示更多
          </button>
        )}
        {selected.length > 0 && (
          <div className="mat-selection">
            <button onClick={() => setSelected([])}>取消选择</button>
            <button className="mat-primary" disabled={busy} onClick={() => applySelection(selected)}>
              <ActionIcon size={16} />
              {choose}（{selected.length}）
            </button>
          </div>
        )}
      </div>
    </div>
  );
  return onClose ? (
    <Modal title="从资料空间选择" close={onClose}>
      {panel}
    </Modal>
  ) : (
    <div className="mat-workspace">
      {panel}
      {active && (
        <Suspense fallback={<div className="mat-progress" aria-label="正在打开资料" />}>
          <MaterialPreviewPane files={opened} active={active} select={setActive} close={closePreview} />
        </Suspense>
      )}
    </div>
  );
}
