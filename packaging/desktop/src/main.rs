use std::{
    env,
    io::{BufRead, BufReader},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, Modifiers, ShortcutState};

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

#[derive(Clone)]
struct QuickConfig {
    url: tauri::Url,
    origin: String,
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = app.show();
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
fn choose_project(window: tauri::WebviewWindow, config: tauri::State<'_, QuickConfig>) -> Result<Option<String>, String> {
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
    let url = window.url().map_err(|error| error.to_string())?;
    if window.label() != "main" || url.origin().ascii_serialization() != config.origin {
        return Err("Invalid project picker origin".into());
    }
    let main = objc2::MainThreadMarker::new().ok_or("Project picker requires main thread")?;
    let panel = NSOpenPanel::openPanel(main);
    panel.setCanChooseFiles(false);
    panel.setCanChooseDirectories(true);
    panel.setAllowsMultipleSelection(false);
    panel.setCanCreateDirectories(true);
    if panel.runModal() != NSModalResponseOK {
        return Ok(None);
    }
    Ok(panel.URL().and_then(|url| url.path()).map(|path| path.to_string()))
}

#[cfg(target_os = "macos")]
mod quick_panel;

#[cfg(not(target_os = "macos"))]
fn position_quick(window: &tauri::WebviewWindow, height: f64) {
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let width = 500_f64.min(area.size.width as f64 / scale);
        let height = height.min(area.size.height as f64 / scale);
        let x = area.position.x as f64 / scale + (area.size.width as f64 / scale - width) / 2.;
        let y = area.position.y as f64 / scale + (area.size.height as f64 / scale - height - 64.).max(0.);
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
        let _ = window.set_position(tauri::LogicalPosition::new(x, y));
    }
}

fn toggle_quick(app: &AppHandle) {
    request_quick(app, true);
}

fn show_quick(app: &AppHandle) {
    request_quick(app, false);
}

fn request_quick(app: &AppHandle, toggle: bool) {
    if let Some(window) = app.get_webview_window("quick") {
        #[cfg(target_os = "macos")]
        quick_panel::present(&window, toggle);
        #[cfg(not(target_os = "macos"))]
        if toggle && window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
            let _ = window.hide();
        } else {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        return;
    }
    let config = app.state::<QuickConfig>().inner().clone();
    let allowed_origin = config.origin.clone();
    // Keep the webview hidden through the first empty page and theme paint.
    let first_draft = std::sync::atomic::AtomicBool::new(true);
    let builder = WebviewWindowBuilder::new(app, "quick", WebviewUrl::External(config.url))
        .title("PiStudio")
        .inner_size(500., 654.)
        .visible(false)
        .focused(false)
        .resizable(false)
        .initialization_script("window.__PI_QUICK__ = true;")
        // Only the quick webview can request these local window operations.
        .on_document_title_changed(move |window, title| match title.as_str() {
            "PiStudio Quick Hide" | "PiStudio Quick Main" => {
                #[cfg(target_os = "macos")]
                quick_panel::hide(&window);
                #[cfg(not(target_os = "macos"))]
                let _ = window.hide();
                if title == "PiStudio Quick Main" {
                    show_main(window.app_handle());
                }
            }
            "PiStudio Quick Chat" | "PiStudio Quick Draft"
                if first_draft.swap(false, std::sync::atomic::Ordering::Relaxed) => {
                #[cfg(target_os = "macos")]
                quick_panel::present(&window, false);
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            _ => {}
        })
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            url.origin().ascii_serialization() == allowed_origin
                || matches!(url.scheme(), "about" | "blob" | "data")
        })
        .on_new_window(|url, _| {
            if matches!(url.scheme(), "https" | "http" | "mailto") {
                open_link(&url);
            }
            NewWindowResponse::Deny
        });
    #[cfg(target_os = "macos")]
    let builder = builder.initialization_script(include_str!("quick-panel.js"));
    match builder.build() {
        Ok(_window) => {
            #[cfg(not(target_os = "macos"))]
            position_quick(&_window, 654.);
        }
        Err(error) => eprintln!("PiStudio: failed to open quick window: {error}"),
    }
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
    let quick_url = tauri::Url::parse(&format!("http://127.0.0.1:{port}/?quick=1")).unwrap();
    let origin = url.origin();
    let origin_string = origin.ascii_serialization();
    eprintln!("PiStudio service {port} ready in {:?}", started.elapsed());
    thread::spawn(move || {
        let _ = server.wait();
        fail("本地服务已停止，请重新打开 PiStudio。");
    });
    let shortcut_plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_shortcuts(["alt+space"])
        .unwrap_or_else(|error| fail(&format!("无法注册快捷键 Alt+Space：{error}")))
        .with_handler(|app, shortcut, event| {
            use std::sync::atomic::{AtomicBool, Ordering};
            static HELD: AtomicBool = AtomicBool::new(false);
            if shortcut.matches(Modifiers::ALT, Code::Space) {
                let pressed = event.state() == ShortcutState::Pressed;
                if !HELD.swap(pressed, Ordering::Relaxed) && pressed {
                    toggle_quick(app);
                }
            }
        })
        .build();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.invoke_handler(tauri::generate_handler![choose_project, quick_panel::drag_quick]);
    builder.plugin(shortcut_plugin)
        // macOS puts the traffic lights back to their default place whenever it
        // lays the title bar out again (a move to another display, a change of
        // scale, a zoom). Setting the title makes it apply ours once more.
        .on_window_event(|window, event| {
            if window.label() != "main" { return; }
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
            app.manage(QuickConfig {
                url: quick_url,
                origin: origin_string,
            });
            let quick_item = MenuItem::with_id(app, "show-quick", "打开快捷窗口", true, None::<&str>)?;
            let main_item = MenuItem::with_id(app, "show-main", "打开主窗口", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 PiStudio", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quick_item, &main_item, &quit_item])?;
            let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?;
            TrayIconBuilder::new()
                .icon(tray_icon)
                .tooltip("PiStudio")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show-quick" => show_quick(app),
                    "show-main" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_quick(tray.app_handle());
                    }
                })
                .build(app)?;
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
            let mut builder = builder.initialization_script(
                include_str!("desktop.js").replace("__OS__", std::env::consts::OS),
            ).initialization_script(
                include_str!("project-picker.js").replace("__OS__", std::env::consts::OS),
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
