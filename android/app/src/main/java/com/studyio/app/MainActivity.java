package com.studyio.app;

import android.app.DownloadManager;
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
import android.os.Environment;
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
import android.webkit.WebViewClient;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "StudyAlarm";
    private static final ExecutorService cookieFlushExecutor = Executors.newSingleThreadExecutor();
    public static volatile boolean isAppInForeground = false;
    public static volatile long lastForegroundTime = 0L;

    private static final String CACHED_SHELL_FILENAME = "last_online_shell.html";
    private boolean isImmersiveFullscreen = false;
    private volatile boolean isWebLoaded = false;
    private volatile boolean serveNativeShellSnapshot = false;
    private volatile boolean isShowingOfflineFallback = false;
    private String pendingAlarmScript = null;
    private String pendingTabNavigation = null;
    private long appLaunchTime = 0;

    private static final String OFFLINE_FALLBACK_HTML =
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">" +
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">" +
        "<style>" +
        "*{box-sizing:border-box;margin:0;padding:0}" +
        "body{min-height:100vh;background:#0A0A0B;color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;" +
        "display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px;text-align:center}" +
        ".badge{width:56px;height:56px;border-radius:16px;background:rgba(230,193,90,0.12);border:1px solid rgba(230,193,90,0.3);" +
        "display:flex;align-items:center;justify-content:center;margin-bottom:20px}" +
        "h1{font-size:22px;font-weight:700;letter-spacing:-0.01em;margin-bottom:8px}" +
        "p{font-size:14px;color:rgba(255,255,255,0.6);max-width:280px;line-height:1.5;margin-bottom:28px}" +
        "button{height:48px;padding:0 28px;border-radius:14px;border:none;background:linear-gradient(135deg,#F5E6A8,#E6C15A,#B8892B);" +
        "color:#141005;font-size:14px;font-weight:700;cursor:pointer}" +
        "button:active{transform:scale(0.97)}" +
        "</style></head><body>" +
        "<div class=\"badge\"><svg width=\"26\" height=\"26\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#E6C15A\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\">" +
        "<line x1=\"1\" y1=\"1\" x2=\"23\" y2=\"23\"/><path d=\"M16.72 11.06A10.94 10.94 0 0 1 19 12.55\"/>" +
        "<path d=\"M5 12.55a10.94 10.94 0 0 1 5.17-2.39\"/><path d=\"M10.71 5.05A16 16 0 0 1 22.58 9\"/>" +
        "<path d=\"M1.42 9a15.91 15.91 0 0 1 4.7-2.88\"/><path d=\"M8.53 16.11a6 6 0 0 1 6.95 0\"/><line x1=\"12\" y1=\"20\" x2=\"12.01\" y2=\"20\"/></svg></div>" +
        "<h1>You're offline</h1>" +
        "<p>Connect to Wi-Fi or mobile data to open study.io and sync your sessions.</p>" +
        "<button onclick=\"window.location.href='https://studyio-web.vercel.app/dashboard'\">Try again</button>" +
        "</body></html>";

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
            getBridge().getWebView().setVerticalScrollBarEnabled(false);
            getBridge().getWebView().setHorizontalScrollBarEnabled(false);
            boolean isOnline = isNetworkAvailable();
            java.io.File startupShellFile = new java.io.File(getFilesDir(), CACHED_SHELL_FILENAME);
            if (!isOnline && startupShellFile.exists() && startupShellFile.length() > 200) {
                serveNativeShellSnapshot = true;
                webSettings.setCacheMode(WebSettings.LOAD_CACHE_ONLY);
            } else {
                webSettings.setCacheMode(isOnline ? WebSettings.LOAD_DEFAULT : WebSettings.LOAD_CACHE_ELSE_NETWORK);
            }
            webSettings.setDomStorageEnabled(true);
            webSettings.setDatabaseEnabled(true);
            webSettings.setJavaScriptCanOpenWindowsAutomatically(true);
            webSettings.setSupportMultipleWindows(true);

            // ServiceWorkerController already configured before super.onCreate

            // Automatic reconnection monitor: when device connects back to WiFi/Cellular, switch cache back & sync offline records
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                    if (cm != null) {
                        cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                            @Override
                            public void onAvailable(Network network) {
                                serveNativeShellSnapshot = false;
                                final boolean shouldReloadFromOffline = isShowingOfflineFallback;
                                isShowingOfflineFallback = false;
                                runOnUiThread(() -> {
                                    if (getBridge() != null && getBridge().getWebView() != null) {
                                        WebView wv = getBridge().getWebView();
                                        wv.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                                        if (shouldReloadFromOffline) {
                                            wv.loadUrl("https://studyio-web.vercel.app/dashboard");
                                        } else {
                                            wv.evaluateJavascript("window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('studyio:network-restored'));", null);
                                        }
                                    }
                                });
                            }

                            @Override
                            public void onLost(Network network) {
                                runOnUiThread(() -> {
                                    if (getBridge() != null && getBridge().getWebView() != null) {
                                        WebView wv = getBridge().getWebView();
                                        wv.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                                        wv.evaluateJavascript("window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('studyio:network-lost'));", null);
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

            // Set BridgeWebViewClient override to intercept and handle UPI intent links and last-cache offline navigation
            getBridge().getWebView().setWebViewClient(new BridgeWebViewClient(getBridge()) {
                private int offlineRetryStage = 0;

                private java.io.File getCachedShellFile() {
                    return new java.io.File(getFilesDir(), CACHED_SHELL_FILENAME);
                }

                private String getBundledMimeType(String path) {
                    String lower = path.toLowerCase(java.util.Locale.ROOT);
                    if (lower.endsWith(".webp")) return "image/webp";
                    if (lower.endsWith(".png")) return "image/png";
                    if (lower.endsWith(".svg")) return "image/svg+xml";
                    if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
                    if (lower.endsWith(".mp3")) return "audio/mpeg";
                    if (lower.endsWith(".ico")) return "image/x-icon";
                    if (lower.endsWith(".json")) return "application/json";
                    return "application/octet-stream";
                }

                private boolean isBundledOfflineAssetPath(String path) {
                    if (path == null || path.contains("..") || path.contains("/original/")) return false;
                    return path.startsWith("/images/ranks/")
                        || path.startsWith("/ranks/")
                        || path.startsWith("/images/avatars/")
                        || path.startsWith("/audio/")
                        || path.startsWith("/landing-shots/")
                        || "/logo.png".equals(path)
                        || "/icon-192.png".equals(path)
                        || "/icon-512.png".equals(path)
                        || "/apple-touch-icon.png".equals(path)
                        || "/favicon.ico".equals(path)
                        || "/favicon.svg".equals(path);
                }

                @Override
                public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        String host = request.getUrl().getHost();
                        if ("studyio-web.vercel.app".equalsIgnoreCase(host)) {
                            String method = request.getMethod();
                            String path = request.getUrl().getPath();
                            if ((method == null || "GET".equalsIgnoreCase(method)) && isBundledOfflineAssetPath(path)) {
                                try {
                                    String assetPath = "public" + path;
                                    java.io.InputStream assetStream = getAssets().open(assetPath);
                                    java.util.Map<String, String> headers = new java.util.HashMap<>();
                                    headers.put("Cache-Control", "public, max-age=31536000");
                                    headers.put("Access-Control-Allow-Origin", "https://studyio-web.vercel.app");
                                    return new android.webkit.WebResourceResponse(
                                        getBundledMimeType(path),
                                        null,
                                        200,
                                        "OK",
                                        headers,
                                        assetStream
                                    );
                                } catch (Exception ignored) {
                                    // Asset not bundled in this APK; fall through to WebView/SW/network
                                }
                            }

                            if (serveNativeShellSnapshot && request.isForMainFrame()) {
                                java.io.File shellFile = getCachedShellFile();
                                if (shellFile.exists() && shellFile.length() > 200) {
                                    try {
                                        java.util.Map<String, String> headers = new java.util.HashMap<>();
                                        headers.put("Cache-Control", "no-store");
                                        return new android.webkit.WebResourceResponse(
                                            "text/html",
                                            "UTF-8",
                                            200,
                                            "OK",
                                            headers,
                                            new java.io.FileInputStream(shellFile)
                                        );
                                    } catch (Exception e) {
                                        Log.w(TAG, "Failed serving cached shell snapshot", e);
                                    }
                                }
                            }
                        }
                    }
                    return super.shouldInterceptRequest(view, request);
                }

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
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M && failingUrl != null && !failingUrl.contains("/_next/")) {
                        handleOfflineFallback(view, failingUrl);
                    }
                }

                private void handleOfflineFallback(WebView view, String url) {
                    Log.w(TAG, "WebView main frame failed (stage=" + offlineRetryStage + "): " + url + " | online=" + isNetworkAvailable());
                    java.io.File shellFile = getCachedShellFile();

                    // If we are already serving the native cached shell offline, never replace it with an offline popup
                    if (serveNativeShellSnapshot && shellFile.exists() && shellFile.length() > 200) {
                        isShowingOfflineFallback = false;
                        isWebLoaded = true;
                        return;
                    }

                    if (offlineRetryStage == 0) {
                        offlineRetryStage = 1;
                        view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                        view.loadUrl(url != null && !url.isEmpty() ? url : "https://studyio-web.vercel.app/dashboard");
                        return;
                    }
                    if (offlineRetryStage == 1) {
                        offlineRetryStage = 2;
                        view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ONLY);
                        String altUrl = (url != null && url.endsWith("/dashboard"))
                            ? "https://studyio-web.vercel.app/"
                            : "https://studyio-web.vercel.app/dashboard";
                        view.loadUrl(altUrl);
                        return;
                    }
                    if (shellFile.exists() && shellFile.length() > 200) {
                        offlineRetryStage = 3;
                        serveNativeShellSnapshot = true;
                        isShowingOfflineFallback = false;
                        view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ONLY);
                        view.loadUrl(url != null && !url.isEmpty() ? url : "https://studyio-web.vercel.app/dashboard");
                        return;
                    }
                    // Final fallback only if zero cached shell exists on device
                    offlineRetryStage = 4;
                    serveNativeShellSnapshot = false;
                    isShowingOfflineFallback = true;
                    isWebLoaded = true;
                    view.loadDataWithBaseURL(
                        "https://studyio-web.vercel.app/",
                        OFFLINE_FALLBACK_HTML,
                        "text/html",
                        "UTF-8",
                        null
                    );
                }

                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    if (url != null && !url.startsWith("data:text/html") && !isShowingOfflineFallback && isNetworkAvailable()) {
                        offlineRetryStage = 0;
                        serveNativeShellSnapshot = false;
                    }
                    flushCookiesAsync();
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        if (handleUpiOrExternalScheme(request.getUrl())) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (url != null) {
                        if (handleUpiOrExternalScheme(Uri.parse(url))) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, url);
                }
            });

            // Intercept window.open / target="_blank" popups (used by Razorpay UPI intent flows)
            getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, android.os.Message resultMsg) {
                    try {
                        WebView.HitTestResult hit = view != null ? view.getHitTestResult() : null;
                        String hitExtra = hit != null ? hit.getExtra() : null;
                        if (hitExtra != null && handleUpiOrExternalScheme(Uri.parse(hitExtra))) {
                            return false;
                        }
                    } catch (Exception ignored) { }

                    if (resultMsg != null && resultMsg.obj instanceof WebView.WebViewTransport) {
                        WebView tempWebView = new WebView(MainActivity.this);
                        tempWebView.setWebViewClient(new WebViewClient() {
                            @Override
                            public boolean shouldOverrideUrlLoading(WebView popupView, WebResourceRequest req) {
                                if (req != null && req.getUrl() != null) {
                                    launchUriExternally(req.getUrl());
                                }
                                popupView.destroy();
                                return true;
                            }

                            @Override
                            public boolean shouldOverrideUrlLoading(WebView popupView, String url) {
                                if (url != null) {
                                    launchUriExternally(Uri.parse(url));
                                }
                                popupView.destroy();
                                return true;
                            }
                        });
                        WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                        transport.setWebView(tempWebView);
                        resultMsg.sendToTarget();
                        return true;
                    }
                    return super.onCreateWindow(view, isDialog, isUserGesture, resultMsg);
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
                        Uri uri = Uri.parse(url);
                        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                        intent.addCategory(Intent.CATEGORY_BROWSABLE);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

                        // Explicitly target a real browser so App Links never loop back into study.io
                        java.util.List<android.content.pm.ResolveInfo> handlers = getPackageManager().queryIntentActivities(
                            new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com")).addCategory(Intent.CATEGORY_BROWSABLE),
                            0
                        );
                        String myPkg = getPackageName();
                        for (android.content.pm.ResolveInfo info : handlers) {
                            if (info.activityInfo != null && !myPkg.equals(info.activityInfo.packageName)) {
                                intent.setPackage(info.activityInfo.packageName);
                                break;
                            }
                        }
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
                public void saveCachedShellHtml(final String html) {
                    if (html == null || html.length() < 200 || !html.contains("/_next/static/")) {
                        return;
                    }
                    cookieFlushExecutor.execute(() -> {
                        java.io.File target = new java.io.File(getFilesDir(), CACHED_SHELL_FILENAME);
                        java.io.File tmp = new java.io.File(getFilesDir(), CACHED_SHELL_FILENAME + ".tmp");
                        try (java.io.FileOutputStream fos = new java.io.FileOutputStream(tmp)) {
                            fos.write(html.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                            fos.getFD().sync();
                        } catch (Exception e) {
                            Log.w(TAG, "Failed writing cached shell HTML", e);
                            return;
                        }
                        if (!tmp.renameTo(target)) {
                            Log.w(TAG, "Failed atomically replacing cached shell HTML");
                        }
                    });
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
                    if (pendingTabNavigation != null) {
                        final String tab = pendingTabNavigation;
                        pendingTabNavigation = null;
                        final String navScript =
                            "window.__STUDYIO_INITIAL_TAB__ = '" + tab + "';" +
                            "window.dispatchEvent(new CustomEvent('studyio:navigate-tab', { detail: { tab: '" + tab + "' } }));";
                        runOnUiThread(() -> {
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                WebView wv = getBridge().getWebView();
                                wv.evaluateJavascript(navScript, null);
                                wv.postDelayed(() -> wv.evaluateJavascript(navScript, null), 400);
                            }
                        });
                    }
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

            // Native download listener: enqueue APK directly via DownloadManager (avoids App Links loop), else fallback to Intent
            getBridge().getWebView().setDownloadListener((downloadUrl, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (enqueueNativeApkDownload(downloadUrl)) {
                    return;
                }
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

    private boolean enqueueNativeApkDownload(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        try {
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return false;
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle("study.io Update");
            req.setDescription("Downloading latest study.io APK...");
            req.setMimeType("application/vnd.android.package-archive");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            String fileName = "studyio-update-" + System.currentTimeMillis() + ".apk";
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            dm.enqueue(req);
            runOnUiThread(() ->
                android.widget.Toast.makeText(
                    MainActivity.this,
                    "Downloading studyio.apk in notifications...",
                    android.widget.Toast.LENGTH_LONG
                ).show()
            );
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Native DownloadManager failed, falling back to Intent", e);
            return false;
        }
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
        try {
            StudyWidgetHelper.INSTANCE.updateAllWidgets(getApplicationContext());
        } catch (Exception ignored) {}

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
        try {
            StudyWidgetHelper.INSTANCE.updateAllWidgets(getApplicationContext());
        } catch (Exception ignored) {}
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
            if (tab != null) {
                String cleanTab = tab.replace("'", "");
                if (isWebLoaded && getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().post(() -> {
                        getBridge().getWebView().evaluateJavascript(
                            "window.dispatchEvent(new CustomEvent('studyio:navigate-tab', { detail: { tab: '" + cleanTab + "' } }));",
                            null
                        );
                    });
                } else {
                    pendingTabNavigation = cleanTab;
                }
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

    private boolean isUpiOrPaymentScheme(String scheme) {
        if (scheme == null) return false;
        String s = scheme.toLowerCase(java.util.Locale.ROOT);
        return "upi".equals(s)
            || "tez".equals(s)
            || "gpay".equals(s)
            || "phonepe".equals(s)
            || "paytmmp".equals(s)
            || "paytm".equals(s)
            || "bhim".equals(s)
            || "credpay".equals(s)
            || "amazonpay".equals(s)
            || "amzn".equals(s)
            || "mobikwik".equals(s)
            || "freecharge".equals(s)
            || "supermoney".equals(s)
            || "slice".equals(s)
            || "jupiter".equals(s)
            || "whatsapp".equals(s)
            || "intent".equals(s);
    }

    private boolean handleUpiOrExternalScheme(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (!isUpiOrPaymentScheme(scheme)) return false;

        String url = uri.toString();
        try {
            Intent intent;
            if ("intent".equalsIgnoreCase(scheme)) {
                intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
            } else {
                intent = new Intent(Intent.ACTION_VIEW, uri);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return true;
        } catch (Exception primaryErr) {
            Log.w(TAG, "Primary UPI intent failed for " + url + ": " + primaryErr.getMessage());
            try {
                if ("intent".equalsIgnoreCase(scheme)) {
                    Intent parsed = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                    String fallbackUrl = parsed.getStringExtra("browser_fallback_url");
                    if (fallbackUrl != null && !fallbackUrl.isEmpty()) {
                        Intent fbIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl));
                        fbIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(fbIntent);
                        return true;
                    }
                }
                String query = uri.getEncodedQuery();
                if (query != null && !query.isEmpty() && !"upi".equalsIgnoreCase(scheme)) {
                    Intent genericUpi = new Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay?" + query));
                    genericUpi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(genericUpi);
                    return true;
                }
            } catch (Exception fallbackErr) {
                Log.e(TAG, "Fallback UPI intent failed for " + url, fallbackErr);
            }
            return true;
        }
    }

    private void launchUriExternally(Uri uri) {
        if (uri == null) return;
        if (handleUpiOrExternalScheme(uri)) return;
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Log.e(TAG, "Failed to launch external URI: " + uri, e);
        }
    }
}
