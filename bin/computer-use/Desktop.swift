import ApplicationServices
import Cocoa
import ScreenCaptureKit

typealias Payload = [String: Any]
struct Refusal: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
    return nil
  }
  return value
}
func element(_ parent: AXUIElement, _ name: String) -> AXUIElement? {
  guard let value = attribute(parent, name), CFGetTypeID(value) == AXUIElementGetTypeID() else {
    return nil
  }
  return (value as! AXUIElement)
}
func bounds(_ window: AXUIElement) -> CGRect? {
  var p = CGPoint.zero
  var s = CGSize.zero
  guard let pos = attribute(window, kAXPositionAttribute), CFGetTypeID(pos) == AXValueGetTypeID(),
    let size = attribute(window, kAXSizeAttribute), CFGetTypeID(size) == AXValueGetTypeID(),
    AXValueGetValue(pos as! AXValue, .cgPoint, &p), AXValueGetValue(size as! AXValue, .cgSize, &s)
  else { return nil }
  return CGRect(origin: p, size: s)
}
// Stage Manager exposes thumbnails in the window list while AX keeps the
// original window size. Only use an unambiguous geometry match for pixels.
func matchingWindowID(_ windows: [Payload], pid: pid_t, frame: CGRect) -> CGWindowID? {
  let ids = windows.compactMap { item -> CGWindowID? in
    guard item[kCGWindowOwnerPID as String] as? Int32 == pid,
      item[kCGWindowLayer as String] as? Int == 0,
      item[kCGWindowIsOnscreen as String] as? Bool == true,
      let rect = item[kCGWindowBounds as String] as? NSDictionary,
      let actual = CGRect(dictionaryRepresentation: rect),
      abs(actual.minX - frame.minX) < 1, abs(actual.minY - frame.minY) < 1,
      abs(actual.maxX - frame.maxX) < 1, abs(actual.maxY - frame.maxY) < 1
    else { return nil }
    return item[kCGWindowNumber as String] as? UInt32
  }
  return ids.count == 1 ? ids.first : nil
}

final class Target {
  let app: NSRunningApplication
  let window: AXUIElement
  private var captureID: CGWindowID?
  let label: String
  init(app: NSRunningApplication, window: AXUIElement, label: String) {
    self.app = app
    self.window = window
    self.label = label
  }
  private(set) var elements = [AXUIElement]()
  private static let blocked: Set<String> = [
    "com.apple.systempreferences", "com.apple.securityagent", "com.apple.passwords",
    "com.apple.keychainaccess", "local.pistudio.desktop", "local.pistudio.control",
    "com.apple.loginwindow", "com.apple.authorizationhost", "com.apple.coreauthui",
  ]
  struct Application {
    let name: String
    let id: String
    let url: URL
    let running: NSRunningApplication?
    var info: Payload { ["name": name, "bundle": id, "running": running != nil] }
    func matches(_ query: String) -> Bool {
      [name, id, url.deletingPathExtension().lastPathComponent].contains {
        $0.caseInsensitiveCompare(query) == .orderedSame
      }
    }
  }
  static func applications() -> [Application] {
    let files = FileManager.default
    var apps = [Application]()
    var seen = Set<URL>()
    for app in NSWorkspace.shared.runningApplications {
      guard app.processIdentifier != getpid(), app.activationPolicy == .regular,
        let url = app.bundleURL, let id = app.bundleIdentifier, let name = app.localizedName,
        !blocked.contains(id.lowercased()) || id == "local.pistudio.control"
      else { continue }
      seen.insert(url.resolvingSymlinksInPath())
      apps.append(Application(name: name, id: id, url: url, running: app))
    }
    let roots = [
      "/Applications", "/System/Applications", "/System/Applications/Utilities",
      "/Applications/Utilities",
      files.homeDirectoryForCurrentUser.appendingPathComponent("Applications").path,
    ]
    for root in roots {
      for url
        in (try? files.contentsOfDirectory(
          at: URL(fileURLWithPath: root),
          includingPropertiesForKeys: [.localizedNameKey], options: .skipsHiddenFiles)) ?? []
      {
        guard url.pathExtension == "app", seen.insert(url.resolvingSymlinksInPath()).inserted,
          let bundle = Bundle(url: url), let id = bundle.bundleIdentifier,
          !blocked.contains(id.lowercased()),
          bundle.object(forInfoDictionaryKey: "LSUIElement") as? Bool != true
        else { continue }
        let name = files.displayName(atPath: url.path)
        apps.append(
          Application(
            name: name.hasSuffix(".app") ? String(name.dropLast(4)) : name,
            id: id, url: url, running: nil))
      }
    }
    return apps
  }
  @MainActor static func resolve(_ query: String, valid: () -> Bool) async throws -> [Target] {
    let matches = applications().filter { $0.matches(query) }
    guard matches.count == 1, let match = matches.first else {
      throw Refusal(matches.isEmpty ? "没有找到应用，请用 listApps 确认名称" : "应用名称不唯一，请用 bundle ID 指定")
    }
    guard valid() else { throw Refusal("控制已停止") }
    let app: NSRunningApplication
    if let existing = match.running {
      app = existing
    } else {
      let config = NSWorkspace.OpenConfiguration()
      config.activates = false
      config.addsToRecentItems = false
      app = try await NSWorkspace.shared.openApplication(at: match.url, configuration: config)
    }
    guard app.bundleIdentifier == match.id, app.processIdentifier != getpid() else {
      throw Refusal("应用身份变化")
    }
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 0.5)
    for _ in 0..<25 {
      guard valid(), !app.isTerminated else { throw Refusal("控制结束或应用已退出") }
      var targets = [Target]()
      for window in attribute(ax, kAXWindowsAttribute) as? [AXUIElement] ?? [] {
        guard let frame = bounds(window), frame.width > 30, frame.height > 30 else { continue }
        let title = attribute(window, kAXTitleAttribute) as? String ?? ""
        if match.id == "local.pistudio.control" && title != "PiStudio Control Test" { continue }
        let label =
          title.isEmpty || title == match.name ? match.name : "\(match.name) · \(title.prefix(80))"
        targets.append(Target(app: app, window: window, label: label))
      }
      if !targets.isEmpty { return targets }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    throw Refusal("没有可访问的应用窗口")
  }
  var title: String { attribute(window, kAXTitleAttribute) as? String ?? "" }
  func backgroundFrame() throws -> CGRect {
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    guard !app.isTerminated, let windows = attribute(ax, kAXWindowsAttribute) as? [AXUIElement],
      windows.contains(where: { CFEqual(window, $0) }), let frame = bounds(window),
      attribute(window, kAXModalAttribute) as? Bool != true,
      (attribute(window, "AXSheets") as? [AXUIElement] ?? []).isEmpty
    else { throw Refusal("目标窗口已关闭或正在请求确认") }
    return frame
  }
  func bindScreenshot(_ frame: CGRect) throws {
    guard
      let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], 0)
        as? [Payload],
      let id = matchingWindowID(windows, pid: app.processIdentifier, frame: frame),
      captureID == nil || captureID == id
    else { throw Refusal("无法唯一确定截图窗口，请使用控件信息") }
    captureID = id
  }
  func checkedFrame() throws -> CGRect {
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    guard !app.isTerminated, app.isActive, let current = element(ax, kAXFocusedWindowAttribute),
      CFEqual(current, window),
      let frame = bounds(window),
      let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], 0)
        as? [Payload],
      let id = matchingWindowID(windows, pid: app.processIdentifier, frame: frame),
      captureID == nil || captureID == id
    else { throw Refusal("请将获准窗口置于前台并重新观察") }
    captureID = id
    return frame
  }
  func inspect(_ frame: CGRect) throws -> ([Payload], Bool) {
    elements.removeAll()
    var list = [Payload]()
    var queue = [window]
    var cursor = 0
    let until = ProcessInfo.processInfo.systemUptime + 6
    var truncated = false
    while cursor < queue.count {
      if cursor >= 700 || ProcessInfo.processInfo.systemUptime >= until {
        truncated = true
        break
      }
      let node = queue[cursor]
      cursor += 1
      guard let role = attribute(node, kAXRoleAttribute) as? String else { continue }
      let sub = attribute(node, kAXSubroleAttribute) as? String
      if sub == kAXSecureTextFieldSubrole || role == "AXSecureTextField"
        || attribute(node, "AXProtectedContent") as? Bool == true
      {
        // Skip password fields and protected subtrees. Ordinary text fields in
        // apps such as Notes have no subrole and stay available.
        continue
      }
      var entry: Payload = ["role": role, "index": elements.count]
      elements.append(node)
      if [kAXStaticTextRole, kAXTextAreaRole, kAXTextFieldRole].contains(role),
        let value = attribute(node, kAXValueAttribute) as? String
      {
        entry["text"] = String(value.prefix(250))
      }
      if let title = [kAXTitleAttribute, kAXDescriptionAttribute].compactMap({
        attribute(node, $0) as? String
      }).first(where: { !$0.isEmpty }) {
        entry["label"] = String(title.prefix(120))
      }
      if let rect = bounds(node) {
        entry["rect"] = [rect.minX - frame.minX, rect.minY - frame.minY, rect.width, rect.height]
      }
      list.append(entry)
      var children: CFTypeRef?
      let status = AXUIElementCopyAttributeValue(node, kAXChildrenAttribute as CFString, &children)
      if status == .success, let nodes = children as? [AXUIElement] {
        queue.append(contentsOf: nodes)
      }
    }
    return (list, truncated)
  }
  func screenshot(_ frame: CGRect) async throws -> String {
    let failure = Refusal("请检查屏幕录制权限或缩小窗口")
    guard let id = captureID, CGPreflightScreenCaptureAccess() else { throw failure }
    let data: Data
    if #available(macOS 14, *) {
      let items = try await SCShareableContent.excludingDesktopWindows(
        true, onScreenWindowsOnly: true)
      guard
        let item = items.windows.first(where: {
          $0.windowID == id && $0.owningApplication?.processID == app.processIdentifier
        })
      else { throw failure }
      let config = SCStreamConfiguration()
      config.width = Int(frame.width)
      config.height = Int(frame.height)
      config.showsCursor = false
      config.ignoreShadowsSingleWindow = true
      let image = try await SCScreenshotManager.captureImage(
        contentFilter: SCContentFilter(desktopIndependentWindow: item), configuration: config)
      guard
        let bytes = NSBitmapImageRep(cgImage: image).representation(
          using: .jpeg, properties: [.compressionFactor: 0.72])
      else { throw failure }
      data = bytes
    } else {
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(
        at: dir, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
      defer { try? FileManager.default.removeItem(at: dir) }
      let file = dir.appendingPathComponent("window.jpg")
      let capture = Process()
      capture.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
      capture.arguments = ["-x", "-o", "-l", String(id), "-t", "jpg", file.path]
      try capture.run()
      capture.waitUntilExit()
      guard capture.terminationStatus == 0 else { throw failure }
      data = try Data(contentsOf: file)
    }
    guard data.count < 2_500_000 else { throw failure }
    return data.base64EncodedString()
  }
  func semantic(_ request: Payload, previous: [AXUIElement]) throws {
    guard let index = request["index"] as? Int, elements.indices.contains(index),
      previous.indices.contains(index), CFEqual(elements[index], previous[index])
    else { throw Refusal("控件已变化，请重新观察") }
    let node = elements[index]
    guard let owner = element(node, kAXWindowAttribute), CFEqual(owner, window),
      attribute(node, kAXEnabledAttribute) as? Bool != false
    else { throw Refusal("控件不可用") }
    let result: AXError
    if request["action"] as? String == "press" {
      result = AXUIElementPerformAction(node, kAXPressAction as CFString)
    } else {
      var writable = DarwinBoolean(false)
      guard let role = attribute(node, kAXRoleAttribute) as? String,
        [kAXTextFieldRole, kAXTextAreaRole].contains(role), let text = request["text"] as? String,
        text.count <= 4096,
        attribute(node, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
        attribute(node, "AXProtectedContent") as? Bool != true,
        AXUIElementIsAttributeSettable(node, kAXValueAttribute as CFString, &writable) == .success,
        writable.boolValue
      else { throw Refusal("控件不支持直接写入") }
      result = AXUIElementSetAttributeValue(node, kAXValueAttribute as CFString, text as CFString)
    }
    guard result == .success else { throw Refusal("操作未确认，请重新观察，不要重复投递") }
  }
  func perform(_ request: Payload, frame: CGRect, valid: () -> Bool) throws {
    let pid = app.processIdentifier
    func point(_ x: String, _ y: String) throws -> CGPoint {
      guard let a = request[x] as? Int, let b = request[y] as? Int else { throw Refusal("缺少窗口坐标") }
      let p = CGPoint(x: frame.minX + CGFloat(a), y: frame.minY + CGFloat(b))
      var hit: AXUIElement?
      guard frame.contains(p),
        AXUIElementCopyElementAtPosition(
          AXUIElementCreateSystemWide(), Float(p.x), Float(p.y), &hit) == .success,
        let hit, let w = element(hit, kAXWindowAttribute), CFEqual(w, window)
      else { throw Refusal("目标点不在授权窗口或被遮挡") }
      return p
    }
    guard let action = request["action"] as? String else { throw Refusal("缺少操作") }
    let denied = Refusal("窗口或授权已变化，请重新观察")
    func post(_ event: CGEvent?) throws {
      guard let event, valid(), try checkedFrame() == frame else { throw denied }
      event.postToPid(pid)
    }
    switch action {
    case "click", "drag":
      let p = try point("x", "y")
      let end = action == "drag" ? try point("toX", "toY") : p
      guard
        let up = CGEvent(
          mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: end,
          mouseButton: .left)
      else { throw denied }
      try post(
        CGEvent(
          mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p,
          mouseButton: .left))
      defer { up.postToPid(pid) }
      if action == "drag" {
        try post(
          CGEvent(
            mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: end,
            mouseButton: .left))
      }
    case "scroll":
      guard let delta = request["delta"] as? Int32, (-50...50).contains(delta) else {
        throw Refusal("滚动范围无效")
      }
      let event = CGEvent(
        scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: delta, wheel2: 0,
        wheel3: 0)
      event?.location = try point("x", "y")
      try post(event)
    case "type", "key":
      guard let field = element(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute),
        let owner = element(field, kAXWindowAttribute), CFEqual(owner, window),
        let role = attribute(field, kAXRoleAttribute) as? String,
        [kAXTextFieldRole, kAXTextAreaRole].contains(role),
        attribute(field, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
        attribute(field, "AXProtectedContent") as? Bool != true
      else { throw denied }
      if action == "type" {
        guard let text = request["text"] as? String, text.utf8.count <= 4096, valid(),
          try checkedFrame() == frame,
          AXUIElementSetAttributeValue(
            field, kAXSelectedTextAttribute as CFString, text as CFString) == .success
        else { throw Refusal("此输入框不支持无障碍文本插入") }
      } else {
        let keys: [String: CGKeyCode] = [
          "return": 36, "tab": 48, "delete": 51, "escape": 53, "left": 123, "right": 124,
          "down": 125, "up": 126,
        ]
        guard let code = keys[request["key"] as? String ?? ""],
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
        else { throw denied }
        try post(CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true))
        up.postToPid(pid)
      }
    default: throw Refusal("不支持的操作")
    }
  }
}
