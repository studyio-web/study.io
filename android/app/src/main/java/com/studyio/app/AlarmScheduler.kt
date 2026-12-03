package com.studyio.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.util.Log

data class PendingAlarmData(
    val id: String,
    val triggerAtMs: Long,
    val label: String,
    val mode: String,
    val phase: String,
    val subject: String,
    val durationSeconds: Long
)

object AlarmScheduler {
    private const val TAG = "StudyAlarm"
    private const val PREFS_NAME = "studyio_alarm_prefs"
    private const val KEY_ALARM_ID = "alarm_id"
    private const val KEY_TRIGGER_AT = "alarm_trigger_at"
    private const val KEY_LABEL = "alarm_label"
    private const val KEY_MODE = "alarm_mode"
    private const val KEY_PHASE = "alarm_phase"
    private const val KEY_SUBJECT = "alarm_subject"
    private const val KEY_DURATION = "alarm_duration"
    private const val KEY_ALARM_ENABLED = "alarm_enabled"
    private const val KEY_DISMISSED_AT = "alarm_dismissed_at"

    fun isAlarmEnabled(context: Context): Boolean {
        // 1. Check alarm prefs
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.contains(KEY_ALARM_ENABLED)) {
            return prefs.getBoolean(KEY_ALARM_ENABLED, true)
        }
        // 2. Fallback to CapacitorStorage (shared with web app)
        try {
            val capPrefs = context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)
            val capVal = capPrefs.getString("studyio_timer_alarm_enabled", null)
            if (capVal != null) {
                return capVal.toBoolean()
            }
        } catch (_: Exception) {}
        return true
    }

    fun setAlarmEnabled(context: Context, enabled: Boolean) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(KEY_ALARM_ENABLED, enabled).apply()
        try {
            val capPrefs = context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)
            capPrefs.edit().putString("studyio_timer_alarm_enabled", enabled.toString()).apply()
        } catch (_: Exception) {}
        Log.d(TAG, "AlarmScheduler.setAlarmEnabled: $enabled")
        if (!enabled) {
            cancelAlarm(context)
        }
    }

    fun canScheduleExact(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val can = alarmManager?.canScheduleExactAlarms() ?: false
            Log.d(TAG, "canScheduleExactAlarms check: $can")
            return can
        }
        return true
    }

    fun scheduleAlarm(
        context: Context,
        id: String,
        triggerAtMs: Long,
        label: String = "Session Complete",
        mode: String = "countdown",
        phase: String = "work",
        subject: String = "",
        durationSeconds: Long = 0
    ): Boolean {
        if (!isAlarmEnabled(context)) {
            Log.d(TAG, "Alarm disabled by user setting, skipping scheduleAlarm for '$id'")
            cancelAlarm(context, id)
            return false
        }

        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        if (alarmManager == null) {
            Log.e(TAG, "AlarmManager not available on this device")
            return false
        }

        // Cancel any existing pending alarm first (guarantees strictly only one pending alarm)
        cancelAlarm(context, id)
        clearAlarmDismissed(context)

        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = AlarmReceiver.ACTION_TRIGGER_ALARM
            putExtra("id", id)
            putExtra("label", label)
            putExtra("mode", mode)
            putExtra("phase", phase)
            putExtra("subject", subject)
            putExtra("durationSeconds", durationSeconds)
            putExtra("triggerAtMs", triggerAtMs)
        }

        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)

        val operation = PendingIntent.getBroadcast(context, 1001, intent, pendingFlags)

        // Show Intent for AlarmClockInfo: opens MainActivity directly on click in status bar/clock
        val showIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("tab", "timer")
        }
        val showOperation = PendingIntent.getActivity(context, 1002, showIntent, pendingFlags)

        try {
            val alarmClockInfo = AlarmManager.AlarmClockInfo(triggerAtMs, showOperation)
            alarmManager.setAlarmClock(alarmClockInfo, operation)
            val diffSec = (triggerAtMs - System.currentTimeMillis()) / 1000
            Log.d(TAG, "Scheduled AlarmClock for '$id' at $triggerAtMs (fires in ${diffSec}s, mode=$mode, phase=$phase)")
        } catch (e: SecurityException) {
            Log.w(TAG, "SecurityException on setAlarmClock (falling back to setExactAndAllowWhileIdle / setAndAllowWhileIdle)", e)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operation)
                } else {
                    alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, operation)
                }
            } catch (e2: Exception) {
                Log.e(TAG, "Fallback alarm scheduling also failed", e2)
                return false
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error scheduling alarm clock", e)
            return false
        }

        // Persist to SharedPreferences for device reboot recovery & AlarmReceiver verification
        savePendingAlarm(
            context,
            PendingAlarmData(
                id = id,
                triggerAtMs = triggerAtMs,
                label = label,
                mode = mode,
                phase = phase,
                subject = subject,
                durationSeconds = durationSeconds
            )
        )
        return true
    }

    fun triggerAlarmNow(
        context: Context,
        id: String = "immediate_alarm",
        label: String = "Session Complete",
        mode: String = "countdown",
        phase: String = "work",
        subject: String = "",
        durationSeconds: Long = 0
    ) {
        if (!isAlarmEnabled(context)) {
            Log.d(TAG, "Alarm disabled by user setting, skipping triggerAlarmNow")
            return
        }
        if (wasRecentlyDismissed(context, 4000L)) {
            Log.d(TAG, "Alarm was just dismissed explicitly, skipping duplicate triggerAlarmNow")
            return
        }
        clearPendingAlarm(context)
        Log.d(TAG, "triggerAlarmNow requested: starting AlarmService immediately (mode=$mode, phase=$phase)")
        val intent = Intent(context, AlarmService::class.java).apply {
            action = AlarmService.ACTION_START_ALARM
            putExtra("id", id)
            putExtra("label", label)
            putExtra("mode", mode)
            putExtra("phase", phase)
            putExtra("subject", subject)
            putExtra("durationSeconds", durationSeconds)
            putExtra("triggerAtMs", System.currentTimeMillis())
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to startForegroundService for AlarmService, posting emergency alarm notification & ringtone", e)
            try {
                // Fallback when Android 14+ blocks background FGS start: post high-priority alarm notification directly
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
                val alarmSound = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM)
                    ?: android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION)
                val openIntent = Intent(context, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                    putExtra("openAlarm", true)
                    putExtra("alarmMode", mode)
                    putExtra("alarmPhase", phase)
                    putExtra("alarmSubject", subject)
                    putExtra("alarmDuration", durationSeconds)
                }
                val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
                val pi = PendingIntent.getActivity(context, 3009, openIntent, piFlags)
                val notif = androidx.core.app.NotificationCompat.Builder(context, "timer_alerts")
                    .setSmallIcon(R.drawable.ic_stat_timer)
                    .setContentTitle(label)
                    .setContentText(if (subject.isNotBlank()) "Focus block finished: $subject" else "Your focus session is complete.")
                    .setPriority(androidx.core.app.NotificationCompat.PRIORITY_MAX)
                    .setCategory(androidx.core.app.NotificationCompat.CATEGORY_ALARM)
                    .setSound(alarmSound)
                    .setVibrate(longArrayOf(0, 800, 500, 800))
                    .setFullScreenIntent(pi, true)
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build()
                nm?.notify(AlarmService.NOTIFICATION_ID_ALARM, notif)
                // Also play system alarm ringtone briefly so user hears it even if FGS start was denied
                android.media.RingtoneManager.getRingtone(context, alarmSound)?.play()
            } catch (e2: Exception) {
                Log.e(TAG, "Emergency alarm fallback also failed", e2)
            }
        }
    }

    fun cancelAlarm(context: Context, id: String? = null) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = AlarmReceiver.ACTION_TRIGGER_ALARM
        }
        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
        val operation = PendingIntent.getBroadcast(context, 1001, intent, pendingFlags)

        if (alarmManager != null && operation != null) {
            alarmManager.cancel(operation)
            operation.cancel()
            Log.i(TAG, "Canceled pending AlarmClock")
        }
        clearPendingAlarm(context)
    }

    fun savePendingAlarm(context: Context, data: PendingAlarmData) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().apply {
            putString(KEY_ALARM_ID, data.id)
            putLong(KEY_TRIGGER_AT, data.triggerAtMs)
            putString(KEY_LABEL, data.label)
            putString(KEY_MODE, data.mode)
            putString(KEY_PHASE, data.phase)
            putString(KEY_SUBJECT, data.subject)
            putLong(KEY_DURATION, data.durationSeconds)
            apply()
        }
    }

    fun getPendingAlarm(context: Context): PendingAlarmData? {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val id = prefs.getString(KEY_ALARM_ID, null) ?: return null
        val triggerAt = prefs.getLong(KEY_TRIGGER_AT, 0L)
        if (triggerAt <= 0L) return null

        return PendingAlarmData(
            id = id,
            triggerAtMs = triggerAt,
            label = prefs.getString(KEY_LABEL, "Session Complete") ?: "Session Complete",
            mode = prefs.getString(KEY_MODE, "countdown") ?: "countdown",
            phase = prefs.getString(KEY_PHASE, "work") ?: "work",
            subject = prefs.getString(KEY_SUBJECT, "") ?: "",
            durationSeconds = prefs.getLong(KEY_DURATION, 0L)
        )
    }

    fun clearPendingAlarm(context: Context) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().apply {
            remove(KEY_ALARM_ID)
            remove(KEY_TRIGGER_AT)
            remove(KEY_LABEL)
            remove(KEY_MODE)
            remove(KEY_PHASE)
            remove(KEY_SUBJECT)
            remove(KEY_DURATION)
            apply()
        }
    }

    fun markAlarmDismissed(context: Context) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putLong(KEY_DISMISSED_AT, System.currentTimeMillis()).apply()
    }

    fun clearAlarmDismissed(context: Context) {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_DISMISSED_AT).apply()
    }

    fun wasRecentlyDismissed(context: Context, windowMs: Long = 10_000L): Boolean {
        val prefs: SharedPreferences = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val dismissedAt = prefs.getLong(KEY_DISMISSED_AT, 0L)
        if (dismissedAt <= 0L) return false
        return (System.currentTimeMillis() - dismissedAt) in 0 until windowMs
    }
}
