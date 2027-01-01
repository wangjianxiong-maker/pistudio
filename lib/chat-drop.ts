import type { Translate } from "./i18n/types";
import type { NoticeType } from "./notice-queue";
import type { SessionReferenceTarget } from "./session-reference-target";
import { errorMessage } from "./errors";
import { formatImageBytes } from "./model-image-limits";
import {
  collectDroppedItems,
  dropMentionText,
  fileUploadItems,
  MAX_UPLOAD_TOTAL_BYTES,
  splitDroppedItems,
  summarizeNames,
  uploadFiles,
  uploadTotalBytes,
  type DroppedItem,
  type UploadItem,
} from "./file-upload-client";

// Images attach to the prompt. Other files and folders go through the file
// explorer's upload into the working directory, never replacing a file
// already there, and come back as @mentions (a folder as `@folder/`). The
// composer's attach button takes the same path, for phones that cannot drop files.

/** The parts of the composer a drop writes to. */
export interface ChatDropComposer {
  insertText: (text: string) => void;
  addSessionReference: (reference: SessionReferenceTarget) => void;
  addImages: (files: File[]) => void;
  /** Files waiting in the composer; without it they upload at once, as before. */
  addFiles?: (files: File[]) => void;
}

/** Where a drop on the chat goes: the chat's folder, its composer and its notices. */
export interface ChatDropTarget {
  /** The session's folder, or the new session's; none yet asks for one. */
  cwd: string | null | undefined;
  /** Read when the drop lands: the composer may mount after the target is built. */
  composerRef: { readonly current: ChatDropComposer | null } | undefined;
  addNotice: (notice: { type: NoticeType; message: string }) => void;
  t: Translate;
  onFilesUploaded?: () => void;
  /** The file API's upload; passed in by tests. */
  upload?: typeof uploadFiles;
}

/** Uploads collected items into the chat's folder and returns the @mentions, or null on failure. */
async function uploadToChat(
  cwd: string,
  items: UploadItem[],
  target: ChatDropTarget,
  names: (list: string[]) => string,
): Promise<string | null> {
  const { addNotice, t, onFilesUploaded, upload = uploadFiles } = target;
  try {
    const total = uploadTotalBytes(items);
    if (total > MAX_UPLOAD_TOTAL_BYTES) {
      addNotice({ type: "error", message: t("files.uploadTooLarge", { size: formatImageBytes(total), limit: formatImageBytes(MAX_UPLOAD_TOTAL_BYTES) }) });
      return null;
    }
    const { status, data } = await upload(cwd, items, "skip");
    if (status !== 200 && status !== 207) throw new Error(data.error ?? `HTTP ${status}`);
    const uploaded = data.uploaded ?? [];
    const skipped = data.skipped ?? [];
    const mentions = dropMentionText(items, [...uploaded, ...skipped]);
    if (uploaded.length > 0) onFilesUploaded?.();
    const errors = data.errors ?? [];
    if (errors.length > 0) {
      addNotice({ type: "error", message: t("chat.dropFailed", { message: names(errors.map((failure) => `${failure.name}: ${failure.error}`)) }) });
    }
    return mentions;
  } catch (uploadError) {
    addNotice({ type: "error", message: t("chat.dropFailed", { message: errorMessage(uploadError) }) });
    return null;
  }
}

/** Uploads dropped files and folders into the chat's folder and mentions what is there. */
export async function uploadDroppedItems(dropped: DroppedItem[], target: ChatDropTarget): Promise<void> {
  const { cwd, composerRef, addNotice, t } = target;
  if (!cwd) {
    addNotice({ type: "warning", message: t("chat.dropNeedsCwd") });
    return;
  }
  const names = (list: string[]) => summarizeNames(list, (count) => t("files.moreNames", { count }));
  try {
    const { items, empty, failed } = await collectDroppedItems(dropped);
    if (failed.length > 0) {
      addNotice({ type: "error", message: t("chat.dropFailed", { message: names(failed.map((item) => `${item.name}: ${item.error}`)) }) });
    }
    if (empty.length > 0) addNotice({ type: "warning", message: t("files.folderEmpty", { names: empty.join(", ") }) });
    if (items.length === 0) return;
    const mentions = await uploadToChat(cwd, items, target, names);
    if (mentions) composerRef?.current?.insertText(mentions);
  } catch (uploadError) {
    addNotice({ type: "error", message: t("chat.dropFailed", { message: errorMessage(uploadError) }) });
  }
}

/**
 * Uploads files held in the composer when the message is sent. Unlike a drop,
 * the mentions go into the message being sent, not the still-open editor.
 * Returns null when nothing was uploaded and the send must wait or stop.
 */
export async function uploadPendingFiles(files: File[], target: ChatDropTarget): Promise<string | null> {
  if (files.length === 0) return "";
  const { cwd, addNotice, t } = target;
  if (!cwd) {
    addNotice({ type: "warning", message: t("chat.dropNeedsCwd") });
    return null;
  }
  const names = (list: string[]) => summarizeNames(list, (count) => t("files.moreNames", { count }));
  return uploadToChat(cwd, fileUploadItems(files), target, names);
}

/** A drop on the chat: a session row, an explorer row's mention, or files and folders. */
export function dropIntoChat(
  items: DroppedItem[],
  target: ChatDropTarget,
  session?: SessionReferenceTarget,
  mention?: string,
): void {
  const composer = target.composerRef?.current;
  // A dragged session row quotes it: it joins the composer as a chip and its
  // token is written when the message is sent (#1716).
  if (session) {
    composer?.addSessionReference(session);
    return;
  }
  // A dragged explorer row: its @ mention, as the row's Mention button inserts it.
  if (mention) {
    composer?.insertText(mention);
    return;
  }
  const { images, uploads } = splitDroppedItems(items);
  if (images.length > 0) composer?.addImages(images);
  if (uploads.length === 0) return;
  if (composer?.addFiles) {
    const files = uploads.flatMap((item) => item.kind === "file" ? [item.file] : []);
    const folders = uploads.filter((item) => item.kind === "folder");
    if (files.length > 0) composer.addFiles(files);
    if (folders.length > 0) void uploadDroppedItems(folders, target);
    return;
  }
  void uploadDroppedItems(uploads, target);
}

/** Files picked with the composer's attach button, dropped on the chat. */
export function attachFilesToChat(files: File[], target: ChatDropTarget): void {
  dropIntoChat(files.map((file) => ({ kind: "file", file })), target);
}
