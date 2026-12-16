"""Refresh reviewed archives from the original source snapshot. Run from the repository root."""

import json, zipfile, hashlib, re, sys, gzip, struct
from pathlib import Path

if len(sys.argv) != 3 or not __debug__:
    sys.exit(
        "Usage: python3 scripts/pack-bundled-plugins.py <directory with market.json and ZIPs> <bundled-marketplace.json>"
    )
r = Path(sys.argv[1])
local = json.loads(Path(sys.argv[2]).read_bytes())
lp = [
    p
    for p in local["manifest"]["plugins"]
    if p["name"] not in ["node-repl-host", "restore-legacy-sessions"]
]
cdn = json.load(open(r / "market.json"))["plugins"]
out = Path("bundled-plugins")
icons = Path("public/plugin-icons")
catalog = []
# Preserve the reviewed marketplace artwork across archive rebuilds.
icon_lock = {entry["id"]: entry for entry in json.loads((out / "catalog.json").read_bytes())}


def encode(v):
    return json.dumps(v, ensure_ascii=False, sort_keys=True, indent=2).encode() + b"\n"


def sha(b):
    return hashlib.sha256(b).hexdigest()


alt = {
    "github": (
        "gh",
        "GitHub 的仓库、议题、拉取请求和工作流",
        "检查 gh auth status 和 gh repo view，确认目标仓库。用 gh issue list、gh pr list、gh pr checks 和 gh run list 查询状态。针对指定编号用 gh issue view 或 gh pr view 查看详情。提交前先查看 git diff，创建 PR 前确认目标分支与改动，执行后返回链接。",
    ),
    "unity": (
        "unity",
        "Unity 编辑器和项目管理",
        "读取 ProjectSettings/ProjectVersion.txt 和 Packages/manifest.json，核对本机 Editor 版本。用匹配的 Unity Editor 的 -batchmode -projectPath 参数在指定项目执行已定义的编辑器方法，测试用 -runTests -testPlatform EditMode -testResults 指定结果文件。检查退出码、测试 XML 和日志。项目已在编辑器中打开时不要并发启动第二个编辑器。",
    ),
    "libtv-cli": (
        "libtv",
        "LibTV 画布、素材与生成任务",
        "先用 libtv --help 确认版本支持的账号与画布命令，逐级调用子命令 --help 核对选项。检查账号和团队，再列出工作区及画布并核实目标 ID。上传素材、计费生成或发布前确认范围。记录任务 ID 并查询最终状态，区分排队、生成和已下载。",
    ),
}
remote = "hexin wind tianyancha sec-search finance-search jianwei pkulaw fatianshi yuandian".split()
assert len(lp) == 15 and len(cdn) == 57
out.mkdir(exist_ok=True)
icons.mkdir(parents=True, exist_ok=True)
for p in lp + cdn:
    id = p["name"]
    assert re.fullmatch("[a-z0-9-]+", id)
    files = {}
    mode = set()
    local = p in lp
    if local:
        root = Path(p["cachePath"])
        for q in root.rglob("*"):
            assert not q.is_symlink()
            n = q.relative_to(root).as_posix()
            if (
                not q.is_file()
                or q.name in [".DS_Store", ".zcode-plugin-seed.json"]
                or "__pycache__" in n
            ):
                continue
            files[n] = q.read_bytes()
            if q.stat().st_mode & 73:
                mode.add(n)
    else:
        f = r / (id + ".zip")
        assert sha(f.read_bytes()) == p["source"]["sha256"]
        z = zipfile.ZipFile(f)
        for q in z.infolist():
            if q.is_dir():
                continue
            assert q.filename.startswith(id + "/") and q.external_attr >> 28 != 10
            n = q.filename[len(id) + 1 :]
            files[n] = z.read(q)
            if q.external_attr >> 16 & 73:
                mode.add(n)
    manifest = ".zcode-plugin/plugin.json"
    m = json.loads(files[manifest])
    assert m["name"] == id
    pkg = json.loads(files.get("package.json", "{}"))
    lic = m.get("license") or pkg.get("license") or p.get("license")
    version = p["version"]
    author = m.get("author") or p.get("author") or "Z.ai"
    author = author.get("name", "Z.ai") if isinstance(author, dict) else author

    def text(k):
        return (
            (p.get(k + "_i18n") or {}).get("zh-CN")
            or (m.get(k + "_i18n") or {}).get("zh-CN")
            or p.get(k)
            or m.get(k)
            or id
        )

    title = text("displayName")
    desc = text("description")
    adapter = False
    if id in ("cloudbase-skills", "autoresearch", "jev-decisions"):
        lic = "MIT"
    if id in alt or id in remote:
        lic = "MIT"
        author = "PiStudio"
        adapter = True
        version = "1.0.0"
        old = files
        files = {}
        m = {
            "name": id,
            "version": version,
            "author": {"name": author},
            "license": lic,
            "displayName": title,
        }
        if id in alt:
            cli, about, guide = alt[id]
            desc = "PiStudio 适配版 · " + about + "，需要 " + cli + "。"
            m["skills"] = "skills"
            files["skills/" + id + "/SKILL.md"] = (
                "---\nname: "
                + id
                + "\ndescription: "
                + about
                + "\n---\n\n"
                + guide
                + "\n"
            ).encode()
        else:
            services = json.loads(old[".mcp.json"])["mcpServers"]
            m["mcpServers"] = {
                name: {"type": "http", "url": v["url"]} for name, v in services.items()
            }
            desc = "PiStudio MCP 适配版 · " + title + "，需要已授权的服务地址。"
        m["description"] = desc
        files["LICENSE"] = Path("LICENSE").read_bytes()
    if local:
        for conf in m.get("mcpServers", {}).values():
            if "__zcode-plugin-host" in conf.get("args", []):
                target = Path(conf["args"][-1]).relative_to(root).as_posix()
                assert target in files
                conf["command"] = "node"
                conf["args"] = ["${ZCODE_PLUGIN_ROOT}/" + target]
                conf.get("env", {}).pop("ELECTRON_RUN_AS_NODE", None)
        if m.get("mcpServers"):
            files.pop(".mcp.json", None)
    if local or adapter:
        files[manifest] = encode(m)
    assert lic in {
        "MIT",
        "Apache-2.0",
        "MIT OR Apache-2.0",
        "GPL-3.0-only",
        "GPL-3.0-or-later",
    }, (id, lic)
    if "Apache" in lic:
        files["PISTUDIO-APACHE-2.0.txt"] = Path(
            "node_modules/typescript/LICENSE.txt"
        ).read_bytes()
    if lic == "MIT" and not any(n.lower().startswith("license") for n in files):
        txt = Path("node_modules/react/LICENSE").read_text()
        txt = re.sub("Copyright .*", "Copyright (c) " + author, txt)
        files["PISTUDIO-MIT.txt"] = txt.encode()
    if local:
        files["PISTUDIO-CHANGES.txt"] = (
            b"Packaged for PiStudio. Host-specific launch paths replaced with portable Node commands where applicable. Local cache metadata omitted.\n"
        )
    types = p.get("componentTypes", []).copy()
    for key, present in [
        ("ui", m.get("ui")),
        ("skill", m.get("skills")),
        ("mcp", m.get("mcpServers")),
    ]:
        if present and key not in types:
            types.append(key)
    packed = out / (id + ".gz")
    size = 0
    with packed.open("wb") as stream, gzip.GzipFile(
        filename="", mode="wb", compresslevel=6, fileobj=stream, mtime=0
    ) as g:
        for n, b in sorted(files.items()):
            assert (
                not re.search(r"(^|/)(\.{1,2}|\.git|\.env|)(/|$)|[\\:\x00]", n)
                and str(Path.home()).encode() not in b
                and b"/Applications/ZCode.app/" not in b
            ), (id, n)
            assert len(b) < 100000000 and not re.search(
                r"(^|/)(\.npmrc|\.env\.(?!example$).*|.*\.log|id_rsa|credentials\.json|auth\.json)$",
                n,
                re.I,
            ), (id, n)
            assert not re.search(
                rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{36}|sk-[A-Za-z0-9]{48}",
                b,
            ), (id, n)
            k = n.encode()
            data = struct.pack(">HIB", len(k), len(b), int(n in mode)) + k + b
            g.write(data)
            size += len(data)
    assert size < 220000000
    note = {
        "ios-simulator": "仅 macOS，需要 Xcode",
        "android-emulator": "需要 Android SDK",
        "computer-use": "仅 Apple Silicon，依赖桌面控制宿主",
        "browser-use": "需要浏览器自动化宿主",
        "zcode-site": "需要站点服务授权",
    }.get(id, "")
    if any(b"${ZCODE_BASE_URL}" in files.get(k, b"") for k in [manifest, ".mcp.json"]):
        note = "需要配置授权服务地址与凭据"
    item = dict(
        id=id,
        name=id,
        displayName=title,
        description=desc,
        category=p.get("category", "other"),
        author=author,
        version=version,
        componentTypes=types,
        license=lic,
        sha256=sha(packed.read_bytes()),
        bytes=size,
        files=len(files),
        origin="adapter" if adapter else "bundled" if local else "marketplace",
        requirements=note,
    )
    if not local:
        item["upstream"] = {k: p["source"][k] for k in ["url", "sha256"]}
    if p.get("keywords"):
        item["keywords"] = p["keywords"]
    if p.get("homepage"):
        item["homepage"] = p["homepage"]
    artwork = icon_lock.get(id, {})
    if artwork.get("iconSource"):
        icon = (icons / (id + ".png")).read_bytes()
        assert sha(icon) == artwork["iconSha256"], id
        item.update(iconSource=artwork["iconSource"], iconSha256=sha(icon))
    catalog.append(item)
    print(id, size, flush=True)
assert len(catalog) == len(set(p["id"] for p in catalog)) == 72
(out / "catalog.json").write_bytes(encode(catalog))
