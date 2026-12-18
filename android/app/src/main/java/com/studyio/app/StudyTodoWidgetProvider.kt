package com.studyio.app

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context

class StudyTodoWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        val state = StudyWidgetHelper.loadState(context)
        for (appWidgetId in appWidgetIds) {
            StudyWidgetHelper.updateTodoWidget(context, appWidgetManager, appWidgetId, state)
        }
    }
}
