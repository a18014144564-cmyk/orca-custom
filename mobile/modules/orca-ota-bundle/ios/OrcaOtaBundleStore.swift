import Foundation

public enum OrcaOtaBundleStore {
  private static let maxBootAttempts = 3
  private static let rootDirName = "orca-ota"
  private static let bundlesDirName = "bundles"
  private static let activeFileName = "active.json"
  private static let bootLock = NSLock()
  private static var bootResolved = false
  private static var cachedBootURL: URL?

  static func rootDir() -> URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
    return base.appendingPathComponent(rootDirName, isDirectory: true)
  }

  static func bundlesDir() -> URL {
    return rootDir().appendingPathComponent(bundlesDirName, isDirectory: true)
  }

  static func activeFile() -> URL {
    return rootDir().appendingPathComponent(activeFileName, isDirectory: false)
  }

  static func nativeBuildNumber() -> Int {
    let raw = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0"
    return Int(raw) ?? 0
  }

  private static func readDict() -> [String: Any]? {
    let url = activeFile()
    guard let data = try? Data(contentsOf: url),
      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else {
      return nil
    }
    return obj
  }

  static func clearActive() {
    try? FileManager.default.removeItem(at: activeFile())
    bootLock.lock()
    bootResolved = false
    cachedBootURL = nil
    bootLock.unlock()
  }

  static func stageBundle(_ activeJson: String) throws {
    let dir = rootDir()
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    guard let data = activeJson.data(using: .utf8) else {
      throw NSError(domain: "OrcaOtaBundle", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid UTF-8"])
    }
    try data.write(to: activeFile(), options: .atomic)
    bootLock.lock()
    bootResolved = false
    cachedBootURL = nil
    bootLock.unlock()
  }

  static func markBootHealthy() {
    guard var dict = readDict() else {
      return
    }
    let current = dict["bootAttempts"] as? Int ?? 0
    if current == 0 {
      return
    }
    dict["bootAttempts"] = 0
    if let data = try? JSONSerialization.data(withJSONObject: dict, options: []) {
      try? data.write(to: activeFile(), options: .atomic)
    }
  }

  static func activeInfo() -> [String: Any] {
    let dict = readDict()
    return [
      "activeBuildTag": (dict?["buildTag"] as? String) ?? "",
      "activeOtaSeq": (dict?["otaSeq"] as? Int) ?? 0,
      "nativeVersionCode": nativeBuildNumber(),
      "otaRootDir": rootDir().path
    ]
  }

  // Expo / RN Bridgeless invokes delegate.bundleURL() multiple times during one cold launch.
  // Memoize per process boot so a single launch counts as at most one boot attempt.
  public static func consumeBundleURLForBoot() -> URL? {
    bootLock.lock()
    defer { bootLock.unlock() }
    if bootResolved {
      return cachedBootURL
    }
    bootResolved = true
    cachedBootURL = resolveAndConsumeForBootLocked()
    return cachedBootURL
  }

  private static func resolveAndConsumeForBootLocked() -> URL? {
    guard var dict = readDict() else {
      return nil
    }
    let baseVersion = dict["baseVersionCode"] as? Int ?? -1
    let otaSeq = dict["otaSeq"] as? Int ?? 0
    let attempts = max(0, dict["bootAttempts"] as? Int ?? 0)
    guard let rawPath = dict["bundlePath"] as? String, !rawPath.isEmpty else {
      try? FileManager.default.removeItem(at: activeFile())
      return nil
    }
    if baseVersion != nativeBuildNumber() || otaSeq <= 0 || attempts >= maxBootAttempts {
      try? FileManager.default.removeItem(at: activeFile())
      return nil
    }
    let allowedRoot = bundlesDir().resolvingSymlinksInPath().standardizedFileURL.path
    let candidateURL = URL(fileURLWithPath: rawPath).resolvingSymlinksInPath().standardizedFileURL
    let inside = candidateURL.path.hasPrefix(allowedRoot + "/")
    guard inside, FileManager.default.fileExists(atPath: candidateURL.path) else {
      try? FileManager.default.removeItem(at: activeFile())
      return nil
    }
    dict["bootAttempts"] = attempts + 1
    guard let updated = try? JSONSerialization.data(withJSONObject: dict, options: []) else {
      return nil
    }
    do {
      try updated.write(to: activeFile(), options: .atomic)
    } catch {
      return nil
    }
    return candidateURL
  }
}
