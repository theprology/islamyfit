package expo.modules.floatingplayback

import android.app.PictureInPictureParams
import android.content.pm.PackageManager
import android.os.Build
import android.util.Rational
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues

class FloatingPlaybackModule : Module() {
  companion object {
    var enabled = false
    var active = false
    var changed: ((Boolean) -> Unit)? = null
    var closed: (() -> Unit)? = null
    fun notifyClosed() { active = false; closed?.invoke() }
    fun notifyMode(value: Boolean) { active = value; changed?.invoke(value) }
  }
  override fun definition() = ModuleDefinition {
    Name("FloatingPlayback")
    Events("onChange")
    OnCreate {
      changed = { value -> sendEvent("onChange", mapOf("active" to value)) }
      closed = { sendEvent("onChange", mapOf("active" to false, "closed" to true)) }
    }
    OnDestroy { enabled = false; changed = null; closed = null }
    AsyncFunction("configure") { value: Boolean ->
      enabled = value
      val activity = appContext.currentActivity
      if (activity != null && Build.VERSION.SDK_INT >= 31 && activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
        activity.runOnUiThread {
          try { activity.setPictureInPictureParams(PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).setAutoEnterEnabled(value).build()) } catch (_: IllegalStateException) { enabled = false } catch (_: SecurityException) { enabled = false }
        }
      }
    }
    AsyncFunction("enter") {
      val activity = appContext.currentActivity
      if (activity == null || Build.VERSION.SDK_INT < 26 || !activity.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) false
      else {
        try { activity.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(16, 9)).build()) } catch (_: IllegalStateException) { false } catch (_: SecurityException) { false }
      }
    }
      .runOnQueue(Queues.MAIN)
    Function("isActive") { active }
  }
}
