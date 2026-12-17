import { Worker } from "node:worker_threads";
import type { SessionManager } from "@earendil-works/pi-coding-agent";

type Entries = NonNullable<Parameters<typeof SessionManager.inMemory>[2]>;

// A static worker keeps the same code path in Next dev, npm and standalone
// builds. No paths or session data are interpolated into its source. Send
// bounded batches so structured cloning doesn't block the server in one burst.
const reader = `
  const { parentPort, workerData } = require('node:worker_threads');
  const { createReadStream } = require('node:fs');
  const { createInterface } = require('node:readline');
  const { once } = require('node:events');
  (async () => {
    const input = createReadStream(workerData, { encoding: 'utf8', highWaterMark: 256 * 1024 });
    const lines = createInterface({ input, crlfDelay: Infinity });
    let batch = [], size = 0;
    for await (const line of lines) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry) continue;
      batch.push(entry);
      size += line.length;
      if (size >= 1024 * 1024 || batch.length >= 1024) {
        parentPort.postMessage(batch);
        await once(parentPort, 'message');
        batch = [];
        size = 0;
      }
    }
    parentPort.postMessage(batch);
    parentPort.close();
  })().catch(error => { throw error; });
`;

export function readSessionInWorker(file: string): Promise<Entries> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(reader, { eval: true, workerData: file, execArgv: [] });
    const entries: Entries = [];
    worker.on("message", (batch: Entries) => {
      entries.push(...batch);
      worker.postMessage(null);
    });
    worker.once("error", reject);
    worker.once("exit", code => {
      if (code !== 0) reject(new Error(`Session reader exited with code ${code}`));
      else resolve(entries);
    });
  });
}
