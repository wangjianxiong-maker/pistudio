use std::{
    env,
    io::{BufRead, BufReader},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use tauri::{webview::NewWindowResponse, WebviewUrl, WebviewWindowBuilder};

fn fail(message: &str) -> ! {
    eprintln!("PiStudio: {message}");
    if env::var_os("PISTUDIO_SMOKE").is_none() {
        show_alert(message);
    }
    std::process::exit(1)
}

/// The OS's own message box: this runs before the window exists.
#[cfg(target_os = "macos")]
fn show_alert(message: &str) {
    let _ = Command::new("/usr/bin/osascript")
        .args([
            "-e",
            "on run argv",
            "-e",
            "display alert \"PiStudio\" message (item 1 of argv) as critical",
            "-e",
            "end run",
            message,
        ])
        .status();
}

#[cfg(target_os = "windows")]
fn show_alert(message: &str) {
    let script = format!(
        "Add-Type -AssemblyName PresentationFramework;[System.Windows.MessageBox]::Show('{}','PiStudio')",
        message.replace('\'', "''")
    );
    let _ = Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .status();
}

/// Where the bundler put `launch.cjs`: a `Resources` directory beside the
/// executable's (macOS), or the executable's own directory (Windows).
fn resources_dir() -> Option<std::path::PathBuf> {
    let dir = env::current_exe().ok()?.parent()?.to_owned();
    [dir.clone(), dir.join("../Resources")]
        .into_iter()
        .find(|dir| dir.join("launch.cjs").is_file())
}

#[cfg(target_os = "macos")]
const NODE: &str = "MacOS/node";
#[cfg(target_os = "windows")]
const NODE: &str = "node.exe";

/// Opens a link in the default browser.
#[cfg(target_os = "macos")]
fn open_link(url: &tauri::Url) {
    let _ = Command::new("/usr/bin/open").arg(url.as_str()).status();
}

#[cfg(target_os = "windows")]
fn open_link(url: &tauri::Url) {
    // `start` treats a quoted first argument as the window title.
    let _ = Command::new("cmd")
        .args(["/C", "start", "", url.as_str()])
        .status();
}

fn main() {
    let started = Instant::now();
    let resources = resources_dir().unwrap_or_else(|| fail("应用包不完整，请重新安装 PiStudio。"));
    let mut server = Command::new(resources.join(NODE))
        .arg(resources.join("launch.cjs"))
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap_or_else(|e| fail(&e.to_string()));
    // The pipe closes on both normal quit and a crash. Keep draining stdout
    // for the lifetime of the process, even after the initial handshake.
    let _keep_alive = server.stdin.take().unwrap();
    let output = server.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Some(port) = line.strip_prefix("PISTUDIO_READY=") {
                if let Ok(port) = port.parse::<u16>() {
                    let _ = tx.send(port);
                }
            }
        }
    });
    let port = rx
        .recv_timeout(Duration::from_secs(60))
        .unwrap_or_else(|_| fail("本地服务启动失败。请检查磁盘空间，再重新打开 PiStudio。"));
    let url = tauri::Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
    let origin = url.origin();
    eprintln!("PiStudio service {port} ready in {:?}", started.elapsed());
    thread::spawn(move || {
        let _ = server.wait();
        fail("本地服务已停止，请重新打开 PiStudio。");
    });
    tauri::Builder::default()
        // macOS puts the traffic lights back to their default place whenever it
        // lays the title bar out again (a move to another display, a change of
        // scale, a zoom). Setting the title makes it apply ours once more.
        .on_window_event(|window, event| {
            #[cfg(not(target_os = "macos"))]
            {
                let _ = (window, event);
                return;
            }
            #[cfg(target_os = "macos")]
            {
                let again = match event {
                    tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::Moved(_)
                    | tauri::WindowEvent::ScaleFactorChanged { .. }
                    | tauri::WindowEvent::Focused(true) => true,
                    _ => false,
                };
                if again {
                    let _ = window.set_title(&window.title().unwrap_or_else(|_| "PiStudio".into()));
                }
            }
        })
        .setup(move |app| {
            let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("PiStudio")
                .inner_size(1320., 860.)
                .min_inner_size(720., 480.)
                .prevent_overflow()
                .center()
                .disable_drag_drop_handler()
                .on_navigation(move |url| {
                    url.origin() == origin || matches!(url.scheme(), "about" | "blob" | "data")
                })
                .on_new_window(|url, _| {
                    if matches!(url.scheme(), "https" | "http" | "mailto") {
                        open_link(&url);
                    }
                    NewWindowResponse::Deny
                });
            // Wry adds the vertical inset to the native 14pt button height.
            // AppKit keeps the button center 16pt above the bottom of that bar.
            #[cfg(target_os = "macos")]
            {
                use tauri::window::{Effect, EffectState, EffectsBuilder};
                const BRAND_CENTER: f64 = 10. + 32. / 2.;
                const EXTRA_HEIGHT: f64 = BRAND_CENTER + 16. - 14.;
                builder = builder
                    .transparent(true)
                    .effects(
                        EffectsBuilder::new()
                            .effect(Effect::UnderWindowBackground)
                            .state(EffectState::Active)
                            .build(),
                    )
                    .hidden_title(true)
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .traffic_light_position(tauri::LogicalPosition::new(7., EXTRA_HEIGHT));
            }
            #[allow(unused_mut)]
            let mut builder = builder.initialization_script(
                include_str!("desktop.js").replace("__OS__", std::env::consts::OS),
            );
            if env::var_os("PISTUDIO_SMOKE").is_some() {
                builder = builder
                    .initialization_script(include_str!("smoke.js"))
                    .on_document_title_changed(move |window, title| {
                        if title.starts_with("PISTUDIO_TEST_") {
                            eprintln!("{title} in {:?}", started.elapsed());
                            let _ = window.close();
                        }
                    });
            }
            builder.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| fail(&e.to_string()));
}
