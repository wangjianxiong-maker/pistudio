"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/hooks/useI18n";
import { FolderIcon } from "./SidebarIcons";

interface ProjectEditDialogProps {
  name: string;
  root: string;
  onCancel: () => void;
  onSave: (name: string) => void;
}

/** A project's edit sheet: its display name and the folder it is bound to. */
export function ProjectEditDialog({ name, root, onCancel, onSave }: ProjectEditDialogProps) {
  const { t } = useI18n();
  const [value, setValue] = useState(name);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  if (typeof document === "undefined") return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave(value);
  };
  const leaf = root.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() || root;

  return createPortal(
    <div
      className="uwork-modal-backdrop motion-open-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}
    >
      <div role="dialog" aria-modal="true" aria-label={t("sidebar.editProject")} className="uwork-project-dialog motion-open-dialog">
        <div className="uwork-project-dialog-header">
          <h2 className="uwork-project-dialog-title">{t("sidebar.editProject")}</h2>
        </div>
        <form className="uwork-project-form" onSubmit={submit}>
          <div className="uwork-project-field">
            <label htmlFor="uwork-edit-project-name" className="uwork-project-label">{t("sidebar.projectName")}</label>
            <input
              id="uwork-edit-project-name"
              className="uwork-project-input"
              type="text"
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
          <div className="uwork-project-field">
            <span className="uwork-project-label">{t("sidebar.projectFolder")}</span>
            <div className="uwork-project-roots-box">
              <div className="uwork-project-root-row">
                <FolderIcon size={16} className="uwork-project-row-icon" />
                <span className="uwork-project-root-name" title={root}>{leaf}</span>
                <span className="uwork-project-primary-badge">{t("sidebar.primaryFolder")}</span>
              </div>
            </div>
          </div>
          <div className="uwork-project-dialog-footer">
            <button type="button" className="uwork-btn-ghost" onClick={onCancel}>{t("sidebar.cancel")}</button>
            <button type="submit" className="uwork-btn-primary">{t("sidebar.save")}</button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
