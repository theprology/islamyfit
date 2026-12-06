const {
  withAndroidManifest,
  withMainActivity,
} = require("@expo/config-plugins");
module.exports = function withFloatingPlayback(config) {
  config = withAndroidManifest(config, (config) => {
    const activity = config.modResults.manifest.application[0].activity.find(
      (a) => a.$["android:name"] === ".MainActivity",
    );
    if (!activity)
      throw new Error("MainActivity missing for floating playback");
    activity.$["android:supportsPictureInPicture"] = "true";
    const changes = new Set(
      (activity.$["android:configChanges"] || "").split("|").filter(Boolean),
    );
    ["screenSize", "smallestScreenSize", "screenLayout", "orientation"].forEach(
      (c) => changes.add(c),
    );
    activity.$["android:configChanges"] = [...changes].join("|");
    return config;
  });
  return withMainActivity(config, (config) => {
    if (config.modResults.language !== "kt")
      throw new Error("Floating playback expects Kotlin MainActivity");
    if (!config.modResults.contents.includes("pipPauseDeferred")) {
      config.modResults.contents = config.modResults.contents.replace(
        "class MainActivity : ReactActivity() {",
        `class MainActivity : ReactActivity() {
  private var pipPauseDeferred = false
  private var pipDelegate: DefaultReactActivityDelegate? = null
  override fun onStop() {
    super.onStop()
    if (pipPauseDeferred) expo.modules.floatingplayback.FloatingPlaybackModule.notifyClosed()
    window.decorView.postDelayed({
      if (pipPauseDeferred && (android.os.Build.VERSION.SDK_INT < 26 || !isInPictureInPictureMode)) {
        pipPauseDeferred = false
        pipDelegate?.onPause()
      }
    }, 250)
  }
`,
      );
      const original = "          ){})";
      if (!config.modResults.contents.includes(original))
        throw new Error("React activity delegate template changed");
      config.modResults.contents = config.modResults.contents.replace(
        original,
        `          ) {
            // A visible PiP activity still needs Fabric layout and WebView frames.
            override fun onPause() {
              if (android.os.Build.VERSION.SDK_INT >= 26 && this@MainActivity.isInPictureInPictureMode) {
                pipPauseDeferred = true
              } else {
                pipPauseDeferred = false
                super.onPause()
              }
            }
            override fun onResume() {
              pipPauseDeferred = false
              super.onResume()
            }
          }.also { pipDelegate = it })`,
      );
    }
    if (
      !config.modResults.contents.includes("// Islamyfit floating playback")
    ) {
      const at = config.modResults.contents.lastIndexOf("}");
      config.modResults.contents =
        config.modResults.contents.slice(0, at) +
        `
  // Islamyfit floating playback
  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if (android.os.Build.VERSION.SDK_INT >= 26 && !isInPictureInPictureMode && expo.modules.floatingplayback.FloatingPlaybackModule.enabled && packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
      try { enterPictureInPictureMode(android.app.PictureInPictureParams.Builder().setAspectRatio(android.util.Rational(16, 9)).build()) } catch (_: IllegalStateException) {} catch (_: SecurityException) {}
    }
  }
  override fun onPictureInPictureModeChanged(active: Boolean, config: android.content.res.Configuration) {
    super.onPictureInPictureModeChanged(active, config)
    expo.modules.floatingplayback.FloatingPlaybackModule.notifyMode(active)
  }
` +
        config.modResults.contents.slice(at);
    }
    return config;
  });
};
