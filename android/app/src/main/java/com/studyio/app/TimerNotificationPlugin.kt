package com.studyio.app

import android.Manifest
import android.app.ActivityManager
import android.app.NotificationManager
import android.app.usage.UsageStatsManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

@CapacitorPlugin(
    name = "TimerNotification",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        )
    ]
)
class TimerNotificationPlugin : Plugin() {

    companion object {
        private const val TAG = "TimerNotifPlugin"

        @Volatile
        private var activeInstance: TimerNotificationPlugin? = null
        private val pendingQueueLock = Any()
        private val pendingTimerActions = mutableListOf<String>()
        private val pendingAlarmActions = mutableListOf<String>()

        /**
         * Emits an onTimerAction event to JavaScript listeners in the web app.
         * Retains or queues the action across cold starts until a JS listener consumes it.
         */
        fun emitTimerAction(action: String): Boolean {
            val inst = activeInstance
            if (inst != null) {
                val data = JSObject().apply {
                    put("action", action)
                }
                inst.notifyListeners("onTimerAction", data, true)
                Log.d(TAG, "Dispatched onTimerAction: $action to web layer (retainUntilConsumed=true)")
                return true
            }
            synchronized(pendingQueueLock) {
                pendingTimerActions.add(action)
            }
            Log.w(TAG, "Queued onTimerAction ($action) until TimerNotificationPlugin loads")
            return false
        }

        /**
         * Emits an onAlarmAction event to JavaScript listeners in the web app (stop, snooze, save).
         */
        fun emitAlarmAction(action: String): Boolean {
            val inst = activeInstance
            if (inst != null) {
                val data = JSObject().apply {
                    put("action", action)
                }
                inst.notifyListeners("onAlarmAction", data, true)
                Log.d(TAG, "Dispatched onAlarmAction: $action to web layer (retainUntilConsumed=true)")
                return true
            }
            synchronized(pendingQueueLock) {
                pendingAlarmActions.add(action)
            }
            Log.w(TAG, "Queued onAlarmAction ($action) until TimerNotificationPlugin loads")
            return false
        }
    }

    private var internalEventReceiver: BroadcastReceiver? = null

    override fun load() {
        super.load()
        activeInstance = this
        try {
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(ctx: Context, intent: Intent) {
                    val eventType = intent.getStringExtra(TimerIpcProvider.EXTRA_EVENT_TYPE) ?: return
                    val act = intent.getStringExtra(TimerIpcProvider.EXTRA_ACTION_NAME) ?: return
                    when (eventType) {
                        "timer" -> emitTimerAction(act)
                        "alarm" -> emitAlarmAction(act)
                    }
                }
            }
            val filter = IntentFilter(TimerIpcProvider.ACTION_INTERNAL_PLUGIN_EVENT)
            ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            internalEventReceiver = receiver
            TimerIpcProvider.setUiPluginActive(context, true)
            try {
                val capPrefs = context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)
                val capVal = capPrefs.getString("studyio_timer_alarm_enabled", null)
                if (capVal != null) {
                    TimerIpcProvider.setAlarmEnabled(context, capVal.toBoolean())
                }
            } catch (_: Exception) {}
        } catch (e: Exception) {
            Log.w(TAG, "Failed registering internal IPC receiver", e)
        }
        val queuedTimer = synchronized(pendingQueueLock) {
            val copy = pendingTimerActions.toList()
            pendingTimerActions.clear()
            copy
        }
        val queuedAlarm = synchronized(pendingQueueLock) {
            val copy = pendingAlarmActions.toList()
            pendingAlarmActions.clear()
            copy
        }
        queuedTimer.forEach { emitTimerAction(it) }
        queuedAlarm.forEach { emitAlarmAction(it) }
        Log.d(TAG, "TimerNotificationPlugin loaded (flushed ${queuedTimer.size} timer actions, ${queuedAlarm.size} alarm actions)")
    }

    override fun handleOnDestroy() {
        try {
            internalEventReceiver?.let {
                context.unregisterReceiver(it)
            }
            internalEventReceiver = null
        } catch (_: Exception) {}
        try {
            TimerIpcProvider.setUiPluginActive(context, false)
        } catch (_: Exception) {}
        if (activeInstance == this) {
            activeInstance = null
        }
        super.handleOnDestroy()
    }

    @PluginMethod
    fun start(call: PluginCall) {
        try {
            val mode = call.getString("mode", "stopwatch")
            val phase = call.getString("phase", "work")
            val startTime = call.getDouble("startTime", System.currentTimeMillis().toDouble())?.toLong()
                ?: System.currentTimeMillis()
            val elapsedSeconds = call.getInt("elapsedSeconds", 0) ?: 0
            val targetSeconds = call.getInt("targetSeconds", 0) ?: 0
            val subject = call.getString("subject", "")
            val sessionId = call.getString("sessionId", "") ?: ""
            val caller = call.getString("caller", "js_start") ?: "js_start"
            Log.d("TimerNotif", "Plugin.start caller=$caller mode=$mode phase=$phase sessionId=$sessionId elapsed=$elapsedSeconds target=$targetSeconds")

            val context = context
            val intent = Intent(context, TimerForegroundService::class.java).apply {
                action = TimerForegroundService.ACTION_START
                putExtra(TimerForegroundService.EXTRA_MODE, mode)
                putExtra(TimerForegroundService.EXTRA_PHASE, phase)
                putExtra(TimerForegroundService.EXTRA_START_TIME, startTime)
                putExtra(TimerForegroundService.EXTRA_ELAPSED_SECONDS, elapsedSeconds)
                putExtra(TimerForegroundService.EXTRA_TARGET_SECONDS, targetSeconds)
                putExtra(TimerForegroundService.EXTRA_SUBJECT, subject)
                if (sessionId.isNotBlank()) putExtra(TimerForegroundService.EXTRA_SESSION_ID, sessionId)
                putExtra(TimerForegroundService.EXTRA_CALLER, caller)
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }

            call.resolve()
        } catch (e: Exception) {
            Log.e("TimerNotif", "Error starting TimerForegroundService", e)
            call.reject("Failed to start timer notification service: ${e.message}", e)
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        try {
            val caller = call.getString("caller", "js_pause") ?: "js_pause"
            Log.d("TimerNotif", "Plugin.pause caller=$caller")
            TimerIpcProvider.pauseTimer(context)
            call.resolve()
        } catch (e: Exception) {
            Log.e("TimerNotif", "Error pausing TimerForegroundService", e)
            call.reject("Failed to pause timer: ${e.message}", e)
        }
    }

    @PluginMethod
    fun resume(call: PluginCall) {
        try {
            val caller = call.getString("caller", "js_resume") ?: "js_resume"
            Log.d("TimerNotif", "Plugin.resume caller=$caller")
            TimerIpcProvider.resumeTimer(context)
            call.resolve()
        } catch (e: Exception) {
            Log.e("TimerNotif", "Error resuming TimerForegroundService", e)
            call.reject("Failed to resume timer: ${e.message}", e)
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        try {
            val sessionId = call.getString("sessionId")
            val caller = call.getString("caller", "js_stop") ?: "js_stop"
            Log.d("TimerNotif", "Plugin.stop caller=$caller sessionId=$sessionId")
            TimerIpcProvider.stopTimer(context, sessionId, caller)
            call.resolve()
        } catch (e: Exception) {
            Log.e("TimerNotif", "Error stopping TimerForegroundService", e)
            call.reject("Failed to stop timer: ${e.message}", e)
        }
    }

    @PluginMethod
    fun update(call: PluginCall) {
        try {
            val mode = call.getString("mode")
            val phase = call.getString("phase")
            val startTime = call.getDouble("startTime")?.toLong()
            val elapsedSeconds = call.getInt("elapsedSeconds")
            val targetSeconds = call.getInt("targetSeconds")
            val subject = call.getString("subject")
            val sessionId = call.getString("sessionId")
            val caller = call.getString("caller", "js_update") ?: "js_update"
            Log.d("TimerNotif", "Plugin.update caller=$caller mode=$mode phase=$phase sessionId=$sessionId")

            val context = context
            val intent = Intent(context, TimerForegroundService::class.java).apply {
                action = TimerForegroundService.ACTION_UPDATE
                mode?.let { putExtra(TimerForegroundService.EXTRA_MODE, it) }
                phase?.let { putExtra(TimerForegroundService.EXTRA_PHASE, it) }
                startTime?.let { putExtra(TimerForegroundService.EXTRA_START_TIME, it) }
                elapsedSeconds?.let { putExtra(TimerForegroundService.EXTRA_ELAPSED_SECONDS, it) }
                targetSeconds?.let { putExtra(TimerForegroundService.EXTRA_TARGET_SECONDS, it) }
                subject?.let { putExtra(TimerForegroundService.EXTRA_SUBJECT, it) }
                sessionId?.let { if (it.isNotBlank()) putExtra(TimerForegroundService.EXTRA_SESSION_ID, it) }
                putExtra(TimerForegroundService.EXTRA_CALLER, caller)
            }

            if (TimerIpcProvider.isServiceRunning(context)) {
                context.startService(intent)
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error updating TimerForegroundService", e)
            call.reject("Failed to update timer notification: ${e.message}", e)
        }
    }

    @PluginMethod
    fun isServiceRunning(call: PluginCall) {
        val ret = JSObject().apply {
            put("isRunning", TimerIpcProvider.isServiceRunning(context))
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun getServiceTimerState(call: PluginCall) {
        try {
            val state = TimerIpcProvider.getLiveState(context)
            val pending = TimerIpcProvider.getPendingStopState(context)
            val ret = JSObject().apply {
                put("isServiceActive", state.isActive)
                put("isRunning", state.isRunning)
                put("isPaused", state.isPaused)
                put("isCompleted", state.isCompleted)
                put("mode", state.mode)
                put("phase", state.phase)
                put("startTime", state.startTime.toDouble())
                put("elapsedSeconds", state.elapsedSeconds)
                put("baseElapsedSeconds", state.baseElapsedSeconds)
                put("targetSeconds", state.targetSeconds)
                put("subject", state.subject)
                put("sessionId", state.sessionId)
                if (pending.hasPendingStop) {
                    put("pendingStop", JSObject().apply {
                        put("hasPendingStop", true)
                        put("sessionId", pending.sessionId)
                        put("mode", pending.mode)
                        put("phase", pending.phase)
                        put("startTime", pending.startTime.toDouble())
                        put("stoppedAtMs", pending.stoppedAtMs.toDouble())
                        put("elapsedSeconds", pending.elapsedSeconds)
                        put("targetSeconds", pending.targetSeconds)
                        put("subject", pending.subject)
                        put("isCompleted", pending.isCompleted)
                    })
                }
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error getting service timer state", e)
            call.reject("Failed to get service timer state: ${e.message}", e)
        }
    }

    @PluginMethod
    fun clearPendingStopState(call: PluginCall) {
        try {
            TimerIpcProvider.clearPendingStopState(context)
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error clearing pending stop state", e)
            call.reject("Failed to clear pending stop state: ${e.message}", e)
        }
    }

    @PluginMethod
    fun isBatteryOptimized(call: PluginCall) {
        try {
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val isIgnoring = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm != null) {
                pm.isIgnoringBatteryOptimizations(context.packageName)
            } else {
                true
            }
            val ret = JSObject().apply {
                put("isIgnoringBatteryOptimizations", isIgnoring)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error checking battery optimization", e)
            call.reject("Failed to check battery optimization", e)
        }
    }

    @PluginMethod
    fun requestIgnoreBatteryOptimization(call: PluginCall) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val intent = Intent().apply {
                    action = Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
                    data = Uri.parse("package:${context.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(intent)
            }
            call.resolve()
        } catch (e: Exception) {
            Log.w(TAG, "Direct ignore battery prompt failed, falling back to battery settings list", e)
            try {
                val fallbackIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(fallbackIntent)
                call.resolve()
            } catch (err: Exception) {
                call.reject("Cannot open battery optimization settings: ${err.message}", err)
            }
        }
    }

    @PluginMethod
    fun scheduleAlarm(call: PluginCall) {
        try {
            val id = call.getString("id", "timer_alarm_${System.currentTimeMillis()}") ?: "timer_alarm"
            val rawTrigger = call.getDouble("triggerAtMs")?.toLong() ?: call.getData().optLong("triggerAtMs", 0L)
            if (rawTrigger <= 0L) {
                call.reject("triggerAtMs is required and must be > 0")
                return
            }
            val triggerAtMs = rawTrigger
            val label = call.getString("label", "Session Complete") ?: "Session Complete"
            val mode = call.getString("mode", "countdown") ?: "countdown"
            val phase = call.getString("phase", "work") ?: "work"
            val subject = call.getString("subject", "") ?: ""
            val durationSeconds = call.getInt("durationSeconds", 0)?.toLong() ?: 0L

            Log.d(TAG, "scheduleAlarm called from plugin: id=$id, triggerAtMs=$triggerAtMs, mode=$mode, phase=$phase")
            val scheduled = TimerIpcProvider.scheduleAlarm(
                context = context,
                id = id,
                triggerAtMs = triggerAtMs,
                label = label,
                mode = mode,
                phase = phase,
                subject = subject,
                durationSeconds = durationSeconds
            )

            val ret = JSObject().apply {
                put("success", scheduled)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error in scheduleAlarm", e)
            call.reject("Failed to schedule alarm: ${e.message}", e)
        }
    }

    @PluginMethod
    fun cancelAlarm(call: PluginCall) {
        try {
            val id = call.getString("id")
            Log.d(TAG, "cancelAlarm called from plugin: id=$id")
            TimerIpcProvider.cancelAlarm(context, id)
            (activity as? MainActivity)?.clearAlarmWindowFlags()
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error in cancelAlarm", e)
            call.reject("Failed to cancel alarm: ${e.message}", e)
        }
    }

    @PluginMethod
    fun stopAlarm(call: PluginCall) {
        try {
            Log.d(TAG, "stopAlarm called from plugin: canceling pending alarms, stopping AlarmService and clearing ringing state")
            TimerIpcProvider.stopAlarm(context)
            (activity as? MainActivity)?.clearAlarmWindowFlags()
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error in stopAlarm", e)
            call.reject("Failed to stop alarm: ${e.message}", e)
        }
    }

    @PluginMethod
    fun setAlarmEnabled(call: PluginCall) {
        try {
            val enabled = call.getBoolean("enabled", true) ?: true
            Log.d(TAG, "setAlarmEnabled called from plugin: enabled=$enabled")
            TimerIpcProvider.setAlarmEnabled(context, enabled)
            val ret = JSObject().apply {
                put("success", true)
                put("enabled", enabled)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error in setAlarmEnabled", e)
            call.reject("Failed to set alarm enabled: ${e.message}", e)
        }
    }

    @PluginMethod
    fun isAlarmEnabled(call: PluginCall) {
        try {
            val enabled = TimerIpcProvider.isAlarmEnabled(context)
            val ret = JSObject().apply {
                put("enabled", enabled)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            call.resolve(JSObject().put("enabled", true))
        }
    }

    @PluginMethod
    fun getAlarmState(call: PluginCall) {
        try {
            val alarmState = TimerIpcProvider.getAlarmState(context)
            val isRinging = alarmState.isRinging
            val now = System.currentTimeMillis()
            val startedAt = alarmState.alarmStartedAtMs
            val elapsedAlarmSeconds = if (isRinging && startedAt > 0) Math.max(0, ((now - startedAt) / 1000).toInt()) else 0
            val remainingSilenceSeconds = Math.max(0, 300 - elapsedAlarmSeconds)

            val ret = JSObject().apply {
                put("isRinging", isRinging)
                put("remainingSilenceSeconds", remainingSilenceSeconds)
                put("mode", alarmState.mode)
                put("phase", alarmState.phase)
                put("subject", alarmState.subject)
                put("durationSeconds", alarmState.durationSeconds)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error in getAlarmState", e)
            call.reject("Failed to get alarm state: ${e.message}", e)
        }
    }

    @PluginMethod
    fun getDeviceManufacturer(call: PluginCall) {
        val ret = JSObject().apply {
            put("manufacturer", Build.MANUFACTURER ?: "")
            put("model", Build.MODEL ?: "")
            put("sdkInt", Build.VERSION.SDK_INT)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun openNotificationSettings(call: PluginCall) {
        try {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            val runningChDisabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
                val ch = nm.getNotificationChannel(TimerForegroundService.CHANNEL_ID_RUNNING)
                ch != null && ch.importance == NotificationManager.IMPORTANCE_NONE
            } else {
                false
            }
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && runningChDisabled) {
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    putExtra(Settings.EXTRA_CHANNEL_ID, TimerForegroundService.CHANNEL_ID_RUNNING)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${context.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            }
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error opening notification settings", e)
            call.reject("Failed to open notification settings: ${e.message}", e)
        }
    }

    @PluginMethod
    fun openRunningChannelSettings(call: PluginCall) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    putExtra(Settings.EXTRA_CHANNEL_ID, TimerForegroundService.CHANNEL_ID_RUNNING)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            } else {
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${context.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
            }
            context.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            openNotificationSettings(call)
        }
    }

    @PluginMethod
    fun requestNotificationsPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val state = getPermissionState("notifications")
            if (state == PermissionState.GRANTED) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                val channelBlocked = nm?.getNotificationChannel(TimerForegroundService.CHANNEL_ID_RUNNING)?.importance == NotificationManager.IMPORTANCE_NONE
                if (channelBlocked) {
                    openRunningChannelSettings(call)
                    return
                }
                call.resolve(JSObject().put("granted", true))
                return
            }
            if (state == PermissionState.DENIED) {
                // Permanently denied or OEM-disabled -> send directly to Notification Settings
                openNotificationSettings(call)
                return
            }
            requestPermissionForAlias("notifications", call, "notificationsPermCallback")
        } else {
            val enabled = androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()
            if (!enabled) {
                openNotificationSettings(call)
                return
            }
            call.resolve(JSObject().put("granted", true))
        }
    }

    @PermissionCallback
    private fun notificationsPermCallback(call: PluginCall) {
        val granted = getPermissionState("notifications") == PermissionState.GRANTED
        if (!granted && call.getBoolean("fallbackToSettings", true) == true) {
            openNotificationSettings(call)
            return
        }
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun openAppBatterySettings(call: PluginCall) {
        try {
            val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${context.packageName}")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(details)
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error opening app battery details", e)
            call.reject("Failed to open App Info settings: ${e.message}", e)
        }
    }

    @PluginMethod
    fun snooze(call: PluginCall) {
        try {
            val minutes = call.getInt("minutes", 5) ?: 5
            TimerIpcProvider.stopAlarm(context)
            val triggerAtMs = System.currentTimeMillis() + (minutes * 60 * 1000L)
            TimerIpcProvider.scheduleAlarm(
                context = context,
                id = "snooze_${System.currentTimeMillis()}",
                triggerAtMs = triggerAtMs,
                label = "Snoozed Focus Session",
                mode = "countdown",
                phase = "work",
                subject = "",
                durationSeconds = 0L
            )
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error in snooze", e)
            call.reject("Failed to snooze alarm: ${e.message}", e)
        }
    }

    @PluginMethod
    fun checkAlarmPermissions(call: PluginCall) {
        try {
            val exactAlarm = AlarmScheduler.canScheduleExact(context)

            val fullScreen = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                nm?.canUseFullScreenIntent() ?: true
            } else {
                true
            }

            val nmCompat = androidx.core.app.NotificationManagerCompat.from(context)
            val notifications = nmCompat.areNotificationsEnabled()

            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            val runningChannelEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
                val ch = nm.getNotificationChannel(TimerForegroundService.CHANNEL_ID_RUNNING)
                ch == null || ch.importance != NotificationManager.IMPORTANCE_NONE
            } else {
                true
            }

            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val batteryOptimized = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && pm != null) {
                !pm.isIgnoringBatteryOptimizations(context.packageName)
            } else {
                false
            }

            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val backgroundRestricted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && am != null) {
                am.isBackgroundRestricted
            } else {
                false
            }

            val standbyBucket = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                try {
                    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
                    usm?.appStandbyBucket ?: -1
                } catch (_: Exception) {
                    -1
                }
            } else {
                -1
            }

            val ret = JSObject().apply {
                put("exactAlarm", exactAlarm)
                put("fullScreen", fullScreen)
                put("notifications", notifications)
                put("runningChannelEnabled", runningChannelEnabled)
                put("batteryOptimized", batteryOptimized)
                put("backgroundRestricted", backgroundRestricted)
                put("standbyBucket", standbyBucket)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error in checkAlarmPermissions", e)
            call.reject("Failed to check alarm permissions: ${e.message}", e)
        }
    }

    @PluginMethod
    fun requestExactAlarmPermission(call: PluginCall) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                    data = Uri.parse("package:${context.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(intent)
            }
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error requesting exact alarm permission", e)
            call.reject("Failed to open exact alarm settings: ${e.message}", e)
        }
    }

    @PluginMethod
    fun requestFullScreenPermission(call: PluginCall) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
                    data = Uri.parse("package:${context.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                context.startActivity(intent)
            }
            call.resolve()
        } catch (e: Exception) {
            Log.e(TAG, "Error requesting full screen permission", e)
            call.reject("Failed to open full screen intent settings: ${e.message}", e)
        }
    }

    @PluginMethod
    fun openAutostartSettings(call: PluginCall) {
        val candidates = listOf(
            android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
            android.content.ComponentName("com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity"),
            android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
            android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            android.content.ComponentName("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerControlActivity"),
            android.content.ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
            android.content.ComponentName("com.iqoo.powersaving", "com.iqoo.powersaving.PowerSavingManagerActivity"),
            android.content.ComponentName("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"),
            android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.PurviewTabActivity"),
            android.content.ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
            android.content.ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
            android.content.ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
            android.content.ComponentName("com.samsung.android.sm", "com.samsung.android.sm.battery.ui.BatteryActivity"),
            android.content.ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity")
        )
        for (comp in candidates) {
            try {
                val intent = Intent().apply {
                    component = comp
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                if (context.packageManager.resolveActivity(intent, 0) != null) {
                    context.startActivity(intent)
                    call.resolve()
                    return
                }
            } catch (_: Exception) {}
        }
        try {
            val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${context.packageName}")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            context.startActivity(details)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Cannot open OEM background settings: ${e.message}", e)
        }
    }

    @PluginMethod
    fun testAlarm(call: PluginCall) {
        try {
            val delaySeconds = call.getInt("seconds", 10) ?: 10
            val triggerAtMs = System.currentTimeMillis() + (delaySeconds * 1000L)
            Log.d(TAG, "testAlarm requested: scheduling AlarmClock in ${delaySeconds}s (triggerAtMs=$triggerAtMs)")
            val scheduled = TimerIpcProvider.scheduleAlarm(
                context = context,
                id = "test_alarm_${System.currentTimeMillis()}",
                triggerAtMs = triggerAtMs,
                label = "Test Alarm (${delaySeconds}s)",
                mode = "countdown",
                phase = "work",
                subject = "Alarm Verification",
                durationSeconds = 60L
            )
            val ret = JSObject().apply {
                put("success", scheduled)
                put("delaySeconds", delaySeconds)
            }
            call.resolve(ret)
        } catch (e: Exception) {
            Log.e(TAG, "Error scheduling test alarm", e)
            call.reject("Failed to schedule test alarm: ${e.message}", e)
        }
    }
}
