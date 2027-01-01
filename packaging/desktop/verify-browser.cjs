const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// Include the complete extracted distribution, including DLLs and resources.
// Use slash paths and bytewise filenames on all build hosts.
function browserDigest(root) {
  const digest = createHash("sha256");
  function visit(dir) {
    for (const name of fs.readdirSync(path.join(root, dir)).sort()) {
      const relative = path.posix.join(dir, name);
      const file = path.join(root, relative);
      const stat = fs.lstatSync(file);
      if (stat.isDirectory()) visit(relative);
      else if (stat.isFile()) {
        digest.update(relative).update("\0");
        digest.update(createHash("sha256").update(fs.readFileSync(file)).digest());
      } else throw new Error(`Unexpected browser entry: ${relative}`);
    }
  }
  visit("");
  return digest.digest("hex");
}

module.exports = { browserDigest };
