package com.studyio.app;

import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "StudyAlarm";
    private static final ExecutorService cookieFlushExecutor = Executors.newSingleThreadExecutor();
    public static volatile boolean isAppInForeground = false;
    public static volatile long lastForegroundTime = 0L;

    private boolean isImmersiveFullscreen = false;
    private volatile boolean isWebLoaded = false;
    private String pendingAlarmScript = null;
    private long appLaunchTime = 0;

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network network = cm.getActiveNetwork();
                if (network == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(network);
                return caps != null && (
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                );
            } else {
                NetworkInfo netInfo = cm.getActiveNetworkInfo();
                return netInfo != null && netInfo.isConnected();
            }
        } catch (Exception e) {
            return false;
        }
    }

    private void notifyTimerForegroundState(final boolean foreground) {
        cookieFlushExecutor.execute(() -> {
            try {
                TimerIpcProvider.Companion.setUiForeground(getApplicationContext(), foreground);
            } catch (Exception ignored) {}
        });
    }

    private void flushCookiesAsync() {
        cookieFlushExecutor.execute(() -> {
            try {
                CookieManager.getInstance().flush();
            } catch (Exception ignored) {}
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        isAppInForeground = true;
        lastForegroundTime = System.currentTimeMillis();
        appLaunchTime = System.currentTimeMillis();
        notifyTimerForegroundState(true);
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setKeepOnScreenCondition(() -> {
            return !isWebLoaded && (System.currentTimeMillis() - appLaunchTime < 900);
        });

        // Configure ServiceWorker caching BEFORE super.onCreate initializes WebView loading
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                ServiceWorkerController swController = ServiceWorkerController.getInstance();
                if (swController != null) {
                    ServiceWorkerWebSettings swSettings = swController.getServiceWorkerWebSettings();
                    if (swSettings != null) {
                        swSettings.setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                        swSettings.setAllowContentAccess(true);
                        swSettings.setAllowFileAccess(true);
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "ServiceWorkerController pre-config skipped", e);
            }
        }

        registerPlugin(TimerNotificationPlugin.class);
        registerPlugin(StrictModePlugin.class);
        super.onCreate(savedInstanceState);

        // Lock default app orientation strictly to portrait on launch
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);

        // Ensure MainActivity never bypasses keyguard or displays over device lock screen
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(false);
            setTurnScreenOn(false);
        }
        getWindow().clearFlags(
            WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        );

        // Ensure social notification channels exist natively for FCM background delivery
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager notificationManager = getSystemService(NotificationManager.class);
            if (notificationManager != null) {
                NotificationChannel alarmChannel = new NotificationChannel(
                    "timer_alarm",
                    "Session Complete Alarm",
                    NotificationManager.IMPORTANCE_HIGH
                );
                alarmChannel.setDescription("Ringing alarm for study countdown and pomodoro completion");
                alarmChannel.setSound(null, null);
                alarmChannel.enableVibration(false);
                alarmChannel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                notificationManager.createNotificationChannel(alarmChannel);

                NotificationChannel nudgesChannel = new NotificationChannel(
                    "social_nudges",
                    "Study Room Nudges",
                    NotificationManager.IMPORTANCE_HIGH
                );
                nudgesChannel.setDescription("Alerts when other scholars nudge you in active study rooms");
                nudgesChannel.enableVibration(true);
                nudgesChannel.enableLights(true);
                nudgesChannel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                notificationManager.createNotificationChannel(nudgesChannel);

                NotificationChannel repliesChannel = new NotificationChannel(
                    "social_replies",
                    "Room Replies",
                    NotificationManager.IMPORTANCE_HIGH
                );
                repliesChannel.setDescription("Alerts when scholars reply directly to your messages in study rooms");
                repliesChannel.enableVibration(true);
                repliesChannel.enableLights(true);
                repliesChannel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                notificationManager.createNotificationChannel(repliesChannel);

                NotificationChannel mentionsChannel = new NotificationChannel(
                    "social_mentions",
                    "Room Mentions",
                    NotificationManager.IMPORTANCE_HIGH
                );
                mentionsChannel.setDescription("Alerts when scholars mention you in study rooms");
                mentionsChannel.enableVibration(true);
                mentionsChannel.enableLights(true);
                mentionsChannel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                notificationManager.createNotificationChannel(mentionsChannel);

                NotificationChannel chatChannel = new NotificationChannel(
                    "social_chat",
                    "Room Chat Messages",
                    NotificationManager.IMPORTANCE_HIGH
                );
                chatChannel.setDescription("Alerts for study room chat discussion");
                chatChannel.enableVibration(true);
                chatChannel.enableLights(true);
                chatChannel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                notificationManager.createNotificationChannel(chatChannel);
            }
        }

        // Enable drawing the web app directly under the status and navigation bars
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);

        // Make both bars completely transparent so they overlay the app
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        // Enable aggressive Android WebView caching & offline resilience
        if (getBridge() != null && getBridge().getWebView() != null) {
            try {
                CookieManager cookieManager = CookieManager.getInstance();
                cookieManager.setAcceptCookie(true);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    cookieManager.setAcceptThirdPartyCookies(getBridge().getWebView(), true);
                }
            } catch (Exception e) {
                Log.w(TAG, "CookieManager config skipped", e);
            }
            WebSettings webSettings = getBridge().getWebView().getSettings();
            boolean isOnline = isNetworkAvailable();
            webSettings.setCacheMode(isOnline ? WebSettings.LOAD_DEFAULT : WebSettings.LOAD_CACHE_ELSE_NETWORK);
            webSettings.setDomStorageEnabled(true);
            webSettings.setDatabaseEnabled(true);
            webSettings.setJavaScriptCanOpenWindowsAutomatically(true);
            webSettings.setSupportMultipleWindows(true);

            // ServiceWorkerController already configured before super.onCreate

            // Automatic reconnection monitor: when device connects back to WiFi/Cellular, restore live app
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                    if (cm != null) {
                        cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                            @Override
                            public void onAvailable(Network network) {
                                runOnUiThread(() -> {
                                    if (getBridge() != null && getBridge().getWebView() != null) {
                                        WebView wv = getBridge().getWebView();
                                        wv.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                                        wv.evaluateJavascript("window.dispatchEvent(new Event('studyio:network-restored'));", null);
                                    }
                                });
                            }

                            @Override
                            public void onLost(Network network) {
                                runOnUiThread(() -> {
                                    if (getBridge() != null && getBridge().getWebView() != null) {
                                        getBridge().getWebView().getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                                    }
                                });
                            }
                        });
                    }
                } catch (Exception e) {
                    Log.w(TAG, "DefaultNetworkCallback registration skipped", e);
                }
            }

            // Clean User-Agent by removing '; wv' so Razorpay checkout detects full mobile browser support for UPI Intent
            String currentUa = webSettings.getUserAgentString();
            if (currentUa != null) {
                String cleanUserAgent = currentUa
                    .replace("; wv", "")
                    .replace("Version/4.0 ", "");
                webSettings.setUserAgentString(cleanUserAgent);
            }

            // Set BridgeWebViewClient override to intercept and handle UPI intent links and offline navigation
            getBridge().getWebView().setWebViewClient(new BridgeWebViewClient(getBridge()) {
                private boolean hasRetriedFromCache = false;

                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                    if (request != null && request.isForMainFrame()) {
                        String url = request.getUrl() != null ? request.getUrl().toString() : "";
                        handleOfflineFallback(view, url);
                        return;
                    }
                    super.onReceivedError(view, request, error);
                }

                @Override
                public void onReceivedHttpError(WebView view, WebResourceRequest request, android.webkit.WebResourceResponse errorResponse) {
                    if (request != null && request.isForMainFrame() && errorResponse != null && errorResponse.getStatusCode() >= 500) {
                        String url = request.getUrl() != null ? request.getUrl().toString() : "";
                        handleOfflineFallback(view, url);
                        return;
                    }
                    super.onReceivedHttpError(view, request, errorResponse);
                }

                @Override
                public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                    handleOfflineFallback(view, failingUrl);
                }

                private String readBundledOfflineHtml() {
                    try (java.io.InputStream is = getAssets().open("offline_app.html");
                         java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            out.write(buf, 0, n);
                        }
                        return out.toString("UTF-8");
                    } catch (Exception e) {
                        Log.e(TAG, "Failed to read bundled offline_app.html", e);
                        return "<!doctype html><html><body style='background:#08090C;color:#fff;font-family:sans-serif;padding:24px'><h2>study.io Offline</h2><button onclick=\"location.replace('https://studyio-web.vercel.app')\">Reconnect</button></body></html>";
                    }
                }

                private void handleOfflineFallback(WebView view, String url) {
                    Log.w(TAG, "WebView main frame failed to load: " + url + " | isNetworkAvailable: " + isNetworkAvailable());
                    if (!hasRetriedFromCache) {
                        hasRetriedFromCache = true;
                        view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                        view.loadUrl(url != null && !url.isEmpty() ? url : "https://studyio-web.vercel.app/dashboard");
                        return;
                    }

                    // Already retried from cache; try root/dashboard shell from cache once, otherwise load bundled offline focus app
                    view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ONLY);
                    if (url != null && !url.equals("https://studyio-web.vercel.app") && !url.equals("https://studyio-web.vercel.app/") && !url.endsWith("/dashboard")) {
                        view.loadUrl("https://studyio-web.vercel.app/dashboard");
                        return;
                    }
                    String offlineHtml = readBundledOfflineHtml();
                    view.loadDataWithBaseURL("https://studyio-web.vercel.app", offlineHtml, "text/html", "UTF-8", null);
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    if (url != null && !url.startsWith("data:text/html") && isNetworkAvailable()) {
                        hasRetriedFromCache = false;
                    }
                    flushCookiesAsync();
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        if (handleUpiScheme(request.getUrl())) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (url != null) {
                        if (handleUpiScheme(Uri.parse(url))) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, url);
                }

                private boolean handleUpiScheme(Uri uri) {
                    String url = uri.toString();
                    if (url.startsWith("upi://") || url.startsWith("tez://") || url.startsWith("phonepe://") || url.startsWith("paytmmp://") || url.startsWith("intent://")) {
                        try {
                            Intent intent;
                            if (url.startsWith("intent://")) {
                                intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                            } else {
                                intent = new Intent(Intent.ACTION_VIEW, uri);
                            }
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(intent);
                            return true;
                        } catch (Exception e) {
                            Log.e(TAG, "Failed to launch UPI intent: " + url, e);
                        }
                    }
                    return false;
                }
            });

            // Add JavaScript bridge to hide/show Android status bar & gesture navigation bar on demand
            getBridge().getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void enterFullscreen() {
                    runOnUiThread(() -> {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                        applyImmersiveMode(true);
                    });
                }

                @JavascriptInterface
                public void exitFullscreen() {
                    runOnUiThread(() -> {
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                        applyImmersiveMode(false);
                    });
                }

                @JavascriptInterface
                public void performSmallHaptic() {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        View webView = getBridge().getWebView();
                        webView.post(() -> {
                            webView.performHapticFeedback(
                                HapticFeedbackConstants.CLOCK_TICK,
                                HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING
                            );
                        });
                    }
                }

                @JavascriptInterface
                public void openExternalUrl(String url) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        startActivity(intent);
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                }

                @JavascriptInterface
                public String getNativeDeviceId() {
                    return getOrCreatePersistentDeviceId();
                }

                @JavascriptInterface
                public void flushCookies() {
                    flushCookiesAsync();
                }

                @JavascriptInterface
                public void onPageLoaded() {
                    isWebLoaded = true;
                    Log.d(TAG, "WebView reported onPageLoaded");
                    final String nativeDevId = getOrCreatePersistentDeviceId();
                    runOnUiThread(() -> {
                        if (getBridge() != null && getBridge().getWebView() != null) {
                            getBridge().getWebView().evaluateJavascript(
                                "window.__STUDYIO_NATIVE_DEVICE_ID__ = '" + nativeDevId + "';",
                                null
                            );
                        }
                    });
                    if (pendingAlarmScript != null) {
                        final String script = pendingAlarmScript;
                        pendingAlarmScript = null;
                        runOnUiThread(() -> {
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                Log.d(TAG, "Evaluating deferred pendingAlarmScript now that webview is loaded");
                                getBridge().getWebView().evaluateJavascript(script, null);
                            }
                        });
                    }
                }
            }, "AndroidFullscreenBridge");

            // Native download listener: when any file/APK download URL is triggered, pass to Android's system Intent so DownloadManager handles it
            getBridge().getWebView().setDownloadListener((downloadUrl, userAgent, contentDisposition, mimetype, contentLength) -> {
                try {
                    Intent downloadIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(downloadUrl));
                    startActivity(downloadIntent);
                } catch (Exception e) {
                    e.printStackTrace();
                }
            });
        }

        handleNotificationIntent(getIntent());
    }

    public String getOrCreatePersistentDeviceId() {
        try {
            android.content.SharedPreferences prefs = getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE);
            String deviceId = prefs.getString("studyio_device_id", null);
            if (deviceId == null || deviceId.trim().isEmpty()) {
                deviceId = java.util.UUID.randomUUID().toString();
                prefs.edit().putString("studyio_device_id", deviceId).commit();
            }
            return deviceId;
        } catch (Exception e) {
            Log.e(TAG, "Error accessing persistent deviceId: " + e.getMessage());
            return "android-native-" + (Build.SERIAL != null ? Build.SERIAL : "device");
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        isAppInForeground = true;
        lastForegroundTime = System.currentTimeMillis();
        notifyTimerForegroundState(true);
    }

    @Override
    public void onResume() {
        super.onResume();
        isAppInForeground = true;
        lastForegroundTime = System.currentTimeMillis();
        notifyTimerForegroundState(true);

        clearAlarmWindowFlags();

        cookieFlushExecutor.execute(() -> {
            try {
                final TimerIpcProvider.Companion.AlarmStateBundle alarmState =
                    TimerIpcProvider.Companion.getAlarmState(getApplicationContext());
                if (alarmState.isRinging()) {
                    Log.d(TAG, "onResume: AlarmService is actively ringing! Dispatching alarm event to WebView");
                    runOnUiThread(() -> dispatchOpenAlarm(
                        alarmState.getMode(),
                        alarmState.getPhase(),
                        alarmState.getSubject(),
                        alarmState.getDurationSeconds()
                    ));
                }
            } catch (Exception ignored) {}
        });
    }

    public void applyAlarmWindowFlags() {
        clearAlarmWindowFlags();
    }

    public void clearAlarmWindowFlags() {
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    setShowWhenLocked(false);
                    setTurnScreenOn(false);
                }
                getWindow().clearFlags(
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON |
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                );
                Log.d(TAG, "Ensured MainActivity lockscreen flags are cleared");
            } catch (Exception e) {
                Log.w(TAG, "Error clearing alarm window flags", e);
            }
        });
    }

    private void dispatchOpenAlarm(String mode, String phase, String subject, long duration) {
        String cleanMode = mode != null ? mode : "countdown";
        String cleanPhase = phase != null ? phase : "work";
        String cleanSubject = subject != null ? subject.replace("'", "\\'") : "";
        String script = "window.dispatchEvent(new CustomEvent('studyio:open-alarm', { detail: { " +
            "mode: '" + cleanMode + "', " +
            "phase: '" + cleanPhase + "', " +
            "subject: '" + cleanSubject + "', " +
            "duration: " + duration + " } }));";

        if (isWebLoaded && getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().post(() -> {
                Log.d(TAG, "Dispatching studyio:open-alarm event directly to WebView");
                getBridge().getWebView().evaluateJavascript(script, null);
            });
        } else {
            Log.d(TAG, "WebView not yet loaded: deferring studyio:open-alarm to pendingAlarmScript");
            pendingAlarmScript = script;
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        isAppInForeground = false;
        notifyTimerForegroundState(false);
        flushCookiesAsync();
    }

    @Override
    public void onStop() {
        super.onStop();
        isAppInForeground = false;
        notifyTimerForegroundState(false);
        flushCookiesAsync();
    }

    @Override
    public void onDestroy() {
        isAppInForeground = false;
        notifyTimerForegroundState(false);
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleNotificationIntent(intent);
    }

    private void handleNotificationIntent(Intent intent) {
        if (intent == null) return;

        if (intent.hasExtra("tab")) {
            String tab = intent.getStringExtra("tab");
            if (tab != null && getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().post(() -> {
                    getBridge().getWebView().evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('studyio:navigate-tab', { detail: { tab: '" + tab + "' } }));",
                        null
                    );
                });
            }
        }

        if (intent.hasExtra("timerAction")) {
            String action = intent.getStringExtra("timerAction");
            if (action != null) {
                TimerNotificationPlugin.Companion.emitTimerAction(action);
            }
        }

        if (intent.hasExtra("alarmAction")) {
            String action = intent.getStringExtra("alarmAction");
            if (action != null) {
                TimerNotificationPlugin.Companion.emitAlarmAction(action);
            }
        }

        if (intent.getBooleanExtra("openAlarm", false)) {
            String mode = intent.getStringExtra("alarmMode");
            String phase = intent.getStringExtra("alarmPhase");
            String subject = intent.getStringExtra("alarmSubject");
            long duration = intent.getLongExtra("alarmDuration", 0);
            Log.d(TAG, "handleNotificationIntent: openAlarm=true received (mode=" + mode + ", phase=" + phase + ")");
            applyAlarmWindowFlags();
            dispatchOpenAlarm(mode, phase, subject, duration);
        }
    }

    public void applyImmersiveMode(boolean enable) {
        isImmersiveFullscreen = enable;
        runOnUiThread(() -> {
            WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            if (insetsController != null) {
                if (enable) {
                    // Hide both the top status bar (clock/battery) and bottom gesture/navigation bar
                    insetsController.hide(WindowInsetsCompat.Type.systemBars());
                    insetsController.setSystemBarsBehavior(
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    );
                } else {
                    // Restore both bars
                    insetsController.show(WindowInsetsCompat.Type.systemBars());
                }
            }

            // Robust fallback for vendor skins
            if (enable) {
                getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                );
            } else {
                getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                );
            }
        });
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && isImmersiveFullscreen) {
            applyImmersiveMode(true);
        }
    }
}
