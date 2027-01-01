import Cocoa
import Security

// Both transports carry one outstanding request. A lost reply is never replayed.
protocol Link {
  var origin: String { get }
  func exchange(_ body: Payload) async throws -> Payload
}
final class LocalLink: Link {
  let origin = "本机 PiStudio"
  let handle: FileHandle
  let proof: String
  var buffer = Data()
  init(_ path: String) throws {
    let proofPath = (path as NSString).deletingLastPathComponent + "/proof"
    guard let proof = try? String(contentsOfFile: proofPath, encoding: .utf8)
      .trimmingCharacters(in: .whitespacesAndNewlines), !proof.isEmpty else {
      throw Refusal("本机授权凭据不可用")
    }
    self.proof = proof
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { throw Refusal("无法连接本机") }
    handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8) + [UInt8(0)]
    guard bytes.count <= MemoryLayout.size(ofValue: addr.sun_path) else { throw Refusal("连接路径过长") }
    withUnsafeMutableBytes(of: &addr.sun_path) { $0.copyBytes(from: bytes) }
    let status = withUnsafePointer(to: &addr) { p in
      p.withMemoryRebound(to: sockaddr.self, capacity: 1) {
        Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
      }
    }
    var uid: uid_t = 0
    var gid: gid_t = 0
    guard status == 0, getpeereid(fd, &uid, &gid) == 0, uid == getuid(), gid == getgid()
    else { throw Refusal("本机连接身份不匹配") }
  }
  func exchange(_ body: Payload) async throws -> Payload {
    var message = body
    message["proof"] = proof
    var data = try JSONSerialization.data(withJSONObject: message)
    data.append(10)
    try handle.write(contentsOf: data)
    while !buffer.contains(10) {
      var bytes = [UInt8](repeating: 0, count: 8192)
      let count = recv(handle.fileDescriptor, &bytes, 8192, 0)
      guard buffer.count < 65536, count > 0 else { throw Refusal("连接已断开") }
      buffer.append(contentsOf: bytes.prefix(count))
    }
    let line = buffer.prefix(while: { $0 != 10 })
    buffer.removeFirst(line.count + 1)
    return try JSONSerialization.jsonObject(with: line) as? Payload ?? [:]
  }
}
final class RemoteLink: NSObject, Link, URLSessionTaskDelegate, @unchecked Sendable {
  let origin: String
  let endpoint: URL
  let credential: Data
  lazy var client = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
  init(server: String) throws {
    guard let url = URL(string: server), url.scheme == "https", url.host != nil, url.user == nil,
      url.password == nil,
      url.path.isEmpty || url.path == "/", url.query == nil, url.fragment == nil
    else { throw Refusal("请输入 HTTPS 站点根地址") }
    endpoint = url
    origin = url.absoluteString
    var secret = Data(count: 32)
    guard
      secret.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) })
        == errSecSuccess
    else { throw Refusal("随机源不可用") }
    credential = secret
  }
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) { completionHandler(nil) }
  private var item: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "local.pistudio.control", kSecAttrAccount as String: origin,
    ]
  }
  func revoke() {
    client.invalidateAndCancel()
    SecItemDelete(item as CFDictionary)
  }
  func connect(password: String, code: String) async throws {
    _ = try await post("web-auth", ["password": password])
    var record = item
    record[kSecValueData as String] = credential
    record[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    SecItemDelete(item as CFDictionary)
    guard SecItemAdd(record as CFDictionary, nil) == errSecSuccess else { throw Refusal("无法写入钥匙串") }
    _ = try await exchange(["action": "pair", "code": code])
  }
  func exchange(_ body: Payload) async throws -> Payload {
    var message = body
    message["proof"] = credential.base64EncodedString()
    return try await post("computer-use", message)
  }
  private func post(_ path: String, _ body: Payload) async throws -> Payload {
    var request = URLRequest(
      url: endpoint.appendingPathComponent("api/" + path), timeoutInterval: 9)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (data, response) = try await client.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200, data.count < 65536,
      let value = try JSONSerialization.jsonObject(with: data) as? Payload
    else { throw Refusal("服务器拒绝连接，请检查登录、配对码及有效期") }
    return value
  }
}
