// Render the Homebrew cask for one release. Version and checksum are always
// explicit so brew can verify the exact DMG attached to the GitHub Release.
const [version, sha256] = process.argv.slice(2);

if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
  console.error("Usage: node scripts/homebrew-cask.mjs <version> <sha256>");
  process.exit(1);
}
if (!/^[0-9a-f]{64}$/.test(sha256 ?? "")) {
  console.error("The DMG checksum must be a 64-character lowercase SHA-256");
  process.exit(1);
}

process.stdout.write(`cask "pistudio" do
  version "${version}"
  sha256 "${sha256}"

  url "https://github.com/wangjianxiong-maker/pistudio/releases/download/v#{version}/PiStudio_#{version}_aarch64.dmg"
  name "PiStudio"
  desc "Local web workspace for the pi coding agent"
  homepage "https://github.com/wangjianxiong-maker/pistudio"

  depends_on macos: :monterey
  depends_on arch: :arm64

  livecheck do
    skip "Updated by the PiStudio release workflow"
  end

  app "PiStudio.app"
end
`);
