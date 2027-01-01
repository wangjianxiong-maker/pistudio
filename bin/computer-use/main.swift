import Carbon
import Cocoa

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
signal(SIGPIPE, SIG_IGN)
let emergency = Notification.Name("PiStudioControlStop")
@MainActor final class Controller: NSObject {
  let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  var target: Target?
  var lease = "", observation = ""
  var frame = CGRect.zero
  var snapshot = Data()
  var expires = Date.distantPast, lastContact = Date(), observed = Date.distantPast
  var hotKey: EventHotKeyRef?
  var alert: NSAlert?
  var remote: RemoteLink?
  var valid: Bool {
    !lease.isEmpty && Date() < expires && Date().timeIntervalSince(lastContact) < 10
  }
  func start() {
    let menu = NSMenu()
    for (title, action) in [
      ("停止控制 ⌃⌥⌘ .", #selector(stop)), ("授权辅助功能", #selector(accessibility)),
      ("授权屏幕录制", #selector(screenRecording)), ("断开并退出", #selector(quit)),
    ] {
      let button = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
      button.target = self
    }
    item.menu = menu
    stop()
    NotificationCenter.default.addObserver(
      self, selector: #selector(stop), name: emergency, object: nil)
    var event = EventTypeSpec(
      eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
    InstallEventHandler(
      GetApplicationEventTarget(),
      { _, _, _ in
        NotificationCenter.default.post(name: emergency, object: nil)
        return noErr
      }, 1, &event, nil, nil)
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
      Task { @MainActor in
        if !self.lease.isEmpty && !self.valid { self.stop() }
      }
    }
  }
  @objc func stop() {
    if alert != nil { app.abortModal() }
    item.button?.toolTip = nil
    if let key = hotKey {
      UnregisterEventHotKey(key)
      hotKey = nil
    }
    lease = ""
    target = nil
    observation = ""
    snapshot = Data()
    item.button?.title = "Pi · 空闲"
  }
  @objc func accessibility() { permission(false) }
  @objc func screenRecording() { permission(true) }
  private func permission(_ screen: Bool) {
    stop()
    if screen {
      _ = CGRequestScreenCaptureAccess()
    } else {
      _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
    }
    NSWorkspace.shared.open(
      URL(
        string: "x-apple.systempreferences:com.apple.preference.security?Privacy_"
          + (screen ? "ScreenCapture" : "Accessibility"))!)
  }
  @objc func quit() {
    stop()
    remote?.revoke()
    app.terminate(nil)
  }
  func prompt(_ dialog: NSAlert) -> Bool {
    alert = dialog
    defer { alert = nil }
    dialog.addButton(withTitle: "取消")
    dialog.addButton(withTitle: "允许")
    app.activate(ignoringOtherApps: true)
    return dialog.runModal() == .alertSecondButtonReturn
  }
  func authorize(_ msg: Payload, _ origin: String) throws {
    stop()
    guard AXIsProcessTrusted(), CGPreflightScreenCaptureAccess() else {
      throw Refusal("请先授权辅助功能和屏幕录制")
    }
    guard msg["protocol"] as? Int == 2, let id = msg["lease"] as? String, !id.isEmpty
    else { throw Refusal("请更新 PiStudio") }
    if remote != nil {
      let dialog = NSAlert()
      dialog.messageText = "允许远程 PiStudio 在本轮跨应用操作？"
      dialog.informativeText =
        "\(origin) · 会话 \(msg["session"] as? String ?? "")\n可启动应用、读取窗口、截图及输入。内容可能发送给模型并保存。最多 5 分钟，按 ⌃⌥⌘ . 停止。"
      guard prompt(dialog) else { throw Refusal("已取消授权") }
    }
    RegisterEventHotKey(
      UInt32(kVK_ANSI_Period), UInt32(controlKey | optionKey | cmdKey),
      EventHotKeyID(signature: 0x5053_5443, id: 1), GetApplicationEventTarget(), 0, &hotKey)
    guard hotKey != nil else { throw Refusal("紧急停止快捷键被占用") }
    lease = id
    expires = Date().addingTimeInterval(300)
    lastContact = Date()
    item.button?.title = "● Pi · 控制中"
    item.button?.toolTip = origin

  }
  func respond(_ msg: Payload, _ origin: String) async throws -> Payload {
    let action = msg["action"] as? String ?? ""
    switch action {
    case "stop":
      stop()
      return [:]
    case "permission":
      guard origin == "本机 PiStudio" else { throw Refusal("请在 Mac 菜单栏授权") }
      permission(msg["kind"] as? String == "screen")
      return [:]
    case "authorize":
      try authorize(msg, origin)
      return ["authorized": true]
    default: break
    }
    guard valid, msg["lease"] as? String == lease, AXIsProcessTrusted(),
      CGPreflightScreenCaptureAccess()
    else {
      stop()
      throw Refusal("授权已结束")
    }
    let activeLease = lease
    if action == "listApps" {
      observation = ""
      return ["apps": Target.applications().map { $0.info }]
    }
    if action == "observe" || action == "windows" {
      observation = ""
      if let query = msg["app"] as? String {
        target = nil
        let apps = try await Target.resolve(
          query, valid: { self.valid && self.lease == activeLease })
        guard valid, lease == activeLease else { throw Refusal("控制已停止") }
        if action == "windows" { return ["windows": apps.map { $0.title }] }
        let title = msg["window"] as? String
        let matches = apps.filter { title == nil || $0.title == title }
        guard matches.count == 1 else { throw Refusal("请使用 windows(app) 获取目标的唯一窗口标题") }
        target = matches[0]
        item.button?.title = "● Pi · \(matches[0].app.localizedName ?? "控制中")"
      } else if msg["window"] != nil || action == "windows" {
        throw Refusal("请提供 app")
      }
    } else if msg["app"] != nil || msg["window"] != nil {
      throw Refusal("切换目标请先 observe")
    }
    guard valid, let t = target else { throw Refusal("请先用 observe(app) 指定应用") }
    let rect = try t.backgroundFrame()
    let previousElements = t.elements
    let inspected = try t.inspect(rect)
    let nodes = inspected.0
    let signature = try JSONSerialization.data(withJSONObject: nodes, options: .sortedKeys)
    if action == "observe" {
      var result: Payload = [
        "window": t.label, "frontmost": (try? t.checkedFrame()) != nil, "width": rect.width,
        "height": rect.height, "elements": nodes,
      ]
      if inspected.1 {
        result["truncated"] = true
        result["note"] = "控件较多，仅显示前部；可使用搜索框或滚动缩小范围后重新观察。"
      }
      if msg["screenshot"] as? Bool == true {
        try t.bindScreenshot(rect)
        result["image"] = try await t.screenshot(rect)
        try t.bindScreenshot(rect)
      }
      let recheck = try t.inspect(rect)
      guard valid, lease == activeLease, try t.backgroundFrame() == rect,
        try JSONSerialization.data(withJSONObject: recheck.0, options: .sortedKeys) == signature
      else { throw Refusal("窗口已经变化") }
      observation = UUID().uuidString
      frame = rect
      observed = Date()
      snapshot = signature
      result["observation"] = observation
      return result
    }
    let previous = observation
    observation = ""
    guard !previous.isEmpty, msg["observation"] as? String == previous, rect == frame,
      snapshot == signature,
      Date().timeIntervalSince(observed) < 60
    else { throw Refusal("请重新观察窗口") }
    guard valid, lease == activeLease, try t.backgroundFrame() == rect else {
      throw Refusal("控制已停止或窗口变化")
    }
    if action == "press" || action == "setValue" {
      try t.semantic(msg, previous: previousElements)
    } else {
      guard try t.checkedFrame() == rect else { throw Refusal("请先将目标置于前台") }
      try t.perform(msg, frame: rect, valid: { self.valid })
    }
    return ["sent": true]
  }
  func run(_ link: Link) async throws {
    var reply: Payload = [:]
    while true {
      var poll: Payload = [
        "action": "poll", "protocol": 2, "name": Host.current().localizedName ?? "Mac",
        "ax": AXIsProcessTrusted(),
        "screen": CGPreflightScreenCaptureAccess(), "lease": lease,
      ]
      poll.merge(reply) { _, new in new }
      reply = [:]
      let msg = try await link.exchange(poll)
      if Date().timeIntervalSince(lastContact) >= 10 { stop() }
      lastContact = Date()
      if msg["action"] as? String == "quit" { return }
      guard let id = msg["id"] as? String else { continue }
      reply["id"] = id
      do { reply["result"] = try await respond(msg, link.origin) } catch {
        reply["error"] = error.localizedDescription
      }
    }
  }
  @objc func fixtureClicked(_ sender: NSButton) { sender.title = "已点击" }
  func launch() async {
    if CommandLine.arguments.contains("--fixture") {
      let window = NSWindow(
        contentRect: NSRect(x: 300, y: 300, width: 420, height: 190),
        styleMask: [.titled, .closable], backing: .buffered, defer: false)
      window.title = "PiStudio Control Test"
      let input = NSTextView(frame: NSRect(x: 20, y: 80, width: 380, height: 80))
      input.isRichText = false
      window.contentView?.addSubview(input)
      let button = NSButton(title: "确认测试", target: nil, action: nil)
      button.frame = NSRect(x: 20, y: 20, width: 120, height: 32)
      button.target = self
      button.action = #selector(fixtureClicked)
      window.contentView?.addSubview(button)
      window.isReleasedWhenClosed = false
      app.setActivationPolicy(.regular)
      window.makeKeyAndOrderFront(nil)
      while window.isVisible { try? await Task.sleep(nanoseconds: 500_000_000) }
      quit()
      return
    }
    do {
      if CommandLine.arguments.count == 2 {
        try await run(LocalLink(CommandLine.arguments[1]))
      } else {
        let dialog = NSAlert()
        let address = NSTextField()
        let code = NSTextField()
        let password = NSSecureTextField()
        address.placeholderString = "https://你的 PiStudio 地址"
        code.placeholderString = "配对码"
        password.placeholderString = "PiStudio Web 密码"
        let fields = NSStackView(views: [address, code, password])
        fields.orientation = .vertical
        fields.alignment = .width
        fields.frame = NSRect(x: 0, y: 0, width: 320, height: 90)
        dialog.messageText = "配对远程 PiStudio"
        dialog.informativeText = "仅连接你信任的 HTTPS 站点。请与浏览器核对站点和配对码。配对后仍需在本机批准每轮跨应用控制。"
        dialog.accessoryView = fields
        guard prompt(dialog) else {
          quit()
          return
        }
        let link = try RemoteLink(server: address.stringValue)
        remote = link
        try await link.connect(password: password.stringValue, code: code.stringValue)
        password.stringValue = ""
        try await run(link)
      }
    } catch {
      stop()
      if CommandLine.arguments.count != 2 { NSAlert(error: error).runModal() }
    }
    quit()
  }
}
Task { @MainActor in
  let controller = Controller()
  controller.start()
  await controller.launch()
}
app.run()
