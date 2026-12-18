package com.studyio.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray

object StudyWidgetHelper {
    private const val PREFS_NAME = "studyio_widget_prefs"
    private const val KEY_TODAY_SECONDS = "today_seconds"
    private const val KEY_STREAK_DAYS = "streak_days"
    private const val KEY_IS_STUDYING = "is_studying"
    private const val KEY_IS_PAUSED = "is_paused"
    private const val KEY_TODO_ITEMS = "todo_items_json"
    private const val KEY_TODO_COMPLETED = "todo_completed"
    private const val KEY_TODO_TOTAL = "todo_total"

    data class TodoPreview(
        val title: String,
        val priority: String
    )

    data class WidgetState(
        val todaySeconds: Int,
        val streakDays: Int,
        val isStudying: Boolean,
        val isPaused: Boolean,
        val todos: List<TodoPreview>,
        val todoCompleted: Int,
        val todoTotal: Int
    )

    fun saveState(
        context: Context,
        todaySeconds: Int,
        streakDays: Int,
        isStudying: Boolean,
        isPaused: Boolean,
        todosJson: String? = null,
        todoCompleted: Int = 0,
        todoTotal: Int = 0
    ) {
        val editor = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putInt(KEY_TODAY_SECONDS, todaySeconds.coerceAtLeast(0))
            .putInt(KEY_STREAK_DAYS, streakDays.coerceAtLeast(0))
            .putBoolean(KEY_IS_STUDYING, isStudying)
            .putBoolean(KEY_IS_PAUSED, isPaused)
            .putInt(KEY_TODO_COMPLETED, todoCompleted.coerceAtLeast(0))
            .putInt(KEY_TODO_TOTAL, todoTotal.coerceAtLeast(0))

        if (todosJson != null) {
            editor.putString(KEY_TODO_ITEMS, todosJson)
        }
        editor.commit()

        val mainHandler = Handler(Looper.getMainLooper())
        mainHandler.post {
            updateAllWidgets(context)
        }
    }

    fun loadState(context: Context): WidgetState {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val rawTodos = prefs.getString(KEY_TODO_ITEMS, "[]") ?: "[]"
        val parsedTodos = mutableListOf<TodoPreview>()
        try {
            val arr = JSONArray(rawTodos)
            for (i in 0 until minOf(arr.length(), 4)) {
                val obj = arr.optJSONObject(i) ?: continue
                val title = obj.optString("title", "").trim()
                if (title.isNotEmpty()) {
                    parsedTodos.add(
                        TodoPreview(
                            title = title,
                            priority = obj.optString("priority", "medium")
                        )
                    )
                }
            }
        } catch (_: Exception) {}

        return WidgetState(
            todaySeconds = prefs.getInt(KEY_TODAY_SECONDS, 0),
            streakDays = prefs.getInt(KEY_STREAK_DAYS, 0),
            isStudying = prefs.getBoolean(KEY_IS_STUDYING, false),
            isPaused = prefs.getBoolean(KEY_IS_PAUSED, false),
            todos = parsedTodos,
            todoCompleted = prefs.getInt(KEY_TODO_COMPLETED, 0),
            todoTotal = prefs.getInt(KEY_TODO_TOTAL, 0)
        )
    }

    fun formatDuration(totalSeconds: Int): String {
        val safe = totalSeconds.coerceAtLeast(0)
        val hours = safe / 3600
        val mins = (safe % 3600) / 60
        return when {
            hours > 0 && mins > 0 -> "${hours}h ${mins}m"
            hours > 0 -> "${hours}h"
            else -> "${mins}m"
        }
    }

    private fun createLaunchPendingIntent(
        context: Context,
        requestCode: Int,
        tab: String? = null
    ): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            if (tab != null) {
                putExtra("tab", tab)
            }
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getActivity(context, requestCode, intent, flags)
    }

    fun updateAllWidgets(context: Context) {
        val manager = AppWidgetManager.getInstance(context) ?: return
        val state = loadState(context)

        val compactIds = manager.getAppWidgetIds(
            ComponentName(context, StudyCompactWidgetProvider::class.java)
        )
        if (compactIds.isNotEmpty()) {
            for (id in compactIds) {
                updateCompactWidget(context, manager, id, state)
            }
        }

        val todoIds = manager.getAppWidgetIds(
            ComponentName(context, StudyTodoWidgetProvider::class.java)
        )
        if (todoIds.isNotEmpty()) {
            for (id in todoIds) {
                updateTodoWidget(context, manager, id, state)
            }
        }
    }

    fun updateCompactWidget(
        context: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        state: WidgetState = loadState(context)
    ) {
        val views = RemoteViews(context.packageName, R.layout.widget_study_compact)
        val label = when {
            state.isStudying && !state.isPaused -> "FOCUSING"
            state.isStudying && state.isPaused -> "PAUSED"
            else -> "TODAY"
        }
        views.setTextViewText(R.id.widget_compact_label, label)
        views.setTextViewText(R.id.widget_compact_time, formatDuration(state.todaySeconds))
        views.setTextViewText(R.id.widget_compact_streak, "🔥 ${state.streakDays}d")

        val pending = createLaunchPendingIntent(context, 1002)
        views.setOnClickPendingIntent(R.id.widget_compact_root, pending)

        manager.updateAppWidget(appWidgetId, views)
    }

    fun updateTodoWidget(
        context: Context,
        manager: AppWidgetManager,
        appWidgetId: Int,
        state: WidgetState = loadState(context)
    ) {
        val views = RemoteViews(context.packageName, R.layout.widget_study_todo)
        views.setTextViewText(R.id.widget_todo_count, "${state.todoCompleted} / ${state.todoTotal}")

        val rowIds = intArrayOf(
            R.id.widget_todo_row_1,
            R.id.widget_todo_row_2,
            R.id.widget_todo_row_3,
            R.id.widget_todo_row_4
        )
        val textIds = intArrayOf(
            R.id.widget_todo_text_1,
            R.id.widget_todo_text_2,
            R.id.widget_todo_text_3,
            R.id.widget_todo_text_4
        )
        val dotIds = intArrayOf(
            R.id.widget_todo_dot_1,
            R.id.widget_todo_dot_2,
            R.id.widget_todo_dot_3,
            R.id.widget_todo_dot_4
        )

        if (state.todos.isEmpty()) {
            views.setViewVisibility(R.id.widget_todo_list, View.GONE)
            views.setViewVisibility(R.id.widget_todo_empty, View.VISIBLE)
            val emptyMsg = if (state.todoTotal > 0 && state.todoCompleted >= state.todoTotal) {
                "All ${state.todoTotal} tasks completed ✓"
            } else {
                "No active tasks — tap to add"
            }
            views.setTextViewText(R.id.widget_todo_empty, emptyMsg)
        } else {
            views.setViewVisibility(R.id.widget_todo_list, View.VISIBLE)
            views.setViewVisibility(R.id.widget_todo_empty, View.GONE)
            for (i in 0 until 4) {
                if (i < state.todos.size) {
                    val item = state.todos[i]
                    views.setViewVisibility(rowIds[i], View.VISIBLE)
                    views.setTextViewText(textIds[i], item.title)
                    val dotColor = when (item.priority.lowercase()) {
                        "high" -> Color.parseColor("#FB7185")
                        "medium" -> Color.parseColor("#F59E0B")
                        else -> Color.parseColor("#94A3B8")
                    }
                    views.setTextColor(dotIds[i], dotColor)
                } else {
                    views.setViewVisibility(rowIds[i], View.GONE)
                }
            }
        }

        val pending = createLaunchPendingIntent(context, 1003, "tasks")
        views.setOnClickPendingIntent(R.id.widget_todo_root, pending)

        manager.updateAppWidget(appWidgetId, views)
    }
}
