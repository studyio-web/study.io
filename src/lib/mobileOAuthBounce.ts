/**
 * Helper to generate an automatic bounce HTML page that returns
 * an external mobile browser back into the native Capacitor Android app
 * via Android Intent / custom scheme, revealing the manual button only after 2s as a fallback.
 */
export function getMobileOAuthBounceHtml(deepLinkUrl: string): string {
  const intentUrl = deepLinkUrl.startsWith('com.studyio.app://')
    ? `intent://${deepLinkUrl.slice('com.studyio.app://'.length)}#Intent;scheme=com.studyio.app;package=com.studyio.app;end`
    : deepLinkUrl;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Returning to study.io...</title>
  <meta http-equiv="refresh" content="0;url=${deepLinkUrl}">
  <style>
    body {
      background: #050507;
      color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 24px;
      box-sizing: border-box;
      text-align: center;
      user-select: none;
    }
    .spinner {
      width: 40px;
      height: 40px;
      border: 3px solid rgba(255, 255, 255, 0.1);
      border-top-color: #ffffff;
      border-radius: 50%;
      animation: spin 0.75s linear infinite;
      margin-bottom: 24px;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
    h1 {
      font-size: 20px;
      font-weight: 700;
      margin: 0 0 8px 0;
      color: #ffffff;
    }
    p {
      color: rgba(255, 255, 255, 0.7);
      font-size: 14px;
      margin: 0 0 24px 0;
      max-width: 320px;
      line-height: 1.5;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 48px;
      padding: 12px 28px;
      background: #ffffff;
      color: #000000;
      font-weight: 600;
      font-size: 14px;
      border-radius: 9999px;
      text-decoration: none;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.25s ease, transform 0.15s ease;
    }
    .btn.visible {
      opacity: 1;
      pointer-events: auto;
    }
    .btn:active {
      transform: scale(0.98);
    }
  </style>
</head>
<body>
  <div class="spinner"></div>
  <h1>Returning to study.io</h1>
  <p>Opening study.io automatically...</p>
  <a class="btn" href="${intentUrl}" id="launchBtn">Open study.io</a>

  <script>
    (function() {
      var schemeTarget = ${JSON.stringify(deepLinkUrl)};
      var intentTarget = ${JSON.stringify(intentUrl)};
      var isAndroid = /Android/i.test(navigator.userAgent || '');
      var primary = isAndroid ? intentTarget : schemeTarget;

      try {
        window.location.replace(primary);
      } catch (e) {
        window.location.href = primary;
      }

      setTimeout(function() {
        try {
          window.location.href = schemeTarget;
        } catch (e) {}
      }, 350);

      setTimeout(function() {
        var btn = document.getElementById('launchBtn');
        if (btn) btn.classList.add('visible');
      }, 2000);
    })();
  </script>
</body>
</html>`;
}
