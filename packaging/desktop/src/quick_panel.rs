//! Tauri owns the webview, but its regular NSWindow stays hidden. A nonactivating
//! NSPanel can take keyboard input without bringing the application's windows forward.
use objc2::{define_class, msg_send, rc::Retained, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSFloatingWindowLevel, NSPanel, NSScreen, NSView,
    NSWindowCollectionBehavior, NSWindowStyleMask,
};
use std::cell::OnceCell;
use tauri::WebviewWindow;

define_class!(
    #[unsafe(super(NSPanel))]
    #[thread_kind = MainThreadOnly]
    #[name = "PiStudioQuickPanel"]
    struct QuickPanel;

    impl QuickPanel {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key(&self) -> bool { true }

        #[unsafe(method(canBecomeMainWindow))]
        fn can_become_main(&self) -> bool { false }
    }
);

thread_local! {
    static PANEL: OnceCell<Retained<QuickPanel>> = const { OnceCell::new() };
}

fn new_panel(mtm: MainThreadMarker, view: &NSView) -> Retained<QuickPanel> {
    let mut frame = view.frame();
    if let Some(screen) = NSScreen::mainScreen(mtm) {
        let area = screen.visibleFrame();
        frame.size.width = 500_f64.min(area.size.width);
        frame.size.height = 654_f64.min(area.size.height);
        frame.origin.x = area.origin.x + (area.size.width - frame.size.width) / 2.;
        frame.origin.y = area.origin.y + (area.size.height - frame.size.height).min(64.);
    }
    // NonactivatingPanel must be supplied to init, before AppKit registers the window.
    let allocated = QuickPanel::alloc(mtm).set_ivars(());
    let panel: Retained<QuickPanel> = unsafe {
        msg_send![super(allocated), initWithContentRect: frame,
            styleMask: NSWindowStyleMask::NonactivatingPanel,
            backing: NSBackingStoreType::Buffered, defer: false]
    };
    panel.setFloatingPanel(true);
    panel.setHidesOnDeactivate(false);
    panel.setBecomesKeyOnlyIfNeeded(false);
    panel.setHasShadow(false);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    view.removeFromSuperview();
    panel.setContentView(Some(view));
    panel
}

pub fn present(window: &WebviewWindow, toggle: bool) {
    let _ = window.with_webview(move |webview| {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        // Tauri's `inner` is the WKWebView retained by the live webview on this thread.
        let view = unsafe { &*webview.inner().cast::<NSView>() };
        PANEL.with(|slot| {
            let panel = slot.get_or_init(|| new_panel(mtm, view));
            if toggle && panel.isVisible() {
                panel.orderOut(None);
                return;
            }
            panel.setLevel(NSFloatingWindowLevel);
            panel.orderFrontRegardless();
            panel.makeKeyWindow();
            panel.makeFirstResponder(Some(view));
        });
    });
}

fn with_panel(window: &WebviewWindow, action: impl FnOnce(&QuickPanel) + Send + 'static) {
    let _ = window.run_on_main_thread(move || {
        PANEL.with(|slot| {
            if let Some(panel) = slot.get() {
                action(panel);
            }
        });
    });
}

pub fn hide(window: &WebviewWindow) {
    with_panel(window, |panel| panel.orderOut(None));
}

#[tauri::command]
pub fn drag_quick(window: WebviewWindow) {
    if window.label() == "quick" {
        with_panel(&window, |panel| {
            if let Some(event) = panel.currentEvent() {
                panel.performWindowDragWithEvent(&event);
            }
        });
    }
}
