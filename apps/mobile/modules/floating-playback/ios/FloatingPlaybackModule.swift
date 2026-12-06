import ExpoModulesCore
import AVFoundation
import AVKit

public class FloatingPlaybackModule: Module {
  private var configured = false
  public func definition() -> ModuleDefinition {
    Name("FloatingPlayback")
    Function("isSupported") { AVPictureInPictureController.isPictureInPictureSupported() }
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
