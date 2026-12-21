'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { isNativeAndroid, TimerNotification } from '@/lib/timerNotificationPlugin';
import { startApkDownload, WEBSITE_APK_DOWNLOAD_URL } from '@/lib/apkDownload';
import { isOlderVersion, fetchServerAppVersion, VersionData } from '@/lib/appVersion';
import { Logo } from '@/components/Logo';

export const STORAGE_KEY_MANDATORY = 'studyio_mandatory_update_active';
export const STORAGE_KEY_MIN_BUILD = 'studyio_min_required_build';
export const STORAGE_KEY_MIN_VERSION = 'studyio_min_required_version';

export function MandatoryUpdateGate() {
  const [isUpdateRequired, setIsUpdateRequired] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem(STORAGE_KEY_MANDATORY) === 'true';
    }
    return false;
  });

  const [installedVersion, setInstalledVersion] = useState<string>('');
  const [installedBuild, setInstalledBuild] = useState<string>('');
  const [targetVersion, setTargetVersion] = useState<string>('2.9.17');
  const [updateMessage, setUpdateMessage] = useState<string>(
    'This version is no longer available. Please download the latest version (v2.9.17) to continue using study.io.'
  );
  const [downloadUrl, setDownloadUrl] = useState<string>(WEBSITE_APK_DOWNLOAD_URL);
  const [isDownloading, setIsDownloading] = useState(false);
  const [hasStartedDownload, setHasStartedDownload] = useState(false);
  const [apkSize, setApkSize] = useState<string>('34 MB');
  const hasMountedRef = useRef(false);
  const lastCheckAtRef = useRef<number>(0);
  const [isDeferredByUltraStrict, setIsDeferredByUltraStrict] = useState(false);

  const isUltraStrictSessionActive = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;
    try {
      const ultraEnabled = localStorage.getItem('studyio_ultra_strict_enabled') === 'true';
      if (!ultraEnabled) return false;
      const nativeState = await TimerNotification.getServiceTimerState().catch(() => null);
      if (nativeState) {
        return Boolean(
          nativeState.isRunning &&
          !nativeState.isCompleted &&
          (nativeState.targetSeconds <= 0 || nativeState.elapsedSeconds < nativeState.targetSeconds)
        );
      }
      return (
        localStorage.getItem('studyio_timer_running') === 'true' &&
        localStorage.getItem('studyio_timer_countdown_completed') !== 'true'
      );
    } catch {
      return false;
    }
  }, []);

  const checkVersion = useCallback(async () => {
    // Only enforce mandatory update on native Android application environments
    if (!isNativeAndroid()) {
      setIsUpdateRequired(false);
      try {
        localStorage.removeItem(STORAGE_KEY_MANDATORY);
      } catch {}
      return;
    }

    let clientVersion = '';
    let clientBuild = '';

    try {
      const { App } = await import('@capacitor/app');
      const info = await App.getInfo();
      if (info) {
        clientVersion = info.version || '';
        clientBuild = info.build || '';
        setInstalledVersion(clientVersion);
        setInstalledBuild(clientBuild);
      }
    } catch (err) {
      console.warn('[MandatoryUpdateGate] Error reading App.getInfo():', err);
    }

    const versionData: VersionData | null = await fetchServerAppVersion();

    if (versionData) {
      setTargetVersion(versionData.version || '2.6');
      if (versionData.message) setUpdateMessage(versionData.message);
      if (versionData.downloadUrl) setDownloadUrl(versionData.downloadUrl);
      if (versionData.apkSize) setApkSize(versionData.apkSize);

      const minBuild = versionData.minRequiredBuild ?? versionData.buildCode ?? 3;
      const minVersion = versionData.minRequiredVersion || versionData.version || '2.6';

      try {
        localStorage.setItem(STORAGE_KEY_MIN_BUILD, String(minBuild));
        localStorage.setItem(STORAGE_KEY_MIN_VERSION, minVersion);
      } catch {}

      const requiresUpdate = Boolean(
        versionData.mandatory &&
        isOlderVersion(clientVersion, clientBuild, minVersion, minBuild)
      );

      if (requiresUpdate) {
        if (await isUltraStrictSessionActive()) {
          setIsDeferredByUltraStrict(true);
          setIsUpdateRequired(false);
          return;
        }
        setIsDeferredByUltraStrict(false);
        setIsUpdateRequired(true);
        try {
          localStorage.setItem(STORAGE_KEY_MANDATORY, 'true');
        } catch {}
      } else {
        setIsDeferredByUltraStrict(false);
        setIsUpdateRequired(false);
        try {
          localStorage.removeItem(STORAGE_KEY_MANDATORY);
        } catch {}
      }
    } else {
      // Offline fallback: check cached requirements
      try {
        const cachedMinBuild = localStorage.getItem(STORAGE_KEY_MIN_BUILD);
        const cachedMinVersion = localStorage.getItem(STORAGE_KEY_MIN_VERSION);
        if (cachedMinBuild || cachedMinVersion) {
          const requiresUpdate = isOlderVersion(
            clientVersion,
            clientBuild,
            cachedMinVersion || '2.9.11',
            cachedMinBuild || '17'
          );
          if (requiresUpdate) {
            if (await isUltraStrictSessionActive()) {
              setIsDeferredByUltraStrict(true);
              setIsUpdateRequired(false);
              return;
            }
            setIsDeferredByUltraStrict(false);
            setIsUpdateRequired(true);
          }
        }
      } catch {}
    }
  }, [isUltraStrictSessionActive]);

  // Re-check periodically while deferred by an active Ultra Strict session so the update gate appears right after it ends
  useEffect(() => {
    if (!isDeferredByUltraStrict) return;
    const id = setInterval(() => {
      checkVersion();
    }, 10000);
    return () => clearInterval(id);
  }, [isDeferredByUltraStrict, checkVersion]);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      lastCheckAtRef.current = Date.now();
      checkVersion();
    }

    const triggerRecheck = () => {
      const now = Date.now();
      if (now - lastCheckAtRef.current < 15000) return;
      lastCheckAtRef.current = now;
      checkVersion();
    };

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        triggerRecheck();
      }
    };

    window.addEventListener('online', triggerRecheck);
    document.addEventListener('visibilitychange', handleVisibility);

    let stateListener: { remove: () => void } | null = null;
    if (isNativeAndroid()) {
      import('@capacitor/app')
        .then(({ App }) =>
          App.addListener('appStateChange', ({ isActive }) => {
            if (isActive) triggerRecheck();
          })
        )
        .then((handle) => {
          stateListener = handle;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('online', triggerRecheck);
      document.removeEventListener('visibilitychange', handleVisibility);
      stateListener?.remove();
    };
  }, [checkVersion]);

  // Intercept hardware Android back button to prevent dismissing this gate
  useEffect(() => {
    if (!isUpdateRequired) return;

    let backHandler: { remove: () => void } | null = null;
    (async () => {
      try {
        const { App } = await import('@capacitor/app');
        backHandler = await App.addListener('backButton', () => {
          try {
            App.exitApp();
          } catch {}
        });
      } catch (err) {
        console.warn('[MandatoryUpdateGate] Back button listener error:', err);
      }
    })();

    return () => {
      backHandler?.remove();
    };
  }, [isUpdateRequired]);

  const handleDownload = useCallback(() => {
    setIsDownloading(true);
    setHasStartedDownload(true);
    startApkDownload(downloadUrl || WEBSITE_APK_DOWNLOAD_URL);
    setTimeout(() => {
      setIsDownloading(false);
    }, 2000);
  }, [downloadUrl]);

  const handleBrowserFallbackDownload = useCallback(() => {
    const url = downloadUrl || WEBSITE_APK_DOWNLOAD_URL;
    try {
      window.open(url, '_system');
    } catch {
      window.location.href = url;
    }
  }, [downloadUrl]);

  if (!isUpdateRequired) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-title"
      className="fixed inset-0 z-[999999] flex flex-col items-center justify-center p-4 sm:p-6 bg-[#08090C] text-[var(--text)] select-none overflow-y-auto"
      style={{
        paddingTop: 'max(env(safe-area-inset-top, 0px), 1.5rem)',
        paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 1.5rem)',
      }}
    >
      <div className="w-full max-w-[380px] rounded-3xl bg-[#0F1117] border border-white/[0.08] p-6 shadow-2xl">
        {/* Brand Header */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2.5">
            <Logo className="w-7 h-7" />
            <span className="font-hud font-bold text-base tracking-tight text-white">
              study.io
            </span>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-[11px] font-mono font-medium text-slate-300">
            v{targetVersion}
          </span>
        </div>

        {/* Title & Message */}
        <h1 id="update-title" className="text-xl font-bold tracking-tight text-white">
          This version is no longer available
        </h1>
        <p className="mt-2 text-xs sm:text-sm text-slate-400 leading-relaxed">
          {updateMessage}
        </p>

        {/* Version & Size Row */}
        <div className="mt-4 flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-black/35 border border-white/[0.07] text-xs font-mono">
          <span className="text-slate-400">
            {installedVersion ? `v${installedVersion}` : installedBuild ? `Build ${installedBuild}` : 'Old version'}
            <span className="mx-2 text-slate-600">→</span>
            <span className="text-white font-semibold">v{targetVersion}</span>
          </span>
          {apkSize && <span className="text-slate-500">{apkSize}</span>}
        </div>

        {/* Primary White CTA Button matching Study.io's UI */}
        <button
          type="button"
          onClick={handleDownload}
          disabled={isDownloading}
          className="mt-5 w-full h-12 flex items-center justify-center gap-2 px-5 rounded-xl bg-white hover:bg-neutral-200 text-black font-semibold text-sm transition-all active:scale-[0.98] cursor-pointer disabled:opacity-70"
        >
          <Download className={`w-4 h-4 ${isDownloading ? 'animate-bounce' : ''}`} />
          <span>{isDownloading ? 'Opening website...' : 'Download update'}</span>
        </button>

        {hasStartedDownload && (
          <button
            type="button"
            onClick={handleBrowserFallbackDownload}
            className="mt-2.5 w-full py-1.5 text-[11px] font-medium text-amber-300/90 hover:text-amber-200 underline underline-offset-2 transition-colors cursor-pointer text-center"
          >
            Didn&apos;t start? Open download in browser
          </button>
        )}

        {/* Install Steps */}
        <div className="mt-4 pt-4 border-t border-white/[0.07] space-y-2 text-xs text-slate-400">
          <div className="flex items-start gap-2.5">
            <span className="font-mono text-slate-500 shrink-0">1.</span>
            <span>Tap <span className="text-slate-200 font-medium">Download update</span> above.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="font-mono text-slate-500 shrink-0">2.</span>
            <span>Open <span className="text-slate-200 font-medium">studyio.apk</span> from your downloads.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="font-mono text-slate-500 shrink-0">3.</span>
            <span>Tap <span className="text-slate-200 font-medium">Update</span>, then reopen study.io.</span>
          </div>
        </div>

        {/* Refresh action */}
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 w-full py-2 text-xs font-medium text-slate-500 hover:text-slate-300 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Already updated? Refresh</span>
        </button>
      </div>
    </div>
  );
}
