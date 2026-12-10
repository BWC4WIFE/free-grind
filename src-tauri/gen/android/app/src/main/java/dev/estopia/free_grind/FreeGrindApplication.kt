package dev.estopia.free_grind

import android.app.Application
import java.util.concurrent.Executors

class FreeGrindApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    MainActivity.loadPersistedNotificationPreferences(this)
    MainActivity.ensureFirebaseInitialized(this)
    Executors.newSingleThreadExecutor().execute {
      try {
        NotificationPoster.ensureNotificationChannels(this)
      } finally {
        // One-shot startup channel prep.
      }
    }
  }
}
