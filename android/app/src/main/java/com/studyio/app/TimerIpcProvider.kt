package com.studyio.app

import android.app.ActivityManager
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import android.os.Parcelable
import android.util.Log

/**
 * Dedicated ContentProvider hosted inside the ":timer" background process.
 * Serves as the single source of truth for timer state, strict mode prefs, alarm state,
 * and UI lifecycle flags across ":main" (WebView) and ":timer" (Foreground Service) processes.
 */
class TimerIpcProvider : ContentProvider() {

    companion object {
        private const val TAG = "TimerIpcProvider"
        const val AUTHORITY = "com.studyio.app.timer_ipc"
        val CONTENT_URI: Uri = Uri.parse("content://$AUTHORITY")

        const val ACTION_INTERNAL_PLUGIN_EVENT = "com.studyio.app.INTERNAL_PLUGIN_EVENT"
        const val EXTRA_EVENT_TYPE = "eventType"
        const val EXTRA_ACTION_NAME = "action"

        private const val METHOD_SET_UI_FOREGROUND = "set_ui_foreground"
        private const val METHOD_GET_UI_FOREGROUND = "get_ui_foreground"
        private const val METHOD_SET_UI_PLUGIN_ACTIVE = "set_ui_plugin_active"
        private const val METHOD_GET_LIVE_STATE = "get_live_state"
        private const val METHOD_CLEAR_PENDING_STOP = "clear_pending_stop"
        private const val METHOD_IS_SERVICE_RUNNING = "is_service_running"
        private const val METHOD_PAUSE_TIMER = "pause_timer"
        private const val METHOD_RESUME_TIMER = "resume_timer"
        private const val METHOD_STOP_TIMER = "stop_timer"
        private const val METHOD_SYNC_STRICT_CONFIG = "sync_strict_config"
        private const val METHOD_GET_STRICT_FLAGS = "get_strict_flags"
        private const val METHOD_SET_UNINSTALL_PROTECTION = "set_uninstall_protection"
        private const val METHOD_GET_ALARM_STATE = "get_alarm_state"
        private const val METHOD_SCHEDULE_ALARM = "schedule_alarm"
        private const val METHOD_CANCEL_ALARM = "cancel_alarm"
        private const val METHOD_STOP_ALARM = "stop_alarm"
        private const val METHOD_SET_ALARM_ENABLED = "set_alarm_enabled"
        private const val METHOD_IS_ALARM_ENABLED = "is_alarm_enabled"

        @Volatile
        var uiInForeground: Boolean = false
            private set

        @Volatile
        var uiPluginActive: Boolean = false
            private set

        fun isAppInForeground(context: Context): Boolean {
            return try {
                val res = context.contentResolver.call(CONTENT_URI, METHOD_GET_UI_FOREGROUND, null, null)
                res?.getBoolean("foreground", false) ?: false
            } catch (_: Exception) {
                uiInForeground && isMainProcessInForeground(context)
            }
        }

        fun isMainProcessInForeground(context: Context): Boolean {
            return try {
                val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
                val procs = am.runningAppProcesses ?: return false
                val mainProcName = context.packageName
                procs.any {
                    it.processName == mainProcName &&
                        it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
                }
            } catch (_: Exception) {
                false
            }
        }

        fun markUiBackgroundLocal() {
            uiInForeground = false
        }

        fun setUiForeground(context: Context, foreground: Boolean) {
            uiInForeground = foreground
            try {
                val extras = Bundle().apply { putBoolean("foreground", foreground) }
                context.contentResolver.call(CONTENT_URI, METHOD_SET_UI_FOREGROUND, null, extras)
            } catch (e: Exception) {
                Log.w(TAG, "setUiForeground IPC failed", e)
            }
        }

        fun setUiPluginActive(context: Context, active: Boolean) {
            uiPluginActive = active
            try {
                val extras = Bundle().apply { putBoolean("active", active) }
                context.contentResolver.call(CONTENT_URI, METHOD_SET_UI_PLUGIN_ACTIVE, null, extras)
            } catch (e: Exception) {
                Log.w(TAG, "setUiPluginActive IPC failed", e)
            }
        }

        fun dispatchPluginEvent(context: Context, eventType: String, actionName: String): Boolean {
            if (!uiPluginActive || !isMainProcessAlive(context)) {
                return false
            }
            return try {
                val intent = Intent(ACTION_INTERNAL_PLUGIN_EVENT).apply {
                    setPackage(context.packageName)
                    putExtra(EXTRA_EVENT_TYPE, eventType)
                    putExtra(EXTRA_ACTION_NAME, actionName)
                }
                context.sendBroadcast(intent)
                Log.d(TAG, "Dispatched cross-process plugin event: $eventType -> $actionName")
                true
            } catch (e: Exception) {
                Log.w(TAG, "Failed dispatching cross-process plugin event", e)
                false
            }
        }

        private fun isMainProcessAlive(context: Context): Boolean {
            return try {
                val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
                val procs = am.runningAppProcesses ?: return false
                val mainProcName = context.packageName
                procs.any { it.processName == mainProcName }
            } catch (_: Exception) {
                false
            }
        }

        fun getLiveState(context: Context): TimerForegroundService.Companion.LiveTimerState {
            return try {
                val b = context.contentResolver.call(CONTENT_URI, METHOD_GET_LIVE_STATE, null, null)
                if (b != null) {
                    TimerForegroundService.Companion.LiveTimerState(
                        isActive = b.getBoolean("isServiceActive", false),
                        isRunning = b.getBoolean("isRunning", false),
                        isPaused = b.getBoolean("isPaused", false),
                        isCompleted = b.getBoolean("isCompleted", false),
                        mode = b.getString("mode", "stopwatch") ?: "stopwatch",
                        phase = b.getString("phase", "work") ?: "work",
                        startTime = b.getLong("startTime", 0L),
                        elapsedSeconds = b.getInt("elapsedSeconds", 0),
                        baseElapsedSeconds = b.getInt("baseElapsedSeconds", 0),
                        targetSeconds = b.getInt("targetSeconds", 0),
                        subject = b.getString("subject", "") ?: "",
                        sessionId = b.getString("sessionId", "") ?: ""
                    )
                } else {
                    TimerForegroundService.getLiveState(context)
                }
            } catch (_: Exception) {
                TimerForegroundService.getLiveState(context)
            }
        }

        fun getPendingStopState(context: Context): TimerForegroundService.Companion.PendingStopState {
            return try {
                val b = context.contentResolver.call(CONTENT_URI, METHOD_GET_LIVE_STATE, null, null)
                if (b != null) {
                    TimerForegroundService.Companion.PendingStopState(
                        hasPendingStop = b.getBoolean("hasPendingStop", false),
                        sessionId = b.getString("pendingStopSessionId", "") ?: "",
                        mode = b.getString("pendingStopMode", "stopwatch") ?: "stopwatch",
                        phase = b.getString("pendingStopPhase", "work") ?: "work",
                        startTime = b.getLong("pendingStopStartTime", 0L),
                        stoppedAtMs = b.getLong("pendingStopStoppedAtMs", 0L),
                        elapsedSeconds = b.getInt("pendingStopElapsedSeconds", 0),
                        targetSeconds = b.getInt("pendingStopTargetSeconds", 0),
                        subject = b.getString("pendingStopSubject", "") ?: "",
                        isCompleted = b.getBoolean("pendingStopIsCompleted", false)
                    )
                } else {
                    TimerForegroundService.getPendingStopState(context)
                }
            } catch (_: Exception) {
                TimerForegroundService.getPendingStopState(context)
            }
        }

        fun clearPendingStopState(context: Context) {
            try {
                context.contentResolver.call(CONTENT_URI, METHOD_CLEAR_PENDING_STOP, null, null)
            } catch (_: Exception) {
                TimerForegroundService.clearPendingStopState(context)
            }
        }

        fun isServiceRunning(context: Context): Boolean {
            return try {
                val b = context.contentResolver.call(CONTENT_URI, METHOD_IS_SERVICE_RUNNING, null, null)
                b?.getBoolean("isRunning", false) ?: TimerForegroundService.isServiceRunning
            } catch (_: Exception) {
                TimerForegroundService.isServiceRunning
            }
        }

        fun pauseTimer(context: Context) {
            try {
                context.contentResolver.call(CONTENT_URI, METHOD_PAUSE_TIMER, null, null)
            } catch (e: Exception) {
                Log.w(TAG, "pauseTimer IPC failed, fallback direct", e)
                TimerForegroundService.pauseDirect(context)
            }
        }

        fun resumeTimer(context: Context) {
            try {
                context.contentResolver.call(CONTENT_URI, METHOD_RESUME_TIMER, null, null)
            } catch (e: Exception) {
                Log.w(TAG, "resumeTimer IPC failed, fallback direct", e)
                TimerForegroundService.resumeDirect(context)
            }
        }

        fun stopTimer(context: Context, expectedSessionId: String? = null, caller: String = "ipc") {
            try {
                val extras = Bundle().apply {
                    expectedSessionId?.let { putString("sessionId", it) }
                    putString("caller", caller)
                }
                context.contentResolver.call(CONTENT_URI, METHOD_STOP_TIMER, null, extras)
            } catch (e: Exception) {
                Log.w(TAG, "stopTimer IPC failed, fallback direct", e)
                TimerForegroundService.stopDirect(context, expectedSessionId, caller)
            }
        }

        fun syncStrictConfig(
            context: Context,
            enabled: Boolean,
            allowedPackages: Set<String>,
            isUltra: Boolean,
            uninstallProtection: Boolean
        ) {
            val extras = Bundle().apply {
                putBoolean("enabled", enabled)
                putStringArrayList("allowedPackages", ArrayList(allowedPackages))
                putBoolean("isUltra", isUltra)
                putBoolean("uninstallProtection", uninstallProtection)
            }
            context.contentResolver.call(CONTENT_URI, METHOD_SYNC_STRICT_CONFIG, null, extras)
        }

        data class StrictFlags(
            val enabled: Boolean,
            val isUltra: Boolean,
            val uninstallProtection: Boolean,
            val isUltraSessionActive: Boolean
        )

        fun getStrictFlags(context: Context): StrictFlags {
            return try {
                val b = context.contentResolver.call(CONTENT_URI, METHOD_GET_STRICT_FLAGS, null, null)
                if (b != null) {
                    StrictFlags(
                        enabled = b.getBoolean("enabled", false),
                        isUltra = b.getBoolean("isUltra", false),
                        uninstallProtection = b.getBoolean("uninstallProtection", false),
                        isUltraSessionActive = b.getBoolean("isUltraSessionActive", false)
                    )
                } else {
                    StrictFlags(false, false, false, false)
                }
            } catch (_: Exception) {
                StrictFlags(false, false, false, false)
            }
        }

        fun setUninstallProtection(context: Context, enabled: Boolean) {
            try {
                val extras = Bundle().apply { putBoolean("enabled", enabled) }
                context.contentResolver.call(CONTENT_URI, METHOD_SET_UNINSTALL_PROTECTION, null, extras)
            } catch (e: Exception) {
                Log.w(TAG, "setUninstallProtection IPC failed", e)
            }
        }

        data class AlarmStateBundle(
            val isRinging: Boolean,
            val alarmStartedAtMs: Long,
            val mode: String,
            val phase: String,
            val subject: String,
            val durationSeconds: Long
        )

        fun getAlarmState(context: Context): AlarmStateBundle {
            return try {
                val b = context.contentResolver.call(CONTENT_URI, METHOD_GET_ALARM_STATE, null, null)
                if (b != null) {
                    AlarmStateBundle(
                        isRinging = b.getBoolean("isRinging", false),
                        alarmStartedAtMs = b.getLong("alarmStartedAtMs", 0L),
                        mode = b.getString("mode", "countdown") ?: "countdown",
                        phase = b.getString("phase", "work") ?: "work",
                        subject = b.getString("subject", "") ?: "",
                        durationSeconds = b.getLong("durationSeconds", 0L)
                    )
                } else {
                    AlarmStateBundle(false, 0L, "countdown", "work", "", 0L)
                }
            } catch (_: Exception) {
                AlarmStateBundle(false, 0L, "countdown", "work", "", 0L)
            }
        }

        fun scheduleAlarm(
            context: Context,
            id: String,
            triggerAtMs: Long,
            label: String,
            mode: String,
            phase: String,
            subject: String,
            durationSeconds: Long
        ): Boolean {
            return try {
                val extras = Bundle().apply {
                    putString("id", id)
                    putLong("triggerAtMs", triggerAtMs)
                    putString("label", label)
                    putString("mode", mode)
                    putString("phase", phase)
                    putString("subject", subject)
                    putLong("durationSeconds", durationSeconds)
                }
                val b = context.contentResolver.call(CONTENT_URI, METHOD_SCHEDULE_ALARM, null, extras)
                b?.getBoolean("success", false) ?: false
            } catch (e: Exception) {
                Log.w(TAG, "scheduleAlarm IPC failed", e)
                AlarmScheduler.scheduleAlarm(context, id, triggerAtMs, label, mode, phase, subject, durationSeconds)
            }
        }

        fun cancelAlarm(context: Context, id: String? = null) {
            try {
                val extras = Bundle().apply {
                    if (id != null) putString("id", id)
                }
                context.contentResolver.call(CONTENT_URI, METHOD_CANCEL_ALARM, null, extras)
            } catch (e: Exception) {
                Log.w(TAG, "cancelAlarm IPC failed", e)
                AlarmScheduler.cancelAlarm(context, id)
            }
        }

        fun stopAlarm(context: Context) {
            try {
                context.contentResolver.call(CONTENT_URI, METHOD_STOP_ALARM, null, null)
            } catch (e: Exception) {
                Log.w(TAG, "stopAlarm IPC failed", e)
                AlarmScheduler.cancelAlarm(context)
                AlarmScheduler.markAlarmDismissed(context)
                AlarmService.stopAlarmService(context)
            }
        }

        fun setAlarmEnabled(context: Context, enabled: Boolean) {
            try {
                val extras = Bundle().apply { putBoolean("enabled", enabled) }
                context.contentResolver.call(CONTENT_URI, METHOD_SET_ALARM_ENABLED, null, extras)
            } catch (e: Exception) {
                Log.w(TAG, "setAlarmEnabled IPC failed", e)
                AlarmScheduler.setAlarmEnabled(context, enabled)
            }
        }

        fun isAlarmEnabled(context: Context): Boolean {
            return try {
                val b = context.contentResolver.call(CONTENT_URI, METHOD_IS_ALARM_ENABLED, null, null)
                b?.getBoolean("enabled", true) ?: true
            } catch (_: Exception) {
                AlarmScheduler.isAlarmEnabled(context)
            }
        }
    }

    override fun onCreate(): Boolean {
        Log.d(TAG, "TimerIpcProvider initialized in :timer process")
        return true
    }

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        val ctx = context ?: return null
        return when (method) {
            METHOD_SET_UI_FOREGROUND -> {
                uiInForeground = extras?.getBoolean("foreground", false) ?: false
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_GET_UI_FOREGROUND -> {
                val actuallyForeground = uiInForeground && isMainProcessInForeground(ctx)
                if (uiInForeground && !actuallyForeground) {
                    uiInForeground = false
                }
                Bundle().apply { putBoolean("foreground", actuallyForeground) }
            }

            METHOD_SET_UI_PLUGIN_ACTIVE -> {
                uiPluginActive = extras?.getBoolean("active", false) ?: false
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_GET_LIVE_STATE -> {
                val state = TimerForegroundService.getLiveState(ctx)
                val pending = TimerForegroundService.getPendingStopState(ctx)
                Bundle().apply {
                    putBoolean("isServiceActive", state.isActive)
                    putBoolean("isRunning", state.isRunning)
                    putBoolean("isPaused", state.isPaused)
                    putBoolean("isCompleted", state.isCompleted)
                    putString("mode", state.mode)
                    putString("phase", state.phase)
                    putLong("startTime", state.startTime)
                    putInt("elapsedSeconds", state.elapsedSeconds)
                    putInt("baseElapsedSeconds", state.baseElapsedSeconds)
                    putInt("targetSeconds", state.targetSeconds)
                    putString("subject", state.subject)
                    putString("sessionId", state.sessionId)
                    putBoolean("hasPendingStop", pending.hasPendingStop)
                    putString("pendingStopSessionId", pending.sessionId)
                    putString("pendingStopMode", pending.mode)
                    putString("pendingStopPhase", pending.phase)
                    putLong("pendingStopStartTime", pending.startTime)
                    putLong("pendingStopStoppedAtMs", pending.stoppedAtMs)
                    putInt("pendingStopElapsedSeconds", pending.elapsedSeconds)
                    putInt("pendingStopTargetSeconds", pending.targetSeconds)
                    putString("pendingStopSubject", pending.subject)
                    putBoolean("pendingStopIsCompleted", pending.isCompleted)
                }
            }

            METHOD_CLEAR_PENDING_STOP -> {
                TimerForegroundService.clearPendingStopState(ctx)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_IS_SERVICE_RUNNING -> {
                Bundle().apply { putBoolean("isRunning", TimerForegroundService.isServiceRunning) }
            }

            METHOD_PAUSE_TIMER -> {
                TimerForegroundService.pauseDirect(ctx)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_RESUME_TIMER -> {
                TimerForegroundService.resumeDirect(ctx)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_STOP_TIMER -> {
                val expectedSessionId = extras?.getString("sessionId")
                val caller = extras?.getString("caller") ?: "ipc"
                TimerForegroundService.stopDirect(ctx, expectedSessionId, caller)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_SYNC_STRICT_CONFIG -> {
                val enabled = extras?.getBoolean("enabled", false) ?: false
                val isUltra = extras?.getBoolean("isUltra", false) ?: false
                val uninstallProtection = extras?.getBoolean("uninstallProtection", true) ?: true
                val list = extras?.getStringArrayList("allowedPackages") ?: arrayListOf()
                val allowedSet = list.toSet()

                val prefs = ctx.getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
                prefs.edit()
                    .putBoolean("enabled", enabled)
                    .putBoolean("is_ultra", isUltra)
                    .putBoolean("uninstall_protection", uninstallProtection)
                    .putStringSet("allowed_packages", allowedSet)
                    .commit()

                TimerForegroundService.updateStrictConfig(ctx, enabled, allowedSet, isUltra, uninstallProtection)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_GET_STRICT_FLAGS -> {
                val prefs = ctx.getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
                Bundle().apply {
                    putBoolean("enabled", prefs.getBoolean("enabled", false))
                    putBoolean("isUltra", prefs.getBoolean("is_ultra", false))
                    putBoolean("uninstallProtection", prefs.getBoolean("uninstall_protection", false))
                    putBoolean("isUltraSessionActive", StudyDeviceAdminReceiver.isUltraStrictSessionActive(ctx))
                }
            }

            METHOD_SET_UNINSTALL_PROTECTION -> {
                val enabled = extras?.getBoolean("enabled", false) ?: false
                val prefs = ctx.getSharedPreferences("studyio_strict_prefs", Context.MODE_PRIVATE)
                prefs.edit().putBoolean("uninstall_protection", enabled).commit()
                TimerForegroundService.refreshStrictFromPrefs(ctx)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_GET_ALARM_STATE -> {
                Bundle().apply {
                    putBoolean("isRinging", AlarmService.isRinging)
                    putLong("alarmStartedAtMs", AlarmService.alarmStartedAtMs)
                    putString("mode", AlarmService.alarmMode)
                    putString("phase", AlarmService.alarmPhase)
                    putString("subject", AlarmService.alarmSubject)
                    putLong("durationSeconds", AlarmService.alarmDurationSeconds)
                }
            }

            METHOD_SCHEDULE_ALARM -> {
                val id = extras?.getString("id", "timer_alarm") ?: "timer_alarm"
                val triggerAtMs = extras?.getLong("triggerAtMs", 0L) ?: 0L
                val label = extras?.getString("label", "Session Complete") ?: "Session Complete"
                val mode = extras?.getString("mode", "countdown") ?: "countdown"
                val phase = extras?.getString("phase", "work") ?: "work"
                val subject = extras?.getString("subject", "") ?: ""
                val durationSeconds = extras?.getLong("durationSeconds", 0L) ?: 0L
                val scheduled = AlarmScheduler.scheduleAlarm(ctx, id, triggerAtMs, label, mode, phase, subject, durationSeconds)
                Bundle().apply { putBoolean("success", scheduled) }
            }

            METHOD_CANCEL_ALARM -> {
                val id = extras?.getString("id")
                AlarmScheduler.cancelAlarm(ctx, id)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_STOP_ALARM -> {
                AlarmScheduler.cancelAlarm(ctx)
                AlarmScheduler.markAlarmDismissed(ctx)
                AlarmService.stopAlarmService(ctx)
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_SET_ALARM_ENABLED -> {
                val enabled = extras?.getBoolean("enabled", true) ?: true
                AlarmScheduler.setAlarmEnabled(ctx, enabled)
                if (!enabled) {
                    AlarmScheduler.cancelAlarm(ctx)
                    AlarmService.stopAlarmService(ctx)
                }
                Bundle().apply { putBoolean("ok", true) }
            }

            METHOD_IS_ALARM_ENABLED -> {
                Bundle().apply { putBoolean("enabled", AlarmScheduler.isAlarmEnabled(ctx)) }
            }

            else -> super.call(method, arg, extras)
        }
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
