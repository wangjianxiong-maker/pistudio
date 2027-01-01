import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";
const mod = await createJiti(import.meta.url, { tsconfigPaths: true }).import(
  "./client-diagnostics.ts",
);

test("redacts secrets and ignores expected cancellations", () => {
  const text = mod.redactDiagnosticText(
    "Authorization: Bearer abc.def.ghi api_key=sk-1234567890 password=hunter2 https://x.test/a?token=secret data:image/png;base64,AAAA " +
      "A".repeat(150),
  );
  assert.ok(!text.includes("abc.def.ghi"));
  assert.ok(!text.includes("sk-1234567890"));
  assert.ok(!text.includes("hunter2"));
  assert.ok(!text.includes("token=secret"));
  assert.ok(!text.includes("AAAA"));
  assert.match(text, /\[redacted\]/);
  assert.equal(
    mod.makeClientDiagnostic({
      error: Object.assign(new Error("aborted"), { name: "AbortError" }),
      area: "chat",
      source: "boundary",
    }),
    null,
  );
  assert.equal(
    mod.makeClientDiagnostic({
      error: new Error(
        "ResizeObserver loop completed with undelivered notifications.",
      ),
      area: "chat",
      source: "window",
    }),
    null,
  );
});

test("diagnostic entries are bounded, deduplicated and copy without secrets", () => {
  mod.clearClientDiagnostics();
  const error = Object.assign(new Error("render failed token=topsecret"), {
    stack: "Error: render failed token=topsecret\n at App",
  });
  const entry = mod.makeClientDiagnostic({
    error,
    area: "right-panel",
    source: "boundary",
    componentStack: "at PluginCard",
  });
  assert.ok(entry);
  assert.ok(!JSON.stringify(entry).includes("topsecret"));
  mod.recordClientError({ error, area: "right-panel", source: "boundary" });
  mod.recordClientError({ error, area: "right-panel", source: "boundary" });
  assert.equal(mod.getClientDiagnostics().length, 1);
  for (let i = 0; i < 40; i++)
    mod.recordClientError({
      error: new Error(`failure ${i}`),
      area: `area-${i}`,
      source: "window",
    });
  assert.equal(mod.getClientDiagnostics().length, 30);
  const formatted = mod.formatClientDiagnostic(
    mod.getClientDiagnostics()[0],
    true,
  );
  assert.match(formatted, /请帮我排查/);
  assert.ok(!formatted.includes("topsecret"));
  mod.clearClientDiagnostics();
});
