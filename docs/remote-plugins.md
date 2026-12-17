# PiStudio 远程插件市场

PiStudio 从 GitHub 的 `wangjianxiong-maker/pistudio` 仓库按固定提交拉取清单。程序包不提供本地市场、图标包或离线归档。市场首次打开会下载目录，选中插件后才下载对应的 `.gz`。默认版本包含 72 项。聊天只读取本机已安装插件，不等待远程目录。

## 使用

在新任务的「插件」菜单或右侧「应用插件」中打开 PDF、Word 文档、演示文档或电子表格。首次打开会把对应插件安装到当前用户的 Pi 插件目录。直接打开工作区中的 PDF、DOCX、PPTX 或 XLSX 也会触发安装。停用或卸载后，可在插件市场手动恢复。项目禁用优先于用户默认设置。

其余插件从插件市场按需启用。目录缓存 15 分钟，可手动刷新。网络故障时保留同一版本上次验证成功的目录，已安装应用可继续使用。已安装的自定义版本不会被自动替换。

## 外部条件和版本差异

- 15 个本地来源插件已移除缓存种子和机器专属启动路径。45 个公开归档按上游 SHA-256 校验后重新打包。12 个条目采用 PiStudio 适配版，原插件的素材授权或专用宿主存在限制。
- `github`、`libtv-cli` 和 `unity` 使用独立编写的操作技能，需要已安装并授权的 GitHub CLI、LibTV CLI 或 Unity Editor。适配版不包含原版全部教程和示例。
- `hexin`、`wind`、`tianyancha`、`sec-search`、`finance-search`、`jianwei`、`pkulaw`、`fatianshi` 和 `yuandian` 使用独立的 MCP 服务描述。上述九项以及 `image-search`、`mozlen`、`zhihuiya` 需要兼容的 HTTPS 服务和账号授权。启动 PiStudio 前设置 `PISTUDIO_MCP_ORIGIN` 为可信服务源，`PISTUDIO_MCP_AUTHORIZATION` 为该服务的完整 Authorization 头值。安装时保存服务源和环境变量引用。服务可能要求付费订阅，PiStudio 不提供账号或转发授权。仅在信任运行环境和所用插件时配置凭据。
- `ios-simulator` 需要 macOS 和 Xcode，`android-emulator` 需要 Android SDK。`computer-use` 包含 Apple Silicon 原生依赖，仍需兼容的桌面控制宿主。`browser-use` 需要兼容的浏览器自动化宿主。两者的专用宿主未随包提供。
- `cloudbase-skills`、`jev-decisions` 会调用 npx，首次获取外部依赖可能需要联网。`video-agent-kit` 和 `rfauto` 依赖 Python，`anet` 依赖 shell。Blender、KiCad、Godot、Unreal Engine、Zotero、Jupyter 等操作需要相应软件或服务。云端生成、企业协作、搜索和站点部署需要各自的服务和权限。

## 独立更新

在独立的资源分支或工作树中，从已发布提交恢复 `bundled-plugins/` 与 `public/plugin-icons/`。需要重新生成时，在该工作树运行 `python3 scripts/pack-bundled-plugins.py /path/to/snapshot /path/to/bundled-marketplace.json`。审核来源、许可与权限，核对每个归档、图标和清单的 SHA-256，再发布资源提交并保留可达的分支或标签。应用分支不复制这些资源。

部署端可同时设置 `PISTUDIO_MARKET_REVISION` 为 40 位提交哈希和 `PISTUDIO_MARKET_SHA256` 为该提交的 `bundled-plugins/catalog.json` 的 SHA-256，重启后生效。清单与安装包来自同一不可变提交。刷新重新校验当前指定版本，不跟随主分支。未设置时使用 `lib/remote-plugins.ts` 中审核过的版本。

清单缓存在用户代理目录的 `cache/market-<sha256>.json`。客户端只需提交插件 ID，服务端校验摘要、归档路径和大小，再分阶段安装。首次安装需要联网。运行 `node --test lib/remote-plugins.test.mjs lib/claude-plugins.test.mjs` 检验故障回退、权限和安装行为。
