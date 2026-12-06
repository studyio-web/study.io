package com.studyio.app

import android.content.Context
import android.util.Log
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

class TimerKeepAliveWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    companion object {
        private const val TAG = "TimerNotif"
        private const val UNIQUE_WORK_NAME = "studyio_timer_keepalive"

        fun enqueue(context: Context) {
            try {
                val request = PeriodicWorkRequestBuilder<TimerKeepAliveWorker>(15, TimeUnit.MINUTES)
                    .build()
                WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
                    UNIQUE_WORK_NAME,
                    ExistingPeriodicWorkPolicy.KEEP,
                    request
                )
                Log.d(TAG, "TimerKeepAliveWorker enqueued unique periodic job (15m)")
            } catch (e: Exception) {
                Log.w(TAG, "Failed to enqueue TimerKeepAliveWorker: ${e.message}")
            }
        }

        fun cancel(context: Context) {
            try {
                WorkManager.getInstance(context.applicationContext).cancelUniqueWork(UNIQUE_WORK_NAME)
                Log.d(TAG, "TimerKeepAliveWorker cancelled unique periodic job")
            } catch (e: Exception) {
                Log.w(TAG, "Failed to cancel TimerKeepAliveWorker: ${e.message}")
            }
        }
    }

    override fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        val wasRunning = prefs.getBoolean("is_running", false)
        val wasPaused = prefs.getBoolean("is_paused", false)
        val wasCompleted = prefs.getBoolean("is_completed", false)
        val sessionId = prefs.getString("session_id", "") ?: ""

        Log.d(
            TAG,
            "TimerKeepAliveWorker.doWork: running=$wasRunning paused=$wasPaused completed=$wasCompleted sessionId=$sessionId"
        )

        if ((wasRunning || wasPaused) && !wasCompleted) {
            TimerForegroundService.recoverNotification(applicationContext, allowFgsStart = true)
        } else {
            cancel(applicationContext)
        }
        return Result.success()
    }
}
