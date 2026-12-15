# PiStudio 桌面版 (macOS Apple Silicon, Windows x64)

Tauri 2 窗口，内部运行 Next.js standalone 服务和 Node 22，只监听 127.0.0.1。
系统标题栏隐藏，三个红黄绿按钮与侧栏标题行的中线对齐（`app/sidebar.css` 末尾的
`html[data-pistudio]` 规则给标题让出位置）。

构建（在一个源码副本里进行，不要在开发目录运行 `next build`）：

```bash
# 1. 副本中安装依赖后，生成运行时归档 resources/runtime.tar
packaging/desktop/build-runtime.sh <源码副本> packaging/desktop/resources/runtime.tar
# 2. 放入 Node 22 官方 arm64 发行版的 bin/node 和 LICENSE
mkdir -p packaging/desktop/resources/MacOS
# 3. 打包 .app 和 .dmg（输出在 target/release/bundle/）
cd packaging/desktop && cargo tauri build --bundles dmg --ci
```

运行时首次启动解压到 `~/Library/Caches/local.pistudio.desktop/<sha256>/`，
每次启动都会轮换 Next 的 preview 密钥（`resources/launch.cjs`），所以 `.app` 本身无需可写。

Windows（在 macOS 上交叉编译，需要 `brew install mingw-w64` 和 `rustup target add x86_64-pc-windows-gnu`；
Homebrew 自带的 rustc 没有其他平台的标准库，编译要用 rustup 的工具链，即把 `rustup run stable rustc --print sysroot` 输出目录下的 `bin` 放到 PATH 最前）：

```bash
# 1. 运行时：换成 Windows 的原生模块
npm install --os=win32 --cpu=x64 sharp@0.35.5 --prefix /tmp/win-sharp
packaging/desktop/build-runtime-windows.sh <源码副本> /tmp/win-sharp packaging/desktop/resources/runtime.tar
# 2. 放入 Node 22 官方 win-x64 发行版的 node.exe 和 LICENSE（resources/Windows/）
# 3. 打包 NSIS 安装包（输出在 target/x86_64-pc-windows-gnu/release/bundle/nsis/）
cd packaging/desktop && cargo tauri build --target x86_64-pc-windows-gnu --bundles nsis --ci
```

`resources/runtime.tar` 两个平台共用同一个文件名，打包哪个平台就放哪个平台的归档。
