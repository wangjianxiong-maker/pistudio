import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { attachFilesToChat, dropIntoChat, uploadPendingFiles } = await jiti.import("../lib/chat-drop.ts");

const photo = new File(["x"], "photo.png", { type: "image/png" });
const report = new File(["x"], "report.pdf", { type: "application/pdf" });
const log = new File(["x"], "server.log", { type: "" });

/** Runs ChatWindow's real drop path, as the composer's attach button or a drop does. */
async function drop(items, { cwd = "/project", response } = {}) {
  const calls = { images: [], files: [], uploads: [], mentions: [], notices: [], refreshed: 0 };
  const target = {
    cwd,
    composerRef: {
      current: {
        addImages: (images) => calls.images.push(...images),
        addFiles: (files) => calls.files.push(...files),
        insertText: (text) => calls.mentions.push(text),
      },
    },
    addNotice: (notice) => calls.notices.push([notice.type, notice.message]),
    t: (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
    onFilesUploaded: () => { calls.refreshed += 1; },
    upload: async (target, uploads, strategy) => {
      calls.uploads.push([target, uploads.map((item) => item.path), strategy]);
      return response;
    },
  };
  if (items.every((item) => item instanceof File)) attachFilesToChat(items, target);
  else dropIntoChat(items, target);
  await new Promise((resolve) => setImmediate(resolve));
  return calls;
}

async function uploadPending(files, { cwd = "/project", response } = {}) {
  const calls = { uploads: [], notices: [], refreshed: 0 };
  const target = {
    cwd,
    addNotice: (notice) => calls.notices.push([notice.type, notice.message]),
    t: (key, vars) => (vars ? `${key} ${JSON.stringify(vars)}` : key),
    onFilesUploaded: () => { calls.refreshed += 1; },
    upload: async (target, uploads, strategy) => {
      calls.uploads.push([target, uploads.map((item) => item.path), strategy]);
      return response;
    },
  };
  const mentions = await uploadPendingFiles(files, target);
  return { ...calls, mentions };
}

/** Picks files with the composer's attach button. */
const attach = (files, options) => drop(files, options);

function folder(name, children) {
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      const entries = Object.entries(children).map(([childName, value]) => (
        value instanceof File
          ? { name: childName, isFile: true, isDirectory: false, file: (resolve) => resolve(value) }
          : folder(childName, value)
      ));
      return { readEntries: (resolve) => resolve(entries.splice(0, entries.length)) };
    },
  };
}

test("picked images and files wait in the composer as attachments", async () => {
  const mixed = await attach([photo, report, log], {
    response: { status: 207, data: { uploaded: ["report.pdf"], skipped: ["server.log"] } },
  });
  // Images attach to the prompt; other files stay in the composer beside images until sent.
  assert.deepEqual(mixed.images, [photo]);
  assert.deepEqual(mixed.files, [report, log]);
  assert.deepEqual(mixed.uploads, []);
  assert.deepEqual(mixed.mentions, []);
  assert.deepEqual(mixed.notices, []);
  assert.equal(mixed.refreshed, 0);

  const imagesOnly = await attach([photo]);
  assert.deepEqual(imagesOnly.images, [photo]);
  assert.deepEqual(imagesOnly.files, []);
  assert.deepEqual(imagesOnly.uploads, []);
  assert.deepEqual(imagesOnly.notices, []);
});

test("sending uploads pending files and returns their @mentions", async () => {
  const result = await uploadPending([report, log], {
    response: { status: 207, data: { uploaded: ["report.pdf"], skipped: ["server.log"] } },
  });
  // Never replace an existing file; both uploaded and already-present files are mentioned.
  assert.equal(result.mentions, "@report.pdf @server.log ");
  assert.deepEqual(result.uploads, [["/project", ["report.pdf", "server.log"], "skip"]]);
  assert.deepEqual(result.notices, []);
  assert.equal(result.refreshed, 1);
});

test("existing documents are referenced silently without overwriting them", async () => {
  const result = await uploadPending([report], {
    response: { status: 200, data: { skipped: ["report.pdf"] } },
  });
  assert.equal(result.mentions, "@report.pdf ");
  assert.deepEqual(result.notices, []);
  assert.equal(result.refreshed, 0);
});

test("without a working directory, picked files wait and sending reports the missing cwd (#1101)", async () => {
  const calls = await attach([photo, report], { cwd: null });
  assert.deepEqual(calls.images, [photo]);
  assert.deepEqual(calls.files, [report]);
  assert.deepEqual(calls.uploads, []);
  assert.deepEqual(calls.notices, []);

  const sent = await uploadPending([report], { cwd: null });
  assert.equal(sent.mentions, null);
  assert.deepEqual(sent.uploads, []);
  assert.deepEqual(sent.notices, [["warning", "chat.dropNeedsCwd"]]);
});

test("a failed pending upload keeps the send from proceeding", async () => {
  const failed = await uploadPending([report], { response: { status: 500, data: { error: "disk full" } } });
  assert.equal(failed.mentions, null);
  assert.deepEqual(failed.notices, [["error", 'chat.dropFailed {"message":"disk full"}']]);

  const tooBig = await uploadPending([new File([new Uint8Array(101 * 1024 * 1024)], "big.bin")]);
  assert.equal(tooBig.mentions, null);
  assert.deepEqual(tooBig.uploads, []);
  assert.equal(tooBig.notices[0][0], "error");
});

test("a dropped folder uploads with its subfolders and is mentioned once (#1786)", async () => {
  const entry = folder("data", { "a.csv": report, sub: { "b.csv": log }, ".DS_Store": log, "photo.png": photo });
  const calls = await drop([{ kind: "folder", name: "data", entry }, { kind: "file", file: photo }], {
    response: { status: 200, data: { uploaded: ["data/a.csv", "data/sub/b.csv", "data/photo.png"], skipped: [] } },
  });
  // A top-level image still attaches; one inside the folder is part of the folder.
  assert.deepEqual(calls.images, [photo]);
  assert.deepEqual(calls.uploads, [["/project", ["data/a.csv", "data/sub/b.csv", "data/photo.png"], "skip"]]);
  assert.deepEqual(calls.mentions, ["@data/ "]);
});

test("a drop over the upload limit is refused before anything is sent (#1786)", async () => {
  const big = new File([new Uint8Array(60 * 1024 * 1024)], "big.bin");
  const other = new File([new Uint8Array(41 * 1024 * 1024)], "other.bin");
  const calls = await drop([{ kind: "folder", name: "data", entry: folder("data", { "big.bin": big, "other.bin": other }) }]);
  assert.deepEqual(calls.uploads, []);
  assert.deepEqual(calls.notices, [["error", 'files.uploadTooLarge {"size":"101 MiB","limit":"100 MiB"}']]);
});
