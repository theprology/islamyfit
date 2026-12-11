import ExpoModulesCore
import AVFoundation
import AVKit
import WebKit

private final class PlaybackWebViewReference {
  weak var value: WKWebView?
  init(_ value: WKWebView) { self.value = value }
}

public class FloatingPlaybackModule: Module {
  private var surfaces: [String: PlaybackWebViewReference] = [:]
  private var configured = false
  private func surface(_ id: String, in view: UIView) -> UIView? {
    if view.accessibilityIdentifier == id { return view }
    for child in view.subviews { if let result = surface(id, in: child) { return result } }
    return nil
  }
  private func webView(in view: UIView) -> WKWebView? {
    if let web = view as? WKWebView { return web }
    for child in view.subviews { if let web = webView(in: child) { return web } }
    return nil
  }
  public func definition() -> ModuleDefinition {
    Name("FloatingPlayback")
    Function("diagnostics") {
      return ["thermalState": ProcessInfo.processInfo.thermalState.rawValue,
              "lowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled,
              "outputVolume": AVAudioSession.sharedInstance().outputVolume] as [String: Any]
    }
    Function("isSupported") { AVPictureInPictureController.isPictureInPictureSupported() }
    AsyncFunction("suspendMedia") { (key: String, suspended: Bool, promise: Promise) in
      let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }
      let view = windows.compactMap { self.surface("noor-webview:" + key, in: $0) }.first
      let attached = view.flatMap { self.webView(in: $0) }
      let previous = self.surfaces[key]?.value
      guard let web = attached ?? previous else {
        // A previously registered WKWebView that has deallocated cannot play
        // media. Detached live views (including PiP) remain reachable weakly.
        if suspended && self.surfaces[key] != nil { promise.resolve() }
        else { promise.reject("ERR_PLAYBACK_SURFACE", "The playback surface is unavailable.") }
        return
      }
      let apply = {
        self.surfaces[key] = PlaybackWebViewReference(web)
        web.setAllMediaPlaybackSuspended(suspended) { promise.resolve() }
      }
      // If the React surface recreated its WKWebView, stop the old one before
      // registering/resuming its replacement under the same surface key.
      if let previous, previous !== web {
        previous.setAllMediaPlaybackSuspended(true) { apply() }
      } else { apply() }
    }.runOnQueue(.main)
    AsyncFunction("configure") { (enabled: Bool) in
      guard enabled != self.configured else { return }
      let session = AVAudioSession.sharedInstance()
      if enabled {
        try session.setCategory(.playback, mode: .moviePlayback)
        try session.setActive(true)
      } else {
        try session.setActive(false, options: .notifyOthersOnDeactivation)
      }
      self.configured = enabled
    }.runOnQueue(.main)
  }
}
