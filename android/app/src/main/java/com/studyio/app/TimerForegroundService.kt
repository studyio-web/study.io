package com.studyio.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

class TimerForegroundService : Service() {

    companion object {
        private const val TAG = "TimerForegroundService"
        const val CHANNEL_ID_RUNNING = "timer_running_live"
        const val CHANNEL_ID_ALERTS = "timer_alerts"
        const val NOTIFICATION_ID_RUNNING = 1001
        const val NOTIFICATION_ID_FINISHED = 1002
        const val NOTIFICATION_ID_BLOCKED_ALERT = 9999

        @JvmStatic
        fun showBlockedNotification(
            context: Context,
            appName: String,
            isUltra: Boolean = false,
            isUninstallShield: Boolean = false
        ) {
            // Disabled: the BlockedAppActivity popup alone is sufficient without a heads-up notification.
            return
            try {
                val title = if (isUninstallShield) "Settings & Deletion Locked" else "Blocked by Study.io"
                val text = when {
                    isUninstallShield -> "Settings and app management are locked during Ultra Strict Mode"
                    isUltra -> "$appName is blocked during Ultra Strict Mode"
                    else -> "$appName is blocked during Strict Mode"
                }

                val launchIntent = Intent(context, MainActivity::class.java).apply {
                    action = Intent.ACTION_MAIN
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP
                    putExtra("tab", "timer")
                }
                val pendingIntent = PendingIntent.getActivity(
                    context,
                    NOTIFICATION_ID_BLOCKED_ALERT,
                    launchIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    val channel = NotificationChannel(
                        CHANNEL_ID_ALERTS,
                        "Timer Alerts",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "Alerts for Strict Mode and focus sessions"
                        enableVibration(true)
                        setShowBadge(true)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    }
                    nm?.createNotificationChannel(channel)
                }

                val notif = NotificationCompat.Builder(context, CHANNEL_ID_ALERTS)
                    .setSmallIcon(R.drawable.ic_stat_studyio)
                    .setColor(androidx.core.content.ContextCompat.getColor(context, R.color.colorNotification))
                    .setContentTitle(title)
                    .setContentText(text)
                    .setPriority(NotificationCompat.PRIORITY_MAX)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setAutoCancel(true)
                    .setContentIntent(pendingIntent)
                    .setFullScreenIntent(pendingIntent, false)
                    .build()

                NotificationManagerCompat.from(context).notify(NOTIFICATION_ID_BLOCKED_ALERT, notif)
                Log.d(TAG, "Instant blocked notification posted: $title - $text")
            } catch (e: Exception) {
                Log.e(TAG, "Failed to post instant blocked notification", e)
            }
        }

        const val ACTION_START = "com.studyio.app.ACTION_TIMER_START"
        const val ACTION_UPDATE = "com.studyio.app.ACTION_TIMER_UPDATE"
        const val ACTION_PAUSE = "com.studyio.app.ACTION_TIMER_PAUSE"
        const val ACTION_RESUME = "com.studyio.app.ACTION_TIMER_RESUME"
        const val ACTION_STOP = "com.studyio.app.ACTION_TIMER_STOP"
        const val ACTION_RECOVER_NOTIFICATION = "com.studyio.app.ACTION_RECOVER_NOTIFICATION"
        const val ACTION_ALARM_TARGET_REACHED = "com.studyio.app.ACTION_ALARM_TARGET_REACHED"

        const val EXTRA_MODE = "mode" // "stopwatch" | "countdown" | "pomodoro"
        const val EXTRA_PHASE = "phase" // "work" | "break"
        const val EXTRA_START_TIME = "startTime" // epoch ms
        const val EXTRA_ELAPSED_SECONDS = "elapsedSeconds" // int
        const val EXTRA_TARGET_SECONDS = "targetSeconds" // int
        const val EXTRA_SUBJECT = "subject" // string
        const val EXTRA_SESSION_ID = "sessionId" // string
        const val EXTRA_CALLER = "caller" // string
        private const val NOTIF_LOG_TAG = "TimerNotif"

        @Volatile
        var isServiceRunning = false
            private set

        @Volatile
        private var instance: TimerForegroundService? = null

        data class LiveTimerState(
            val isActive: Boolean,
            val isRunning: Boolean,
            val isPaused: Boolean,
            val isCompleted: Boolean,
            val mode: String,
            val phase: String,
            val startTime: Long,
            val elapsedSeconds: Int,
            val baseElapsedSeconds: Int,
            val targetSeconds: Int,
            val subject: String,
            val sessionId: String = ""
        )

        data class PendingStopState(
            val hasPendingStop: Boolean,
            val sessionId: String = "",
            val mode: String = "stopwatch",
            val phase: String = "work",
            val startTime: Long = 0L,
            val stoppedAtMs: Long = 0L,
            val elapsedSeconds: Int = 0,
            val targetSeconds: Int = 0,
            val subject: String = "",
            val isCompleted: Boolean = false
        )

        private const val PENDING_STOP_PREFS = "studyio_pending_stop_prefs"

        fun isUltraStrictLockedNow(context: Context): Boolean {
            val inst = instance
            if (inst != null) {
                return inst.isUltraStrict && inst.targetSeconds > 0 && inst.getCurrentElapsedSeconds() < inst.targetSeconds && !inst.hasCompletedCurrentTarget
            }
            val prefs = context.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
            val isUltra = prefs.getBoolean("is_ultra", false)
            if (!isUltra) return false
            val target = prefs.getInt("target_seconds", 0)
            val state = getLiveState(context)
            return target > 0 && !state.isCompleted && state.elapsedSeconds < target
        }

        fun savePendingStopSnapshot(context: Context) {
            try {
                if (isUltraStrictLockedNow(context)) return
                val state = getLiveState(context)
                if (!state.isActive && state.elapsedSeconds <= 0) return
                val cappedElapsed = if (state.isCompleted && (state.mode == "countdown" || state.mode == "pomodoro") && state.targetSeconds > 0) {
                    state.targetSeconds
                } else {
                    state.elapsedSeconds
                }
                val prefs = context.getSharedPreferences(PENDING_STOP_PREFS, Context.MODE_PRIVATE)
                prefs.edit().apply {
                    putBoolean("has_pending_stop", true)
                    putString("session_id", state.sessionId)
                    putString("mode", state.mode)
                    putString("phase", state.phase)
                    putLong("start_time", state.startTime)
                    putLong("stopped_at_ms", System.currentTimeMillis())
                    putInt("elapsed_seconds", cappedElapsed)
                    putInt("target_seconds", state.targetSeconds)
                    putString("subject", state.subject)
                    putBoolean("is_completed", state.isCompleted)
                    commit()
                }
                Log.d(NOTIF_LOG_TAG, "Saved pending stop snapshot (sessionId=${state.sessionId}, elapsed=${state.elapsedSeconds}, mode=${state.mode})")
            } catch (e: Exception) {
                Log.w(TAG, "Failed saving pending stop snapshot", e)
            }
        }

        fun getPendingStopState(context: Context): PendingStopState {
            return try {
                val prefs = context.getSharedPreferences(PENDING_STOP_PREFS, Context.MODE_PRIVATE)
                val hasPending = prefs.getBoolean("has_pending_stop", false)
                if (!hasPending) {
                    PendingStopState(hasPendingStop = false)
                } else {
                    PendingStopState(
                        hasPendingStop = true,
                        sessionId = prefs.getString("session_id", "") ?: "",
                        mode = prefs.getString("mode", "stopwatch") ?: "stopwatch",
                        phase = prefs.getString("phase", "work") ?: "work",
                        startTime = prefs.getLong("start_time", 0L),
                        stoppedAtMs = prefs.getLong("stopped_at_ms", 0L),
                        elapsedSeconds = prefs.getInt("elapsed_seconds", 0),
                        targetSeconds = prefs.getInt("target_seconds", 0),
                        subject = prefs.getString("subject", "") ?: "",
                        isCompleted = prefs.getBoolean("is_completed", false)
                    )
                }
            } catch (_: Exception) {
                PendingStopState(hasPendingStop = false)
            }
        }

        fun clearPendingStopState(context: Context) {
            try {
                context.getSharedPreferences(PENDING_STOP_PREFS, Context.MODE_PRIVATE).edit().clear().commit()
            } catch (_: Exception) {}
        }

        fun getLiveState(context: Context): LiveTimerState {
            val inst = instance
            if (inst != null && isServiceRunning) {
                val running = inst.isRunning && !inst.isPaused
                val liveElapsed = inst.getCurrentElapsedSeconds()
                val isCompleted = inst.hasCompletedCurrentTarget || ((inst.mode == "countdown" || inst.mode == "pomodoro") && inst.targetSeconds > 0 && liveElapsed >= inst.targetSeconds)
                return LiveTimerState(
                    isActive = inst.isRunning || inst.isPaused || isCompleted,
                    isRunning = running && !isCompleted,
                    isPaused = inst.isPaused,
                    isCompleted = isCompleted,
                    mode = inst.mode,
                    phase = inst.phase,
                    startTime = inst.startedAtMs,
                    elapsedSeconds = liveElapsed,
                    baseElapsedSeconds = inst.baseElapsedSeconds,
                    targetSeconds = inst.targetSeconds,
                    subject = inst.subject,
                    sessionId = inst.sessionId
                )
            }

            val prefs = context.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
            val wasRunning = prefs.getBoolean("is_running", false)
            val isPaused = prefs.getBoolean("is_paused", false)
            val isCompleted = prefs.getBoolean("is_completed", false)
            val mode = prefs.getString("mode", "stopwatch") ?: "stopwatch"
            val phase = prefs.getString("phase", "work") ?: "work"
            val startTime = prefs.getLong("start_time", 0L)
            val baseElapsed = prefs.getInt("elapsed_seconds", 0)
            val targetSeconds = prefs.getInt("target_seconds", 0)
            val subject = prefs.getString("subject", "") ?: ""
            val persistedSessionId = prefs.getString("session_id", "") ?: ""

            val liveElapsed = if (wasRunning && !isPaused && !isCompleted && startTime > 0L) {
                val delta = ((System.currentTimeMillis() - startTime) / 1000L).coerceAtLeast(0L).toInt()
                baseElapsed + delta
            } else {
                baseElapsed
            }
            val completed = isCompleted || (mode == "countdown" && targetSeconds > 0 && liveElapsed >= targetSeconds)
            val active = (isServiceRunning || wasRunning || completed) && (wasRunning || isPaused || completed)

            return LiveTimerState(
                isActive = active,
                isRunning = wasRunning && !isPaused && !completed,
                isPaused = isPaused,
                isCompleted = completed,
                mode = mode,
                phase = phase,
                startTime = startTime,
                elapsedSeconds = liveElapsed,
                baseElapsedSeconds = baseElapsed,
                targetSeconds = targetSeconds,
                subject = subject,
                sessionId = persistedSessionId
            )
        }

        fun onTargetReachedDirect(context: Context) {
            val inst = instance
            if (inst != null) {
                inst.onTimerTargetReached()
            } else {
                val intent = Intent(context, TimerForegroundService::class.java).apply {
                    action = ACTION_ALARM_TARGET_REACHED
                }
                try {
                    context.startService(intent)
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to startService with ACTION_ALARM_TARGET_REACHED", e)
                }
            }
        }

        fun pauseDirect(context: Context) {
            val inst = instance
            if (inst != null && inst.isRunning && !inst.isPaused) {
                if (inst.isUltraStrict && inst.targetSeconds > 0 && inst.getCurrentElapsedSeconds() < inst.targetSeconds && !inst.hasCompletedCurrentTarget) {
                    Log.w(TAG, "pauseDirect rejected: Ultra Strict Mode active until timer ends")
                    return
                }
                inst.handlePause()
            } else {
                val intent = Intent(context, TimerForegroundService::class.java).apply {
                    action = ACTION_PAUSE
                }
                try {
                    context.startService(intent)
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to startService with ACTION_PAUSE", e)
                }
            }
        }

        fun resumeDirect(context: Context) {
            val inst = instance
            if (inst != null && inst.isPaused) {
                inst.handleResume()
            } else {
                val intent = Intent(context, TimerForegroundService::class.java).apply {
                    action = ACTION_RESUME
                }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        context.startForegroundService(intent)
                    } else {
                        context.startService(intent)
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Failed to startService with ACTION_RESUME", e)
                }
            }
        }

        fun stopDirect(context: Context, expectedSessionId: String? = null, caller: String = "native") {
            val inst = instance
            Log.d(NOTIF_LOG_TAG, "stopDirect called by $caller expectedSessionId=$expectedSessionId activeSessionId=${inst?.sessionId} stack=${Log.getStackTraceString(Throwable("stopDirect"))}")
            if (inst != null) {
                val activeId = inst.sessionId
                if (!expectedSessionId.isNullOrBlank() && activeId.isNotBlank() && expectedSessionId != activeId) {
                    Log.d(NOTIF_LOG_TAG, "stopDirect IGNORED: sessionId mismatch (expected=$expectedSessionId, active=$activeId)")
                    return
                }
                if (inst.isUltraStrict && inst.targetSeconds > 0 && inst.getCurrentElapsedSeconds() < inst.targetSeconds && !inst.hasCompletedCurrentTarget) {
                    Log.w(NOTIF_LOG_TAG, "stopDirect rejected: Ultra Strict Mode active until timer ends")
                    return
                }
                inst.handleStop("stopDirect:$caller")
            } else {
                val prefs = context.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
                val persistedId = prefs.getString("session_id", "") ?: ""
                if (!expectedSessionId.isNullOrBlank() && persistedId.isNotBlank() && expectedSessionId != persistedId) {
                    Log.d(NOTIF_LOG_TAG, "stopDirect(no-instance) IGNORED: sessionId mismatch (expected=$expectedSessionId, persisted=$persistedId)")
                    return
                }
                val intent = Intent(context, TimerForegroundService::class.java).apply {
                    action = ACTION_STOP
                    expectedSessionId?.let { putExtra(EXTRA_SESSION_ID, it) }
                    putExtra(EXTRA_CALLER, caller)
                }
                try {
                    Log.d(NOTIF_LOG_TAG, "stopDirect calling context.stopService (caller=$caller)")
                    context.stopService(intent)
                } catch (e: Exception) {
                    Log.e(NOTIF_LOG_TAG, "Failed to stopService with ACTION_STOP", e)
                }
            }
        }

        fun updateStrictConfig(context: Context, enabled: Boolean, allowedPackages: Set<String>, isUltra: Boolean = false, uninstallProtection: Boolean = true) {
            val inst = instance
            if (inst != null) {
                inst.isStrictActive = enabled
                inst.isUltraStrict = isUltra
                inst.isUninstallProtection = uninstallProtection
                inst.strictAllowedPackages = allowedPackages
                inst.savePersistedState()
                if (enabled && (inst.isRunning || inst.isPaused)) {
                    inst.startStrictMonitoring()
                    scheduleServiceWatchdog(context)
                } else if (!enabled) {
                    inst.stopStrictMonitoring()
                }
                Log.d(TAG, "updateStrictConfig live: enabled=$enabled, ultra=$isUltra, uninstallProt=$uninstallProtection, allowedCount=${allowedPackages.size}")
            }
        }

        fun refreshStrictFromPrefs(context: Context) {
            val inst = instance ?: return
            inst.reloadStrictConfig()
            inst.savePersistedState()
            if (inst.isStrictActive && (inst.isRunning || inst.isPaused)) {
                inst.startStrictMonitoring()
            } else if (!inst.isStrictActive) {
                inst.stopStrictMonitoring()
            }
        }

        private const val WATCHDOG_REQUEST_CODE = 891
        const val WATCHDOG_INTERVAL_MS = 300_000L

        @Volatile
        private var cachedLargeIcon: Bitmap? = null

        private fun getCachedLargeIcon(context: Context): Bitmap? {
            cachedLargeIcon?.let { return it }
            return try {
                val bmp = android.graphics.BitmapFactory.decodeResource(context.resources, R.mipmap.ic_launcher)
                if (bmp != null) cachedLargeIcon = bmp
                bmp
            } catch (_: Exception) {
                null
            }
        }

        fun isNotificationVisible(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
            return try {
                val nm = context.getSystemService(NotificationManager::class.java)
                nm?.activeNotifications?.any { it.id == NOTIFICATION_ID_RUNNING } ?: true
            } catch (_: Exception) {
                true
            }
        }

        fun scheduleServiceWatchdog(context: Context, delayMs: Long = WATCHDOG_INTERVAL_MS) {
            try {
                TimerKeepAliveWorker.enqueue(context)
                TimerWatchdogJobService.schedule(context)
                val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val recoverIntent = Intent(context, TimerNotificationReceiver::class.java).apply {
                    action = TimerNotificationReceiver.ACTION_RECOVER_SERVICE
                    setPackage(context.packageName)
                }
                val pending = PendingIntent.getBroadcast(
                    context,
                    WATCHDOG_REQUEST_CODE,
                    recoverIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val triggerAt = SystemClock.elapsedRealtime() + delayMs
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME, triggerAt, pending)
                } else {
                    alarmManager.set(AlarmManager.ELAPSED_REALTIME, triggerAt, pending)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed to scheduleServiceWatchdog", e)
            }
        }

        fun cancelServiceWatchdog(context: Context) {
            try {
                Log.d(NOTIF_LOG_TAG, "cancelServiceWatchdog called\n" + Log.getStackTraceString(Throwable("cancelServiceWatchdog")))
                TimerKeepAliveWorker.cancel(context)
                TimerWatchdogJobService.cancel(context)
                val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val recoverIntent = Intent(context, TimerNotificationReceiver::class.java).apply {
                    action = TimerNotificationReceiver.ACTION_RECOVER_SERVICE
                    setPackage(context.packageName)
                }
                val pending = PendingIntent.getBroadcast(
                    context,
                    WATCHDOG_REQUEST_CODE,
                    recoverIntent,
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                )
                if (pending != null) {
                    alarmManager.cancel(pending)
                    pending.cancel()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed to cancelServiceWatchdog", e)
            }
        }

        fun recoverNotification(context: Context, allowFgsStart: Boolean = true) {
            val inst = instance
            if (inst != null && (inst.isRunning || inst.isPaused) && !inst.hasCompletedCurrentTarget) {
                if (!isNotificationVisible(context)) {
                    Log.d(TAG, "Watchdog recovery: notification missing while service alive, re-anchoring...")
                    inst.reanchorNotification()
                }
                if (inst.isStrictActive) {
                    inst.startStrictMonitoring()
                }
                scheduleServiceWatchdog(context)
                return
            }

            val prefs = context.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
            val wasRunning = prefs.getBoolean("is_running", false)
            val wasPaused = prefs.getBoolean("is_paused", false)
            val wasCompleted = prefs.getBoolean("is_completed", false)
            if ((wasRunning || wasPaused) && !wasCompleted) {
                scheduleServiceWatchdog(context)
                if (!isNotificationVisible(context)) {
                    postStandaloneTimerNotificationFromPrefs(context)
                }
                if (!allowFgsStart) {
                    Log.d(TAG, "Background recovery (JobService): maintaining standalone Chronometer notification & strict mode without FGS start")
                    enforceStrictModeFromPrefs(context)
                    return
                }
                val intent = Intent(context, TimerForegroundService::class.java).apply {
                    action = ACTION_RECOVER_NOTIFICATION
                }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        context.startForegroundService(intent)
                    } else {
                        context.startService(intent)
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "startForegroundService blocked in recoverNotification, kept standalone Chronometer notification fallback: ${e.message}")
                    if (!isNotificationVisible(context)) {
                        postStandaloneTimerNotificationFromPrefs(context)
                    }
                    enforceStrictModeFromPrefs(context)
                }
            } else {
                cancelServiceWatchdog(context)
            }
        }

        private fun formatSecondsStatic(seconds: Int): String {
            val s = seconds.coerceAtLeast(0)
            val hrs = s / 3600
            val mins = (s % 3600) / 60
            val secs = s % 60
            return if (hrs > 0) String.format("%d:%02d:%02d", hrs, mins, secs) else String.format("%02d:%02d", mins, secs)
        }

        fun buildTimerNotificationForState(
            context: Context,
            mode: String,
            phase: String,
            isRunning: Boolean,
            isPaused: Boolean,
            isUltraStrict: Boolean,
            startedAtMs: Long,
            baseElapsedSeconds: Int,
            targetSeconds: Int,
            subject: String
        ): Notification {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(NotificationManager::class.java)
                if (nm != null && nm.getNotificationChannel(CHANNEL_ID_RUNNING) == null) {
                    val runningChannel = NotificationChannel(
                        CHANNEL_ID_RUNNING,
                        "Running Timer",
                        NotificationManager.IMPORTANCE_LOW
                    ).apply {
                        description = "Shows live ongoing focus timer in the notification shade"
                        setShowBadge(false)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                        enableVibration(false)
                        setSound(null, null)
                    }
                    nm.createNotificationChannel(runningChannel)
                }
            }

            val title = when (mode) {
                "stopwatch" -> if (isPaused) "Stopwatch (Paused)" else "Stopwatch"
                "countdown" -> if (isPaused) "Countdown (Paused)" else "Countdown"
                "pomodoro" -> {
                    val phaseLabel = if (phase == "break") "Pomodoro: Break" else "Pomodoro: Focus"
                    if (isPaused) "$phaseLabel (Paused)" else phaseLabel
                }
                else -> "Study Timer"
            }

            val builder = NotificationCompat.Builder(context, CHANNEL_ID_RUNNING)
                .setSmallIcon(R.drawable.ic_stat_studyio)
                .setColor(androidx.core.content.ContextCompat.getColor(context, R.color.colorNotification))
                .setContentTitle(title)
                .setOngoing(isRunning || isPaused)
                .setAutoCancel(false)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setSilent(true)
                .setLocalOnly(true)

            if (subject.isNotBlank()) {
                builder.setSubText(subject)
            }

            val largeIcon = getCachedLargeIcon(context)
            if (largeIcon != null) {
                builder.setLargeIcon(largeIcon)
            }

            val contentIntent = Intent(context, MainActivity::class.java).apply {
                action = Intent.ACTION_MAIN
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
                putExtra("tab", "timer")
            }
            builder.setContentIntent(
                PendingIntent.getActivity(
                    context,
                    201,
                    contentIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )

            val deleteIntent = Intent(context, TimerNotificationReceiver::class.java).apply {
                action = TimerNotificationReceiver.ACTION_NOTIFICATION_DELETED
                setPackage(context.packageName)
            }
            builder.setDeleteIntent(
                PendingIntent.getBroadcast(
                    context,
                    202,
                    deleteIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )

            val collapsedView = RemoteViews(context.packageName, R.layout.notification_timer_collapsed)
            val expandedView = RemoteViews(context.packageName, R.layout.notification_timer_expanded)
            val subjectDisplay = if (subject.isNotBlank()) subject else "General Focus"

            fun actionPending(act: String, reqCode: Int): PendingIntent {
                val i = Intent(context, TimerNotificationReceiver::class.java).apply {
                    this.action = act
                    setPackage(context.packageName)
                }
                return PendingIntent.getBroadcast(context, reqCode, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            }

            if (isPaused) {
                builder.setUsesChronometer(false)
                val timeText = if (mode == "countdown" || mode == "pomodoro") {
                    formatSecondsStatic((targetSeconds - baseElapsedSeconds).coerceAtLeast(0))
                } else {
                    formatSecondsStatic(baseElapsedSeconds)
                }
                builder.setContentText("⏸ Paused · $timeText")

                collapsedView.setViewVisibility(R.id.notif_timer_chronometer, View.GONE)
                collapsedView.setViewVisibility(R.id.notif_timer_static, View.VISIBLE)
                collapsedView.setTextViewText(R.id.notif_timer_static, timeText)
                collapsedView.setTextViewText(R.id.notif_status_tag, "PAUSED")
                collapsedView.setTextColor(R.id.notif_status_tag, Color.parseColor("#F59E0B"))
                collapsedView.setTextViewText(R.id.notif_subject_text, subjectDisplay)

                expandedView.setViewVisibility(R.id.notif_exp_timer_chronometer, View.GONE)
                expandedView.setViewVisibility(R.id.notif_exp_timer_static, View.VISIBLE)
                expandedView.setTextViewText(R.id.notif_exp_timer_static, timeText)
                expandedView.setTextViewText(R.id.notif_exp_status_tag, "SESSION PAUSED")
                expandedView.setTextColor(R.id.notif_exp_status_tag, Color.parseColor("#F59E0B"))
                expandedView.setTextViewText(R.id.notif_exp_subject_text, subjectDisplay)
                expandedView.setTextViewText(R.id.notif_exp_subtext, "Tap Resume to continue focusing")

                val isCountdownCompleted = (mode == "countdown" && targetSeconds > 0 && baseElapsedSeconds >= targetSeconds)
                if (!isCountdownCompleted) {
                    builder.addAction(
                        android.R.drawable.ic_media_play,
                        "Resume",
                        actionPending(TimerNotificationReceiver.ACTION_TIMER_RESUME, 101)
                    )
                }
            } else {
                builder.setUsesChronometer(true)
                val sessionOriginMs = startedAtMs - (baseElapsedSeconds * 1000L)
                val deltaMs = if (startedAtMs > 0L) (System.currentTimeMillis() - startedAtMs).coerceAtLeast(0L) else 0L

                val statusTagText = when {
                    isUltraStrict -> "⚡ ULTRA STRICT"
                    mode == "pomodoro" -> if (phase == "work") "DEEP FOCUS" else "SHORT BREAK"
                    mode == "countdown" -> "COUNTDOWN"
                    else -> "FOCUSING"
                }
                val statusTagColor = when {
                    isUltraStrict -> Color.parseColor("#10B981")
                    phase == "break" -> Color.parseColor("#38BDF8")
                    else -> Color.parseColor("#10B981")
                }

                if (mode == "stopwatch") {
                    builder.setChronometerCountDown(false)
                    builder.setWhen(sessionOriginMs)
                    builder.setContentText("Focusing · In progress")

                    val totalElapsedMs = (baseElapsedSeconds * 1000L) + deltaMs
                    val baseRealtime = SystemClock.elapsedRealtime() - totalElapsedMs

                    collapsedView.setViewVisibility(R.id.notif_timer_chronometer, View.VISIBLE)
                    collapsedView.setViewVisibility(R.id.notif_timer_static, View.GONE)
                    collapsedView.setChronometer(R.id.notif_timer_chronometer, baseRealtime, "%s", true)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        collapsedView.setChronometerCountDown(R.id.notif_timer_chronometer, false)
                    }

                    expandedView.setViewVisibility(R.id.notif_exp_timer_chronometer, View.VISIBLE)
                    expandedView.setViewVisibility(R.id.notif_exp_timer_static, View.GONE)
                    expandedView.setChronometer(R.id.notif_exp_timer_chronometer, baseRealtime, "%s", true)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        expandedView.setChronometerCountDown(R.id.notif_exp_timer_chronometer, false)
                    }
                    expandedView.setTextViewText(R.id.notif_exp_subtext, "Stopwatch Active · Keep studying")
                } else {
                    builder.setChronometerCountDown(true)
                    val targetFinishMs = sessionOriginMs + (targetSeconds * 1000L)
                    builder.setWhen(targetFinishMs)
                    builder.setContentText(if (mode == "pomodoro") "Pomodoro timer active" else "Countdown active")

                    val totalElapsedMs = (baseElapsedSeconds * 1000L) + deltaMs
                    val remainingMs = ((targetSeconds * 1000L) - totalElapsedMs).coerceAtLeast(0L)
                    val targetFinishRealtime = SystemClock.elapsedRealtime() + remainingMs

                    if (remainingMs <= 0L) {
                        collapsedView.setViewVisibility(R.id.notif_timer_chronometer, View.GONE)
                        collapsedView.setViewVisibility(R.id.notif_timer_static, View.VISIBLE)
                        collapsedView.setTextViewText(R.id.notif_timer_static, "00:00")

                        expandedView.setViewVisibility(R.id.notif_exp_timer_chronometer, View.GONE)
                        expandedView.setViewVisibility(R.id.notif_exp_timer_static, View.VISIBLE)
                        expandedView.setTextViewText(R.id.notif_exp_timer_static, "00:00")
                    } else {
                        collapsedView.setViewVisibility(R.id.notif_timer_chronometer, View.VISIBLE)
                        collapsedView.setViewVisibility(R.id.notif_timer_static, View.GONE)
                        collapsedView.setChronometer(R.id.notif_timer_chronometer, targetFinishRealtime, "%s", true)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                            collapsedView.setChronometerCountDown(R.id.notif_timer_chronometer, true)
                        }

                        expandedView.setViewVisibility(R.id.notif_exp_timer_chronometer, View.VISIBLE)
                        expandedView.setViewVisibility(R.id.notif_exp_timer_static, View.GONE)
                        expandedView.setChronometer(R.id.notif_exp_timer_chronometer, targetFinishRealtime, "%s", true)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                            expandedView.setChronometerCountDown(R.id.notif_exp_timer_chronometer, true)
                        }
                    }
                    expandedView.setTextViewText(
                        R.id.notif_exp_subtext,
                        if (mode == "pomodoro") "Pomodoro session · Target: ${formatSecondsStatic(targetSeconds)}"
                        else "Countdown timer · Target: ${formatSecondsStatic(targetSeconds)}"
                    )
                }

                collapsedView.setTextViewText(R.id.notif_status_tag, statusTagText)
                collapsedView.setTextColor(R.id.notif_status_tag, statusTagColor)
                collapsedView.setTextViewText(R.id.notif_subject_text, subjectDisplay)

                expandedView.setTextViewText(R.id.notif_exp_status_tag, statusTagText)
                expandedView.setTextColor(R.id.notif_exp_status_tag, statusTagColor)
                expandedView.setTextViewText(R.id.notif_exp_subject_text, subjectDisplay)

                if (!isUltraStrict) {
                    builder.addAction(
                        android.R.drawable.ic_media_pause,
                        "Pause",
                        actionPending(TimerNotificationReceiver.ACTION_TIMER_PAUSE, 103)
                    )
                }
            }

            builder
                .setStyle(NotificationCompat.DecoratedCustomViewStyle())
                .setCustomContentView(collapsedView)
                .setCustomBigContentView(expandedView)

            val notification = builder.build()
            if (isRunning || isPaused) {
                notification.flags = notification.flags or
                    Notification.FLAG_ONGOING_EVENT or
                    Notification.FLAG_NO_CLEAR
            } else {
                notification.flags = notification.flags and (Notification.FLAG_ONGOING_EVENT or Notification.FLAG_NO_CLEAR).inv()
            }
            return notification
        }

        fun postStandaloneTimerNotificationFromPrefs(context: Context) {
            try {
                val prefs = context.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
                val wasRunning = prefs.getBoolean("is_running", false)
                val wasPaused = prefs.getBoolean("is_paused", false)
                val wasCompleted = prefs.getBoolean("is_completed", false)
                if ((!wasRunning && !wasPaused) || wasCompleted) return

                val strictPrefs = context.getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
                val isUltra = prefs.getBoolean("is_ultra", false) || strictPrefs.getBoolean("is_ultra", false)

                val notif = buildTimerNotificationForState(
                    context = context,
                    mode = prefs.getString("mode", "stopwatch") ?: "stopwatch",
                    phase = prefs.getString("phase", "work") ?: "work",
                    isRunning = wasRunning || wasPaused,
                    isPaused = wasPaused,
                    isUltraStrict = isUltra,
                    startedAtMs = prefs.getLong("start_time", System.currentTimeMillis()),
                    baseElapsedSeconds = prefs.getInt("elapsed_seconds", 0),
                    targetSeconds = prefs.getInt("target_seconds", 0),
                    subject = prefs.getString("subject", "") ?: ""
                )
                NotificationManagerCompat.from(context).notify(NOTIFICATION_ID_RUNNING, notif)
                Log.d(TAG, "Posted standalone Chronometer notification fallback from prefs")
            } catch (e: Exception) {
                Log.e(TAG, "Failed postStandaloneTimerNotificationFromPrefs", e)
            }
        }

        fun enforceStrictModeFromPrefs(context: Context) {
            try {
                if (BlockedAppActivity.isVisible || TimerIpcProvider.isAppInForeground(context)) return
                val prefs = context.getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
                val wasActive = (prefs.getBoolean("is_running", false) || prefs.getBoolean("is_paused", false)) &&
                    !prefs.getBoolean("is_completed", false)
                if (!wasActive) return

                val strictPrefs = context.getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
                if (!strictPrefs.getBoolean("enabled", false)) return
                val isUltra = strictPrefs.getBoolean("is_ultra", false)
                val isUninstallProt = strictPrefs.getBoolean("uninstall_protection", true)
                val allowed = strictPrefs.getStringSet("allowed_packages", emptySet()) ?: emptySet()

                val usageStatsManager = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return
                val endTime = System.currentTimeMillis()
                val startTime = endTime - 120_000L
                var currentPkg: String? = null
                var lastTime = 0L
                val events = usageStatsManager.queryEvents(startTime, endTime)
                val event = UsageEvents.Event()
                while (events.hasNextEvent()) {
                    events.getNextEvent(event)
                    val pkg = event.packageName ?: continue
                    if (pkg == context.packageName && event.className?.contains("BlockedAppActivity") == true) continue
                    if (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
                        event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        if (event.timeStamp >= lastTime) {
                            currentPkg = pkg
                            lastTime = event.timeStamp
                        }
                    }
                }
                if (currentPkg == null) {
                    val stats = usageStatsManager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startTime, endTime)
                    val recent = stats?.maxByOrNull { it.lastTimeUsed }
                    if (recent != null && (endTime - recent.lastTimeUsed) < 120_000L) {
                        currentPkg = recent.packageName
                    }
                }
                if (currentPkg == null || currentPkg == context.packageName) return
                val lower = currentPkg.lowercase()
                if (lower == "android" || lower == "com.android.systemui" || lower.contains("launcher") || lower.contains("quickstep") || lower.contains("miui.home") || lower.contains("dialer") || lower.contains("phone")) return

                val isUninstallShield = isUltra && isUninstallProt && (
                    lower == "com.android.settings" || lower == "com.android.vending" ||
                    lower.contains("packageinstaller") || lower.contains("safecenter") ||
                    lower.contains("securitycenter") || lower.contains("systemmanager")
                )
                if (isUninstallShield || !allowed.contains(currentPkg)) {
                    showBlockedNotification(context, if (isUninstallShield) "Settings & App Management" else currentPkg, isUltra, isUninstallShield)
                    val blockIntent = Intent(context, BlockedAppActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NO_ANIMATION or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        putExtra(BlockedAppActivity.EXTRA_BLOCKED_PACKAGE, currentPkg)
                        putExtra(BlockedAppActivity.EXTRA_BLOCKED_NAME, if (isUninstallShield) "Settings & App Management" else currentPkg)
                        putExtra(BlockedAppActivity.EXTRA_IS_ULTRA, isUltra)
                        putExtra(BlockedAppActivity.EXTRA_IS_SETTINGS_OR_UNINSTALL, isUninstallShield)
                    }
                    context.startActivity(blockIntent)
                }
            } catch (e: Exception) {
                Log.w(TAG, "enforceStrictModeFromPrefs skipped", e)
            }
        }
    }

    private var sessionId: String = ""
    private var mode: String = "stopwatch"
    private var phase: String = "work"
    private var isRunning: Boolean = false
    private var isPaused: Boolean = false
    @Volatile
    private var hasCompletedCurrentTarget: Boolean = false
    @Volatile
    private var isForegroundAttached: Boolean = false
    private var startedAtMs: Long = 0L
    private var startedElapsedRealtime: Long = 0L
    private var baseElapsedSeconds: Int = 0
    private var targetSeconds: Int = 0
    private var subject: String = ""

    fun getCurrentElapsedSeconds(): Int {
        if (isPaused) {
            return baseElapsedSeconds
        }
        val runDeltaSeconds = if (startedElapsedRealtime > 0L) {
            ((SystemClock.elapsedRealtime() - startedElapsedRealtime) / 1000L).coerceAtLeast(0L).toInt()
        } else if (startedAtMs > 0L) {
            ((System.currentTimeMillis() - startedAtMs) / 1000L).coerceAtLeast(0L).toInt()
        } else {
            0
        }
        return baseElapsedSeconds + runDeltaSeconds
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var finishRunnable: Runnable? = null
    private var watchdogRunnable: Runnable? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private fun startNotificationWatchdog() {
        stopNotificationWatchdog()
        if ((!isRunning && !isPaused) || hasCompletedCurrentTarget) return
        val runnable = object : Runnable {
            override fun run() {
                if ((!isRunning && !isPaused) || hasCompletedCurrentTarget) {
                    watchdogRunnable = null
                    return
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    try {
                        val nm = getSystemService(NotificationManager::class.java)
                        val isVisible = nm?.activeNotifications?.any { it.id == NOTIFICATION_ID_RUNNING } ?: true
                        if (!isVisible) {
                            Log.w(TAG, "Watchdog: timer notification disappeared while active (running=$isRunning, paused=$isPaused). Re-anchoring!")
                            reanchorNotification()
                        }
                    } catch (e: Exception) {
                        Log.w(TAG, "Watchdog check failed", e)
                    }
                }
                mainHandler.postDelayed(this, 120_000L)
            }
        }
        watchdogRunnable = runnable
        mainHandler.postDelayed(runnable, 120_000L)
    }

    private fun stopNotificationWatchdog() {
        watchdogRunnable?.let {
            mainHandler.removeCallbacks(it)
            watchdogRunnable = null
        }
    }

    private fun restoreFromPersistedPrefs(): Int {
        val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        val wasRunning = prefs.getBoolean("is_running", false)
        val wasPaused = prefs.getBoolean("is_paused", false)
        val wasCompleted = prefs.getBoolean("is_completed", false)
        if ((wasRunning || wasPaused) && !wasCompleted) {
            reloadStrictConfig()
            hasCompletedCurrentTarget = false
            isRunning = wasRunning || wasPaused
            isPaused = wasPaused
            sessionId = prefs.getString("session_id", "") ?: ""
            mode = prefs.getString("mode", "stopwatch") ?: "stopwatch"
            phase = prefs.getString("phase", "work") ?: "work"
            startedAtMs = prefs.getLong("start_time", System.currentTimeMillis())
            val savedBootCount = prefs.getInt("boot_count", -1)
            val currentBootCount = try {
                android.provider.Settings.Global.getInt(contentResolver, android.provider.Settings.Global.BOOT_COUNT, -1)
            } catch (_: Exception) {
                -1
            }
            val savedElapsedAnchor = prefs.getLong("elapsed_realtime_anchor", 0L)
            startedElapsedRealtime = if (savedBootCount != -1 && savedBootCount == currentBootCount && savedElapsedAnchor > 0L && savedElapsedAnchor <= SystemClock.elapsedRealtime()) {
                savedElapsedAnchor
            } else {
                0L
            }
            baseElapsedSeconds = prefs.getInt("elapsed_seconds", 0)
            targetSeconds = prefs.getInt("target_seconds", 0)
            subject = prefs.getString("subject", "") ?: ""
            Log.d(NOTIF_LOG_TAG, "restoreFromPersistedPrefs: sessionId=$sessionId mode=$mode running=$isRunning paused=$isPaused startedAtMs=$startedAtMs realtimeAnchor=$startedElapsedRealtime baseElapsed=$baseElapsedSeconds")

            if ((mode == "countdown" || mode == "pomodoro") && targetSeconds > 0 && !isPaused && getCurrentElapsedSeconds() >= targetSeconds) {
                Log.i(TAG, "restoreFromPersistedPrefs: target reached while service was stopped. Triggering completion.")
                onTimerTargetReached()
                return START_NOT_STICKY
            }

            val notification = buildTimerNotification()
            if (!startInForeground(notification)) {
                return START_NOT_STICKY
            }
            startNotificationWatchdog()
            scheduleServiceWatchdog(this)
            if (!isPaused) {
                acquireWakeLock()
                scheduleFinishCheckIfNeeded()
                startStrictMonitoring()
            } else if (isStrictActive) {
                acquireWakeLock()
                startStrictMonitoring()
            }
            return START_STICKY
        } else if (wasCompleted) {
            mode = prefs.getString("mode", "countdown") ?: "countdown"
            phase = prefs.getString("phase", "work") ?: "work"
            targetSeconds = prefs.getInt("target_seconds", 0)
            baseElapsedSeconds = targetSeconds
            subject = prefs.getString("subject", "") ?: ""
            val completedNotification = buildCompletedNotification()
            val notificationManager = NotificationManagerCompat.from(this)
            notificationManager.notify(NOTIFICATION_ID_RUNNING, completedNotification)
            return START_NOT_STICKY
        } else {
            handleStop()
            return START_NOT_STICKY
        }
    }

    @Volatile
    private var isStrictActive: Boolean = false
    @Volatile
    private var isUltraStrict: Boolean = false
    @Volatile
    private var isUninstallProtection: Boolean = true
    @Volatile
    private var strictAllowedPackages: Set<String> = emptySet()
    private val strictHandler = Handler(Looper.getMainLooper())
    private var isStrictMonitoringRunning = false
    private var lastBlockedLaunchTime = 0L
    @Volatile
    private var lastObservedForegroundPkg: String? = null
    private var lastUsageEventCheckMs: Long = 0L
    private var screenStateReceiver: BroadcastReceiver? = null

    private val strictRunnable = object : Runnable {
        override fun run() {
            if ((isRunning || isPaused) && isStrictActive) {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                val isScreenOn = pm?.isInteractive ?: true
                if (!isScreenOn) {
                    // Screen is off; ACTION_SCREEN_ON receiver will resume checking immediately when turned on
                    isStrictMonitoringRunning = false
                    return
                }
                checkAndEnforceStrictMode()
                val nextDelay = if (TimerIpcProvider.uiInForeground) 1500L else 650L
                strictHandler.postDelayed(this, nextDelay)
            } else {
                isStrictMonitoringRunning = false
            }
        }
    }

    private fun reloadStrictConfig() {
        try {
            val strictPrefs = getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
            isStrictActive = strictPrefs.getBoolean("enabled", false)
            isUltraStrict = strictPrefs.getBoolean("is_ultra", false)
            isUninstallProtection = strictPrefs.getBoolean("uninstall_protection", true)
            strictAllowedPackages = strictPrefs.getStringSet("allowed_packages", emptySet()) ?: emptySet()
            Log.d(TAG, "Reloaded strict config: enabled=$isStrictActive, ultra=$isUltraStrict, uninstallProt=$isUninstallProtection, allowedCount=${strictAllowedPackages.size}")
        } catch (e: Exception) {
            Log.w(TAG, "Failed reading studyio_strict_prefs", e)
        }
    }

    private fun startStrictMonitoring() {
        reloadStrictConfig()
        if (!isStrictMonitoringRunning && isStrictActive && (isRunning || isPaused)) {
            isStrictMonitoringRunning = true
            strictHandler.removeCallbacks(strictRunnable)
            strictHandler.post(strictRunnable)
            Log.d(TAG, "Started Strict Mode continuous app enforcement loop")
        }
    }

    private fun stopStrictMonitoring() {
        isStrictMonitoringRunning = false
        strictHandler.removeCallbacks(strictRunnable)
        Log.d(TAG, "Stopped Strict Mode continuous app enforcement loop")
    }

    private fun checkAndEnforceStrictMode() {
        if ((!isRunning && !isPaused) || !isStrictActive) return
        if (BlockedAppActivity.isVisible) return

        // 1. If Study.io is currently in the foreground, do not check or block anything.
        if (TimerIpcProvider.isAppInForeground(this)) {
            lastObservedForegroundPkg = packageName
            return
        }

        val usageStatsManager = getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return

        val endTime = System.currentTimeMillis()
        val startTime = if (lastUsageEventCheckMs > 0L && lastObservedForegroundPkg != null) {
            (lastUsageEventCheckMs - 1500L).coerceAtLeast(endTime - 120_000L)
        } else {
            endTime - 120_000L
        }
        lastUsageEventCheckMs = endTime

        var currentPkg: String? = null
        var lastTime: Long = 0

        val events = usageStatsManager.queryEvents(startTime, endTime)
        val event = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(event)
            val pkg = event.packageName ?: continue
            val type = event.eventType

            // Do not let BlockedAppActivity mask the underlying blocked app
            if (pkg == packageName && event.className?.contains("BlockedAppActivity") == true) {
                continue
            }

            if (type == UsageEvents.Event.ACTIVITY_RESUMED ||
                type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                if (event.timeStamp >= lastTime) {
                    currentPkg = pkg
                    lastTime = event.timeStamp
                }
            }
        }

        if (currentPkg != null) {
            lastObservedForegroundPkg = currentPkg
        } else if (lastObservedForegroundPkg != null) {
            currentPkg = lastObservedForegroundPkg
        } else {
            val stats = usageStatsManager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startTime, endTime)
            val recent = stats?.maxByOrNull { it.lastTimeUsed }
            if (recent != null && (endTime - recent.lastTimeUsed) < 120_000L) {
                currentPkg = recent.packageName
                lastObservedForegroundPkg = currentPkg
            }
        }

        if (currentPkg == null) return
        if (currentPkg == packageName || isLauncherOrSystem(currentPkg) || isEmergencyOrDialer(currentPkg)) return

        // UNINSTALL & TURN-OFF PROTECTION in Ultra Strict Mode:
        // When in Ultra Strict Mode, Settings, Package Installers, Play Store, and OEM Safecenters
        // are NEVER permitted even if somehow whitelisted!
        val isUninstallShieldViolation = isUltraStrict && isUninstallProtection && isSettingsOrAppManager(currentPkg)
        val isBlocked = isUninstallShieldViolation || !strictAllowedPackages.contains(currentPkg)

        if (isBlocked) {
            val now = System.currentTimeMillis()
            if (now - lastBlockedLaunchTime < 450) return
            lastBlockedLaunchTime = now

            val appName = if (isUninstallShieldViolation) {
                "Settings & App Management"
            } else {
                try {
                    val pm = packageManager
                    val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        pm.getApplicationInfo(currentPkg, PackageManager.ApplicationInfoFlags.of(0))
                    } else {
                        pm.getApplicationInfo(currentPkg, 0)
                    }
                    pm.getApplicationLabel(info).toString()
                } catch (e: Exception) {
                    currentPkg
                }
            }

            Log.w(TAG, "Strict Mode Violation: BLOCKING $currentPkg ($appName), ultra=$isUltraStrict, uninstallShield=$isUninstallShieldViolation")

            // 1. Post instant heads-up alert notification THE MOMENT the app is taken!
            showBlockedNotification(this, appName, isUltraStrict, isUninstallShieldViolation)

            val blockIntent = Intent(this, BlockedAppActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_NO_ANIMATION or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(BlockedAppActivity.EXTRA_BLOCKED_PACKAGE, currentPkg)
                putExtra(BlockedAppActivity.EXTRA_BLOCKED_NAME, appName)
                putExtra(BlockedAppActivity.EXTRA_IS_ULTRA, isUltraStrict)
                putExtra(BlockedAppActivity.EXTRA_IS_SETTINGS_OR_UNINSTALL, isUninstallShieldViolation)
            }

            try {
                startActivity(blockIntent)
            } catch (e: Exception) {
                Log.e(TAG, "Failed startActivity from service, triggering fullScreenIntent fallback", e)
                try {
                    val pendingIntent = PendingIntent.getActivity(
                        this,
                        NOTIFICATION_ID_BLOCKED_ALERT,
                        blockIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    val notif = NotificationCompat.Builder(this, CHANNEL_ID_ALERTS)
                        .setSmallIcon(R.drawable.ic_stat_studyio)
                        .setColor(androidx.core.content.ContextCompat.getColor(this, R.color.colorNotification))
                        .setContentTitle(if (isUninstallShieldViolation) "Settings & Deletion Locked" else "Blocked by Study.io")
                        .setContentText(if (isUninstallShieldViolation) "Settings and app management are locked during Ultra Strict Mode" else "$appName is blocked during Strict Mode")
                        .setPriority(NotificationCompat.PRIORITY_MAX)
                        .setCategory(NotificationCompat.CATEGORY_ALARM)
                        .setFullScreenIntent(pendingIntent, true)
                        .setAutoCancel(true)
                        .build()
                    NotificationManagerCompat.from(this).notify(NOTIFICATION_ID_BLOCKED_ALERT, notif)
                } catch (e2: Exception) {
                    Log.e(TAG, "Failed fullScreenIntent fallback", e2)
                }
            }
        }
    }

    private fun isEmergencyOrDialer(pkgName: String): Boolean {
        val lower = pkgName.lowercase()
        return lower == "com.android.phone" ||
                lower == "com.android.server.telecom" ||
                lower.contains("incallui") ||
                lower.contains("dialer") ||
                lower.contains("emergency")
    }

    private fun isLauncherOrSystem(pkgName: String): Boolean {
        if (pkgName == packageName) return true
        if (pkgName == "android" || pkgName == "com.android.systemui") return true

        try {
            val intent = Intent(Intent.ACTION_MAIN).apply {
                addCategory(Intent.CATEGORY_HOME)
            }
            val resolveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.resolveActivity(intent, PackageManager.ResolveInfoFlags.of(0))
            } else {
                packageManager.resolveActivity(intent, 0)
            }
            val homePkg = resolveInfo?.activityInfo?.packageName
            if (homePkg != null && homePkg == pkgName) {
                return true
            }
        } catch (e: Exception) {
            // Ignore
        }

        val lower = pkgName.lowercase()
        return lower.startsWith("com.android.launcher") ||
                lower.contains("nexuslauncher") ||
                lower.contains("quickstep") ||
                lower.contains("miui.home") ||
                lower.contains("sec.android.app.launcher") ||
                lower.contains("huawei.android.launcher") ||
                lower.contains("oppo.launcher") ||
                lower.contains("oneplus.launcher")
    }

    private fun isSettingsOrAppManager(pkgName: String): Boolean {
        val lower = pkgName.lowercase()
        return lower == "com.android.settings" ||
                lower == "com.android.vending" ||
                lower.contains("packageinstaller") ||
                lower.contains("safecenter") ||
                lower.contains("securitycenter") ||
                lower.contains("systemmanager")
    }

    private fun acquireWakeLock() {
        // Intentionally no-op: holding a continuous PARTIAL_WAKE_LOCK triggers OEM battery killers (HyperOS/ColorOS/OneUI)
        // after a few minutes, while Chronometer uses hardware elapsedRealtime and AlarmManager wakes on target finish.
        releaseWakeLock()
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
                Log.d(TAG, "Released PARTIAL_WAKE_LOCK")
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to release PARTIAL_WAKE_LOCK", e)
        }
    }

    private fun savePersistedState() {
        try {
            val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
            val ultraEnd = if (isUltraStrict && isRunning && !isPaused && targetSeconds > 0 && startedAtMs > 0L) {
                startedAtMs + ((targetSeconds - baseElapsedSeconds).coerceAtLeast(0) * 1000L)
            } else {
                0L
            }
            prefs.edit().apply {
                putString("session_id", sessionId)
                putBoolean("is_running", isRunning)
                putBoolean("is_paused", isPaused)
                putBoolean("is_completed", hasCompletedCurrentTarget)
                putBoolean("is_ultra", isUltraStrict)
                putLong("ultra_ends_at", ultraEnd)
                putString("mode", mode)
                putString("phase", phase)
                putLong("start_time", startedAtMs)
                putLong("elapsed_realtime_anchor", startedElapsedRealtime)
                try {
                    putInt("boot_count", android.provider.Settings.Global.getInt(contentResolver, android.provider.Settings.Global.BOOT_COUNT, -1))
                } catch (_: Exception) {}
                putInt("elapsed_seconds", baseElapsedSeconds)
                putInt("target_seconds", targetSeconds)
                putString("subject", subject)
                commit()
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to savePersistedState", e)
        }
    }

    private fun clearPersistedState() {
        try {
            val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
            prefs.edit().clear().commit()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to clearPersistedState", e)
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        isServiceRunning = true
        Log.d(NOTIF_LOG_TAG, "TimerForegroundService.onCreate (pid=${android.os.Process.myPid()})")
        ensureNotificationChannels()

        try {
            val strictPrefs = getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
            isStrictActive = strictPrefs.getBoolean("enabled", false)
            isUltraStrict = strictPrefs.getBoolean("is_ultra", false)
            isUninstallProtection = strictPrefs.getBoolean("uninstall_protection", true)
            strictAllowedPackages = strictPrefs.getStringSet("allowed_packages", emptySet()) ?: emptySet()
        } catch (e: Exception) {
            Log.w(TAG, "Failed reading studyio_strict_prefs on create", e)
        }

        try {
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    when (intent.action) {
                        Intent.ACTION_SCREEN_OFF -> {
                            isStrictMonitoringRunning = false
                            strictHandler.removeCallbacks(strictRunnable)
                        }
                        Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                            if ((isRunning || isPaused) && isStrictActive) {
                                startStrictMonitoring()
                            }
                            if ((isRunning || isPaused) && !hasCompletedCurrentTarget && !isNotificationVisible(this@TimerForegroundService)) {
                                reanchorNotification()
                            }
                        }
                    }
                }
            }
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            screenStateReceiver = receiver
        } catch (e: Exception) {
            Log.w(TAG, "Failed registering screenStateReceiver", e)
        }

        Log.d(TAG, "TimerForegroundService created (isStrictActive=$isStrictActive, allowedCount=${strictAllowedPackages.size})")
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Log.d(
            NOTIF_LOG_TAG,
            "onStartCommand action=${intent?.action} flags=$flags startId=$startId caller=${intent?.getStringExtra(EXTRA_CALLER)} intentSessionId=${intent?.getStringExtra(EXTRA_SESSION_ID)} activeSessionId=$sessionId"
        )
        if (intent == null) {
            Log.d(NOTIF_LOG_TAG, "onStartCommand with null intent (system restart). Checking persisted state...")
            return restoreFromPersistedPrefs()
        }

        val action = intent.action ?: ACTION_START
        when (action) {
            ACTION_RECOVER_NOTIFICATION -> {
                Log.d(NOTIF_LOG_TAG, "onStartCommand: ACTION_RECOVER_NOTIFICATION restoring persisted active timer")
                return restoreFromPersistedPrefs()
            }

            ACTION_START -> {
                parseIntentExtras(intent)
                hasCompletedCurrentTarget = false
                isRunning = true
                isPaused = false
                acquireWakeLock()
                savePersistedState()
                val notification = buildTimerNotification()
                if (isForegroundAttached) {
                    updateNotification()
                } else {
                    startInForeground(notification)
                }
                startNotificationWatchdog()
                scheduleFinishCheckIfNeeded()
                startStrictMonitoring()
                scheduleServiceWatchdog(this)
            }

            ACTION_UPDATE -> {
                val prevPhase = phase
                val prevTarget = targetSeconds
                parseIntentExtras(intent)
                if (phase != prevPhase || targetSeconds != prevTarget) {
                    hasCompletedCurrentTarget = false
                }
                if (!isRunning && !isPaused) {
                    val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
                    isRunning = prefs.getBoolean("is_running", false)
                    isPaused = prefs.getBoolean("is_paused", false)
                }
                savePersistedState()
                val notification = buildTimerNotification()
                if (isForegroundAttached) {
                    updateNotification()
                } else {
                    startInForeground(notification)
                }
                startNotificationWatchdog()
                if (isRunning && !isPaused) {
                    acquireWakeLock()
                    scheduleFinishCheckIfNeeded()
                    scheduleServiceWatchdog(this)
                }
            }

            ACTION_PAUSE -> {
                if (!isForegroundAttached) {
                    val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
                    if (!isRunning && (prefs.getBoolean("is_running", false) || prefs.getBoolean("is_paused", false))) {
                        restoreFromPersistedPrefs()
                    } else {
                        startInForeground(buildTimerNotification())
                    }
                }
                if (!isUltraStrict) {
                    handlePause()
                } else {
                    Log.w(NOTIF_LOG_TAG, "Pause rejected: Ultra Strict Mode active")
                }
            }

            ACTION_RESUME -> {
                handleResume()
            }

            ACTION_STOP -> {
                val expectedSessionId = intent.getStringExtra(EXTRA_SESSION_ID)
                val caller = intent.getStringExtra(EXTRA_CALLER) ?: "intent"
                if (!expectedSessionId.isNullOrBlank() && sessionId.isNotBlank() && expectedSessionId != sessionId) {
                    Log.d(NOTIF_LOG_TAG, "ACTION_STOP IGNORED from $caller: sessionId mismatch (expected=$expectedSessionId, active=$sessionId)")
                    if (!isForegroundAttached && (isRunning || isPaused)) {
                        startInForeground(buildTimerNotification())
                    }
                    return START_STICKY
                }
                if (!isUltraStrict) {
                    handleStop("ACTION_STOP:$caller")
                    return START_NOT_STICKY
                } else {
                    if (!isForegroundAttached && (isRunning || isPaused)) {
                        startInForeground(buildTimerNotification())
                    }
                    Log.w(NOTIF_LOG_TAG, "Stop rejected: Ultra Strict Mode active until timer ends")
                }
            }

            ACTION_ALARM_TARGET_REACHED -> {
                if (!isForegroundAttached) {
                    startInForeground(buildTimerNotification())
                }
                Log.d(NOTIF_LOG_TAG, "onStartCommand: ACTION_ALARM_TARGET_REACHED received from exact wake alarm")
                onTimerTargetReached()
            }
        }

        return START_STICKY
    }

    private fun parseIntentExtras(intent: Intent?) {
        if (intent == null) return
        if (intent.hasExtra(EXTRA_MODE)) {
            mode = intent.getStringExtra(EXTRA_MODE) ?: "stopwatch"
        }
        if (intent.hasExtra(EXTRA_PHASE)) {
            phase = intent.getStringExtra(EXTRA_PHASE) ?: "work"
        }
        if (intent.hasExtra(EXTRA_START_TIME)) {
            startedAtMs = intent.getLongExtra(EXTRA_START_TIME, System.currentTimeMillis())
            startedElapsedRealtime = SystemClock.elapsedRealtime()
        } else if (startedAtMs == 0L) {
            startedAtMs = System.currentTimeMillis()
            startedElapsedRealtime = SystemClock.elapsedRealtime()
        }
        if (intent.hasExtra(EXTRA_ELAPSED_SECONDS)) {
            baseElapsedSeconds = intent.getIntExtra(EXTRA_ELAPSED_SECONDS, 0)
        }
        if (intent.hasExtra(EXTRA_TARGET_SECONDS)) {
            targetSeconds = intent.getIntExtra(EXTRA_TARGET_SECONDS, 0)
        }
        if (intent.hasExtra(EXTRA_SUBJECT)) {
            subject = intent.getStringExtra(EXTRA_SUBJECT) ?: ""
        }
        if (intent.hasExtra(EXTRA_SESSION_ID)) {
            val sid = intent.getStringExtra(EXTRA_SESSION_ID)
            if (!sid.isNullOrBlank()) {
                sessionId = sid
            }
        }
    }

    private fun handlePause() {
        if (!isRunning || isPaused) return
        // Calculate current elapsed up to pause moment using monotonic elapsedRealtime
        val runDeltaSeconds = if (startedElapsedRealtime > 0L) {
            ((SystemClock.elapsedRealtime() - startedElapsedRealtime) / 1000L).coerceAtLeast(0L).toInt()
        } else {
            ((System.currentTimeMillis() - startedAtMs) / 1000L).coerceAtLeast(0L).toInt()
        }
        baseElapsedSeconds += runDeltaSeconds
        isPaused = true
        if (!isStrictActive) {
            releaseWakeLock()
        }
        cancelScheduledFinishCheck()
        // Strict Mode remains actively enforced during pause until the timer is explicitly stopped
        if (isStrictActive) {
            startStrictMonitoring()
        }
        savePersistedState()

        if (mode == "countdown" && targetSeconds > 0 && baseElapsedSeconds >= targetSeconds) {
            Log.d(TAG, "Countdown already completed on pause. Terminating running notification.")
            handleStop()
            return
        }

        updateNotification()
        Log.d(TAG, "Timer paused at elapsed: $baseElapsedSeconds seconds")
    }

    private fun handleResume() {
        if (mode == "countdown" && targetSeconds > 0 && baseElapsedSeconds >= targetSeconds) {
            Log.w(TAG, "Resume rejected: Countdown already completed")
            return
        }

        val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        if (!isRunning && prefs.getBoolean("is_running", false)) {
            mode = prefs.getString("mode", "stopwatch") ?: "stopwatch"
            phase = prefs.getString("phase", "work") ?: "work"
            startedAtMs = prefs.getLong("start_time", System.currentTimeMillis())
            baseElapsedSeconds = prefs.getInt("elapsed_seconds", 0)
            targetSeconds = prefs.getInt("target_seconds", 0)
            subject = prefs.getString("subject", "") ?: ""
        }

        try {
            val strictPrefs = getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
            isStrictActive = strictPrefs.getBoolean("enabled", false)
            strictAllowedPackages = strictPrefs.getStringSet("allowed_packages", emptySet()) ?: emptySet()
        } catch (e: Exception) {
            Log.w(TAG, "Failed reading studyio_strict_prefs on resume", e)
        }
        startedAtMs = System.currentTimeMillis()
        startedElapsedRealtime = SystemClock.elapsedRealtime()
        hasCompletedCurrentTarget = false
        isRunning = true
        isPaused = false
        acquireWakeLock()
        savePersistedState()
        val notification = buildTimerNotification()
        startInForeground(notification)
        startNotificationWatchdog()
        scheduleFinishCheckIfNeeded()
        startStrictMonitoring()
        scheduleServiceWatchdog(this)
        Log.d(TAG, "Timer resumed at base elapsed: $baseElapsedSeconds seconds")
    }

    private fun handleStop(reason: String = "handleStop") {
        Log.d(NOTIF_LOG_TAG, "handleStop called (reason=$reason, sessionId=$sessionId)\n" + Log.getStackTraceString(Throwable("handleStop:$reason")))
        hasCompletedCurrentTarget = false
        stopNotificationWatchdog()
        cancelScheduledFinishCheck()
        cancelServiceWatchdog(this)
        releaseWakeLock()
        stopStrictMonitoring()
        clearPersistedState()
        sessionId = ""
        isRunning = false
        isPaused = false
        isServiceRunning = false
        isForegroundAttached = false
        Log.d(NOTIF_LOG_TAG, "stopForeground(STOP_FOREGROUND_REMOVE) & cancel($NOTIFICATION_ID_RUNNING) & stopSelf() reason=$reason")
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        val notificationManager = NotificationManagerCompat.from(this)
        notificationManager.cancel(NOTIFICATION_ID_RUNNING)
        stopSelf()
    }

    private fun startInForeground(notification: Notification): Boolean {
        val wasAttached = isForegroundAttached
        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        Log.d(NOTIF_LOG_TAG, "startForeground called (type=$fgsType, sessionId=$sessionId, wasAttached=$wasAttached)")
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID_RUNNING,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID_RUNNING, notification)
            }
            isForegroundAttached = true
            true
        } catch (e: Exception) {
            Log.e(NOTIF_LOG_TAG, "Failed to startForeground (wasAttached=$wasAttached)\n" + Log.getStackTraceString(e))
            isForegroundAttached = false
            try {
                NotificationManagerCompat.from(this).notify(NOTIFICATION_ID_RUNNING, notification)
            } catch (_: SecurityException) {
            }
            enforceStrictModeFromPrefs(applicationContext)
            if (!wasAttached) {
                Log.d(NOTIF_LOG_TAG, "stopSelf() called after startForeground failure to prevent FGS timeout crash\n" + Log.getStackTraceString(Throwable("startInForeground_catch")))
                stopSelf()
            }
            false
        }
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w(NOTIF_LOG_TAG, "onTimeout triggered by Android 15 (startId=$startId, fgsType=$fgsType, sessionId=$sessionId)")
        isForegroundAttached = false
        savePersistedState()
        if ((isRunning || isPaused) && !hasCompletedCurrentTarget) {
            try {
                postStandaloneTimerNotificationFromPrefs(applicationContext)
            } catch (_: Exception) {}
            scheduleServiceWatchdog(applicationContext)
            TimerWatchdogJobService.scheduleQuickRecovery(applicationContext)
        }
        stopSelf()
    }

    fun reanchorNotification() {
        if (!isRunning && !isPaused) return
        if (isForegroundAttached) {
            updateNotification()
            return
        }
        val notification = buildTimerNotification()
        startInForeground(notification)
    }

    private fun updateNotification() {
        if (!isRunning && !isPaused) return
        val notification = buildTimerNotification()
        val notificationManager = NotificationManagerCompat.from(this)
        try {
            notificationManager.notify(NOTIFICATION_ID_RUNNING, notification)
        } catch (e: SecurityException) {
            Log.e(TAG, "Missing notification permission to update notification", e)
        }
    }

    private fun buildTimerNotification(): Notification {
        return buildTimerNotificationForState(
            context = this,
            mode = mode,
            phase = phase,
            isRunning = isRunning,
            isPaused = isPaused,
            isUltraStrict = isUltraStrict,
            startedAtMs = startedAtMs,
            baseElapsedSeconds = baseElapsedSeconds,
            targetSeconds = targetSeconds,
            subject = subject
        )
    }

    private fun getNotificationTitle(): String {
        return when (mode) {
            "stopwatch" -> if (isPaused) "Stopwatch (Paused)" else "Stopwatch"
            "countdown" -> if (isPaused) "Countdown (Paused)" else "Countdown"
            "pomodoro" -> {
                val phaseLabel = if (phase == "break") "Pomodoro: Break" else "Pomodoro: Focus"
                if (isPaused) "$phaseLabel (Paused)" else phaseLabel
            }
            else -> "Study Timer"
        }
    }

    private fun scheduleFinishCheckIfNeeded() {
        cancelScheduledFinishCheck()
        if (isPaused || !isRunning) return

        val currentRunDeltaSeconds = if (isRunning && !isPaused && startedElapsedRealtime > 0L) {
            ((SystemClock.elapsedRealtime() - startedElapsedRealtime) / 1000L).coerceAtLeast(0L).toInt()
        } else if (isRunning && !isPaused && startedAtMs > 0L) {
            ((System.currentTimeMillis() - startedAtMs) / 1000L).coerceAtLeast(0L).toInt()
        } else {
            0
        }
        val totalElapsedSeconds = baseElapsedSeconds + currentRunDeltaSeconds

        // For Stopwatch: schedule native 12-hour "Still studying?" local notification
        if (mode == "stopwatch") {
            val twelveHoursSec = 12 * 3600
            val remainingSec = (twelveHoursSec - totalElapsedSeconds).coerceAtLeast(0)
            val delayMs = remainingSec * 1000L

            try {
                val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                val alertIntent = Intent(this, TimerNotificationReceiver::class.java).apply {
                    action = TimerNotificationReceiver.ACTION_STILL_STUDYING_ALERT
                }
                val pendingIntent = PendingIntent.getBroadcast(
                    this,
                    889,
                    alertIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val triggerAtMs = System.currentTimeMillis() + delayMs
                alarmManager?.let {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        it.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                    } else {
                        it.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
                    }
                }
                Log.d("StudyAlarm", "TimerForegroundService: Scheduled 12h StillStudying check in ${remainingSec}s")
            } catch (e: Exception) {
                Log.w("StudyAlarm", "Failed to schedule 12h StillStudying check", e)
            }
            return
        }

        if (targetSeconds <= 0) return
        val remainingSeconds = (targetSeconds - totalElapsedSeconds).coerceAtLeast(0)
        val delayMs = (remainingSeconds * 1000L)

        if (delayMs <= 0L) {
            onTimerTargetReached()
            return
        }

        // 1. In-app looper wall-clock check: polls every 15s for long timers (avoids uptimeMillis sleep drift in long postDelayed)
        val initialTargetMs = System.currentTimeMillis() + delayMs
        finishRunnable = object : Runnable {
            override fun run() {
                if (!isRunning || isPaused) return
                val nowMs = System.currentTimeMillis()
                if (nowMs >= initialTargetMs || getCurrentElapsedSeconds() >= targetSeconds) {
                    onTimerTargetReached()
                } else {
                    val remMs = (initialTargetMs - nowMs).coerceAtLeast(250L)
                    mainHandler.postDelayed(this, remMs.coerceAtMost(15_000L))
                }
            }
        }
        mainHandler.postDelayed(finishRunnable!!, delayMs.coerceAtMost(15_000L))

        // 2. Always arm exact wall-clock target finish broadcast so Ultra Strict unlocks on time even during CPU sleep
        try {
            val triggerAtMs = System.currentTimeMillis() + delayMs
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val finishIntent = Intent(this, TimerNotificationReceiver::class.java).apply {
                action = TimerNotificationReceiver.ACTION_TIMER_EXACT_FINISH
                setPackage(packageName)
            }
            val finishPending = PendingIntent.getBroadcast(
                this,
                888,
                finishIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                alarmManager?.canScheduleExactAlarms() ?: false
            } else {
                true
            }
            alarmManager?.let {
                if (canExact) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        it.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, finishPending)
                    } else {
                        it.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, finishPending)
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    it.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, finishPending)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to schedule ACTION_TIMER_EXACT_FINISH", e)
        }

        // 3. Hardware AlarmManager setAlarmClock via AlarmScheduler (guarantees wakeup in Doze, screen off, app closed)
        if (AlarmScheduler.isAlarmEnabled(this)) {
            try {
                val triggerAtMs = System.currentTimeMillis() + delayMs
                AlarmScheduler.scheduleAlarm(
                    context = this,
                    id = "timer_finish_alarm",
                    triggerAtMs = triggerAtMs,
                    label = if (mode == "pomodoro" && phase == "break") "Break Finished" else "Session Complete",
                    mode = mode,
                    phase = phase,
                    subject = subject,
                    durationSeconds = targetSeconds.toLong()
                )
                Log.d("StudyAlarm", "TimerForegroundService: Scheduled AlarmClock via AlarmScheduler in ${delayMs / 1000}s (at $triggerAtMs)")
            } catch (e: Exception) {
                Log.w("StudyAlarm", "Failed to schedule AlarmClock in TimerForegroundService", e)
            }
        } else {
            Log.d("StudyAlarm", "TimerForegroundService: Alarm is disabled by user, skipping AlarmScheduler.scheduleAlarm")
        }
    }

    private fun cancelScheduledFinishCheck(cancelHardwareAlarm: Boolean = true) {
        finishRunnable?.let {
            mainHandler.removeCallbacks(it)
            finishRunnable = null
        }
        if (!cancelHardwareAlarm) return
        try {
            AlarmScheduler.cancelAlarm(this, "timer_finish_alarm")
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val alarmIntent = Intent(this, TimerNotificationReceiver::class.java).apply {
                action = TimerNotificationReceiver.ACTION_TIMER_EXACT_FINISH
            }
            val pendingIntent = PendingIntent.getBroadcast(
                this,
                888,
                alarmIntent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (pendingIntent != null) {
                alarmManager?.cancel(pendingIntent)
                pendingIntent.cancel()
            }

            // Also cancel 12-hour Still Studying alarm & dismiss notification
            val alertIntent = Intent(this, TimerNotificationReceiver::class.java).apply {
                action = TimerNotificationReceiver.ACTION_STILL_STUDYING_ALERT
            }
            val alertPending = PendingIntent.getBroadcast(
                this,
                889,
                alertIntent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (alertPending != null) {
                alarmManager?.cancel(alertPending)
                alertPending.cancel()
            }
            val notifManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            notifManager?.cancel(TimerNotificationReceiver.STILL_STUDYING_NOTIF_ID)
        } catch (_: Exception) {}
    }

    private fun onTimerTargetReached() {
        val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        if (hasCompletedCurrentTarget || (!isRunning && prefs.getBoolean("is_completed", false))) {
            Log.d("StudyAlarm", "TimerForegroundService: ignoring duplicate onTimerTargetReached (already completed)")
            cancelScheduledFinishCheck()
            return
        }
        hasCompletedCurrentTarget = true
        Log.d("StudyAlarm", "TimerForegroundService: onTimerTargetReached: mode=$mode, phase=$phase, isUltra=$isUltraStrict")
        cancelScheduledFinishCheck()
        val wasUltra = isUltraStrict
        if (isUltraStrict) {
            isUltraStrict = false
            try {
                val strictPrefs = getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
                strictPrefs.edit().putBoolean("is_ultra", false).apply()
            } catch (e: Exception) {
                Log.w(TAG, "Failed clearing is_ultra on target reached", e)
            }
        }

        // Wake screen if phone screen is OFF / sleeping so lockscreen lights up with notification
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            @Suppress("DEPRECATION")
            val screenWakeLock = pm?.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.ON_AFTER_RELEASE,
                "StudyIO:CountdownFinishScreenWake"
            )
            screenWakeLock?.acquire(10000L) // Light up screen for 10s
        } catch (e: Exception) {
            Log.w(TAG, "Could not acquire screen wakeup lock", e)
        }

        // Ring native AlarmService with sound, vibration, and full-screen intent ONLY if alarm is enabled
        if (AlarmScheduler.isAlarmEnabled(this)) {
            AlarmScheduler.triggerAlarmNow(
                context = this,
                id = "timer_target_reached",
                label = if (mode == "pomodoro" && phase == "break") "Break Finished" else "Session Complete",
                mode = mode,
                phase = phase,
                subject = subject,
                durationSeconds = targetSeconds.toLong()
            )
        } else {
            Log.d(TAG, "TimerForegroundService: Alarm is disabled by user, skipping AlarmScheduler.triggerAlarmNow")
        }

        postFinishAlertNotification(wasUltra)

        if (mode == "pomodoro" || mode == "countdown") {
            Log.d(TAG, "$mode ($phase) completed: preserving completed state and updating notification")
            stopNotificationWatchdog()
            baseElapsedSeconds = targetSeconds
            isPaused = true
            isRunning = false
            cancelScheduledFinishCheck()
            cancelServiceWatchdog(this)
            releaseWakeLock()
            stopStrictMonitoring()

            // Persist completed state so app restores finished session when opened
            try {
                val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
                prefs.edit().apply {
                    putBoolean("is_running", false)
                    putBoolean("is_paused", true)
                    putBoolean("is_completed", true)
                    putString("mode", mode)
                    putString("phase", phase)
                    putLong("start_time", startedAtMs)
                    putInt("elapsed_seconds", targetSeconds)
                    putInt("target_seconds", targetSeconds)
                    putString("subject", subject)
                    commit()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed to persist completed $mode state", e)
            }

            // Update running notification to a completed notification instead of removing it!
            val completedNotification = buildCompletedNotification()
            val notificationManager = NotificationManagerCompat.from(this)
            notificationManager.notify(NOTIFICATION_ID_RUNNING, completedNotification)
            isForegroundAttached = false
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
        }
    }

    private fun buildCompletedNotification(): Notification {
        val subjectDisplay = if (subject.isNotBlank()) subject else "Study Session"
        val title = "🎉 Focus Session Complete!"
        val body = "$subjectDisplay (${formatSeconds(targetSeconds)}) · Tap to view and save session"

        val contentIntent = createContentPendingIntent()

        val builder = NotificationCompat.Builder(this, CHANNEL_ID_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_studyio)
            .setColor(androidx.core.content.ContextCompat.getColor(this, R.color.colorNotification))
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setOngoing(false)
            .setContentIntent(contentIntent)

        if (subject.isNotBlank()) {
            builder.setSubText(subject)
        }

        try {
            val largeIcon = android.graphics.BitmapFactory.decodeResource(resources, R.mipmap.ic_launcher)
            if (largeIcon != null) {
                builder.setLargeIcon(largeIcon)
            }
        } catch (_: Exception) {}

        return builder.build()
    }

    private fun postFinishAlertNotification(wasUltra: Boolean = false) {
        val title = when {
            wasUltra -> "⚡ Ultra Strict Completed!"
            mode == "countdown" -> "Countdown Finished!"
            mode == "pomodoro" -> if (phase == "work") "Focus session complete!" else "Break time is over!"
            else -> "Study Goal Reached!"
        }
        val body = when {
            wasUltra -> "Lockdown lifted! Return to Study.io to save your session."
            mode == "countdown" -> "Great focus session! Take a moment to record your notes."
            mode == "pomodoro" -> if (phase == "work") "Time for a well-deserved break." else "Ready to jump back in?"
            else -> "Session complete."
        }

        val alarmSound = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM)
            ?: android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION)

        val builder = NotificationCompat.Builder(this, CHANNEL_ID_ALERTS)
            .setSmallIcon(R.drawable.ic_stat_studyio)
            .setColor(androidx.core.content.ContextCompat.getColor(this, R.color.colorNotification))
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setSound(alarmSound)
            .setVibrate(longArrayOf(0, 500, 250, 500, 250, 1000))
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(createContentPendingIntent())

        try {
            val largeIcon = android.graphics.BitmapFactory.decodeResource(resources, R.mipmap.ic_launcher)
            if (largeIcon != null) {
                builder.setLargeIcon(largeIcon)
            }
        } catch (_: Exception) {}

        val notificationManager = NotificationManagerCompat.from(this)
        try {
            notificationManager.notify(NOTIFICATION_ID_FINISHED, builder.build())
        } catch (e: SecurityException) {
            Log.e(TAG, "Cannot show finish alert notification", e)
        }
    }

    private fun createContentPendingIntent(): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_MAIN
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("tab", "timer")
        }
        return PendingIntent.getActivity(
            this,
            201,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createDeletePendingIntent(): PendingIntent {
        val intent = Intent(this, TimerNotificationReceiver::class.java).apply {
            action = TimerNotificationReceiver.ACTION_NOTIFICATION_DELETED
            setPackage(packageName)
        }
        return PendingIntent.getBroadcast(
            this,
            202,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createActionPendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, TimerNotificationReceiver::class.java).apply {
            this.action = action
            setPackage(packageName)
        }
        return PendingIntent.getBroadcast(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun formatSeconds(seconds: Int): String {
        val s = seconds.coerceAtLeast(0)
        val hrs = s / 3600
        val mins = (s % 3600) / 60
        val secs = s % 60
        return if (hrs > 0) {
            String.format("%d:%02d:%02d", hrs, mins, secs)
        } else {
            String.format("%02d:%02d", mins, secs)
        }
    }

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val notificationManager = getSystemService(NotificationManager::class.java) ?: return

            // Channel 1: timer_running_live (IMPORTANCE_LOW so ongoing foreground timer stays persistent without noisy alerts or OEM interruption flags)
            val runningChannel = NotificationChannel(
                CHANNEL_ID_RUNNING,
                "Running Timer",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows live ongoing focus timer in the notification shade"
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                enableVibration(false)
                setSound(null, null)
            }
            notificationManager.createNotificationChannel(runningChannel)

            // Channel 2: timer_alerts (HIGH importance, with sound & vibration)
            val alertsChannel = NotificationChannel(
                CHANNEL_ID_ALERTS,
                "Timer Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alerts when countdowns and Pomodoro phases complete"
                enableVibration(true)
                setShowBadge(true)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            notificationManager.createNotificationChannel(alertsChannel)
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        Log.d(NOTIF_LOG_TAG, "onTaskRemoved: app closed from recent menu. sessionId=$sessionId running=$isRunning paused=$isPaused")
        TimerIpcProvider.markUiBackgroundLocal()
        val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        val wasPersistedRunning = prefs.getBoolean("is_running", false)

        // If a timer is currently active (running or paused), DO NOT stop the service or remove the notification!
        // The timer must continue running seamlessly in the background and the notification must remain visible.
        if (isRunning || isPaused || wasPersistedRunning) {
            Log.d(NOTIF_LOG_TAG, "onTaskRemoved: keeping TimerForegroundService alive in background")
            savePersistedState()
            if (!isPaused) {
                acquireWakeLock()
                scheduleFinishCheckIfNeeded()
            }
            if (isStrictActive) {
                startStrictMonitoring()
            }
            if (!isNotificationVisible(this)) {
                reanchorNotification()
            }
            scheduleServiceWatchdog(this, WATCHDOG_INTERVAL_MS)
            TimerWatchdogJobService.scheduleQuickRecovery(this)
        } else {
            cancelServiceWatchdog(this)
            handleStop("onTaskRemoved_idle")
        }
    }

    override fun onDestroy() {
        Log.d(NOTIF_LOG_TAG, "TimerForegroundService.onDestroy called (sessionId=$sessionId)\n" + Log.getStackTraceString(Throwable("TimerForegroundService.onDestroy")))
        super.onDestroy()
        try {
            screenStateReceiver?.let { unregisterReceiver(it) }
            screenStateReceiver = null
        } catch (_: Exception) {}
        stopNotificationWatchdog()
        val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        val stillActive = (prefs.getBoolean("is_running", false) || prefs.getBoolean("is_paused", false)) &&
            !prefs.getBoolean("is_completed", false) &&
            !hasCompletedCurrentTarget
        cancelScheduledFinishCheck(cancelHardwareAlarm = !stillActive)
        releaseWakeLock()
        stopStrictMonitoring()
        instance = null
        isServiceRunning = false
        isForegroundAttached = false

        // If the OS/OEM killed this service while a timer is still active, schedule immediate recovery
        try {
            if (stillActive) {
                Log.w(TAG, "TimerForegroundService destroyed unexpectedly while timer active — scheduling recovery")
                scheduleServiceWatchdog(this, 1_500L)
                TimerWatchdogJobService.scheduleQuickRecovery(this)
            } else {
                cancelServiceWatchdog(this)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to schedule service recovery in onDestroy", e)
        }

        Log.d(TAG, "TimerForegroundService destroyed")
    }
}
