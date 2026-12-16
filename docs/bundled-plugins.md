# PiStudio 内置插件

安装包提供 72 个插件的本地资源。`bundled-plugins/catalog.json` 记录插件 ID、版本、来源、声明许可、文件数量、解压字节数和 SHA-256。`public/plugin-icons/` 保留原市场的 69 张 PNG 图标，来源与摘要记录在清单中。原来没有图标的三个条目沿用界面默认显示。归档不放在 `public` 中。

## 使用

在新任务的「插件」菜单或右侧「应用插件」中打开 PDF、Word 文档、演示文档或电子表格。首次打开会把对应插件安装到当前用户的 Pi 插件目录。直接打开工作区中的 PDF、DOCX、PPTX 或 XLSX 也会触发安装。停用或卸载后，可在插件市场手动恢复。项目禁用优先于用户默认设置。

其余插件从插件市场按需启用。普通浏览使用随包资源，手动刷新可发现新的远端条目。同名内置条目以随包版本为准。已安装的自定义版本不会被自动替换。

## 外部条件和版本差异

- 15 个本地来源插件已移除缓存种子和机器专属启动路径。45 个公开归档按上游 SHA-256 校验后重新打包。12 个条目采用 PiStudio 适配版，原插件的素材授权或专用宿主存在限制。
- `github`、`libtv-cli` 和 `unity` 使用独立编写的操作技能，需要已安装并授权的 GitHub CLI、LibTV CLI 或 Unity Editor。适配版不包含原版全部教程和示例。
- `hexin`、`wind`、`tianyancha`、`sec-search`、`finance-search`、`jianwei`、`pkulaw`、`fatianshi` 和 `yuandian` 使用独立的 MCP 服务描述。上述九项以及 `image-search`、`mozlen`、`zhihuiya` 需要兼容的 HTTPS 服务和账号授权。启动 PiStudio 前设置 `PISTUDIO_MCP_ORIGIN` 为可信服务源，`PISTUDIO_MCP_AUTHORIZATION` 为该服务的完整 Authorization 头值。安装时保存服务源和环境变量引用。服务可能要求付费订阅，PiStudio 不提供账号或转发授权。仅在信任运行环境和所用插件时配置凭据。
- `ios-simulator` 需要 macOS 和 Xcode，`android-emulator` 需要 Android SDK。`computer-use` 包含 Apple Silicon 原生依赖，仍需兼容的桌面控制宿主。`browser-use` 需要兼容的浏览器自动化宿主。两者的专用宿主未随包提供。
- `cloudbase-skills`、`jev-decisions` 会调用 npx，首次获取外部依赖可能需要联网。`video-agent-kit` 和 `rfauto` 依赖 Python，`anet` 依赖 shell。Blender、KiCad、Godot、Unreal Engine、Zotero、Jupyter 等操作需要相应软件或服务。云端生成、企业协作、搜索和站点部署需要各自的服务和权限。

## 构建与核验

常规构建读取仓库中的归档，无需安装 ZCode。npm、Docker 和两个桌面构建脚本均复制这套资源。运行 `node --test lib/bundled-plugins.test.mjs lib/claude-plugins.test.mjs lib/plugin-file-openers.test.mjs lib/mcp-app-bridge.test.mjs lib/mcp-transport.test.mjs` 验证目录、安装、卸载、作用域和面板回调。测试使用临时配置及占位服务，不验证实际付费账号。

更新归档时，在仓库根目录安装锁定依赖，准备经过审阅的 `market.json`、同目录的 57 个 `<id>.zip` 以及含 15 个本地源目录引用的 `bundled-marketplace.json`。执行以下命令，再复核清单差异和各插件的许可证、NOTICE、第三方依赖与平台限制。清单中的许可字段只代表项目声明，不能代替第三方权利审查。

```sh
python3 scripts/pack-bundled-plugins.py /path/to/snapshot /path/to/bundled-marketplace.json
```

归档是 gzip 压缩的连续文件记录。每条记录由大端序的名称长度（2 字节）、文件大小（4 字节）、可执行标记（1 字节）、UTF-8 相对路径和文件字节组成。安装器只接受锁定的 ID，在新建的临时目录解压。所有权检查和配置写入沿用插件管理器的串行安装流程。

## npm 发布

npm 注册表拒绝包含全部大文件的单包请求。在独立的生产构建目录执行 `node scripts/stage-npm.mjs <新目录>`，将十个大归档分配到五个资源包。先发布资源包，最后发布 `main`。主包使用同版本的精确依赖，安装完成后不会在启用时下载插件。桌面版和源码开发环境继续从 `bundled-plugins/` 读取全部归档。两种路径都验证清单中的 SHA-256。
