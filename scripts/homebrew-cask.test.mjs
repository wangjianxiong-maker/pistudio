import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";

const script = new URL("./homebrew-cask.mjs", import.meta.url);
const digest = "77d2d0a1dc4941bba0b56294b1ad478fd576c2ae5f4e323b999c686727bc7f48";

test("the cask pins the release DMG and its checksum", () => {
  const output = execFileSync(process.execPath, [script.pathname, "0.1.24", digest], { encoding: "utf8" });
  assert.match(output, /^cask "pistudio" do\n/);
  assert.match(output, /  version "0\.1\.24"\n/);
  assert.match(output, /  sha256 "77d2d0a1dc4941bba0b56294b1ad478fd576c2ae5f4e323b999c686727bc7f48"\n/);
  assert.match(output, /releases\/download\/v#\{version\}\/PiStudio_#\{version\}_aarch64\.dmg"/);
  assert.match(output, /  depends_on macos: :monterey\n  depends_on arch: :arm64\n/);
  assert.match(output, /  livecheck do\n    skip /);
  assert.match(output, /  app "PiStudio\.app"/);
});

test("the cask renderer rejects a bad version or checksum", () => {
  for (const args of [["latest", digest], ["0.1.24", "not-a-sum"], [digest, "0.1.24"]]) {
    const result = spawnSync(process.execPath, [script.pathname, ...args], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});
