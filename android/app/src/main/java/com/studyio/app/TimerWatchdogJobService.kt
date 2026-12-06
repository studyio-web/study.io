package com.studyio.app

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Build
import android.util.Log

/**
 * OS-scheduled JobScheduler watchdog running in the ":timer" process.
 * Survives SIGKILL task removal and device reboots, guaranteeing the ongoing timer notification
 * and Strict Mode enforcement recover even if OEMs kill the background process.
 */
class TimerWatchdogJobService : JobService() {

    companion object {
        private const val TAG = "TimerWatchdogJob"
        private const val PERIODIC_JOB_ID = 4910
        private const val QUICK_JOB_ID = 4911

        fun schedule(context: Context) {
            try {
                val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                val component = ComponentName(context, TimerWatchdogJobService::class.java)

                val hasPeriodic = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    scheduler.getPendingJob(PERIODIC_JOB_ID) != null
                } else {
                    scheduler.allPendingJobs.any { it.id == PERIODIC_JOB_ID }
                }
                if (!hasPeriodic) {
                    val periodicBuilder = JobInfo.Builder(PERIODIC_JOB_ID, component)
                        .setPeriodic(15 * 60 * 1000L)
                        .setPersisted(true)
                    scheduler.schedule(periodicBuilder.build())
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed to schedule periodic TimerWatchdogJobService", e)
            }
        }

        fun scheduleQuickRecovery(context: Context) {
            try {
                val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                val component = ComponentName(context, TimerWatchdogJobService::class.java)
                val quickBuilder = JobInfo.Builder(QUICK_JOB_ID, component)
                    .setMinimumLatency(5_000L)
                    .setOverrideDeadline(15_000L)
                    .setPersisted(true)
                scheduler.schedule(quickBuilder.build())
            } catch (e: Exception) {
                Log.w(TAG, "Failed to schedule quick recovery job", e)
            }
        }

        fun cancel(context: Context) {
            try {
                val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                scheduler.cancel(QUICK_JOB_ID)
                scheduler.cancel(PERIODIC_JOB_ID)
            } catch (e: Exception) {
                Log.w(TAG, "Failed to cancel TimerWatchdogJobService", e)
            }
        }
    }

    override fun onStartJob(params: JobParameters?): Boolean {
        val prefs = getSharedPreferences("studyio_timer_prefs", Context.MODE_PRIVATE)
        val wasRunning = prefs.getBoolean("is_running", false)
        val wasPaused = prefs.getBoolean("is_paused", false)
        val wasCompleted = prefs.getBoolean("is_completed", false)

        if ((wasRunning || wasPaused) && !wasCompleted) {
            Log.d(TAG, "JobScheduler watchdog tick (jobId=${params?.jobId}): ensuring notification & service active")
            TimerForegroundService.recoverNotification(applicationContext, allowFgsStart = false)
            schedule(applicationContext)
        } else {
            cancel(applicationContext)
        }
        return false
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        return false
    }
}
