'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  Search,
  Check,
  ChevronRight,
  X,
  Settings,
  Loader2,
  Lock,
} from 'lucide-react';
import { App as CapacitorApp } from '@capacitor/app';
import {
  InstalledApp,
  StrictMode,
  isStrictModeSupported,
  saveAllowedApps,
} from '../../lib/strictModePlugin';
import { registerBackButtonHandler, triggerHaptic } from '../../lib/native-feel';

interface AllowedAppsModalProps {
  isOpen: boolean;
  onClose: () => void;
  allowedApps: string[];
  onSaveAllowedApps: (apps: string[]) => void;
}

const ESSENTIAL_KEYWORDS = [
  'dialer',
  'phone',
  'contact',
  'message',
  'sms',
  'calc',
  'clock',
  'calendar',
  'setting',
  'note',
];

export function StrictModeAllowedAppsModal({
  isOpen,
  onClose,
  allowedApps,
  onSaveAllowedApps,
}: AllowedAppsModalProps) {
  const [mounted, setMounted] = useState(false);
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [selectedPackages, setSelectedPackages] = useState<Set<string>>(new Set(allowedApps));
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSelectedPackages(new Set(allowedApps));
      setSearchQuery('');
      loadApps();
    }
  }, [isOpen, allowedApps]);

  const loadApps = async () => {
    setLoading(true);
    try {
      const res = await StrictMode.getInstalledApps();
      setInstalledApps(res.apps || []);
    } catch (e) {
      console.warn('[StrictMode] Failed to load installed apps:', e);
    } finally {
      setLoading(false);
    }
  };

  const filteredApps = useMemo(() => {
    let list = installedApps;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = installedApps.filter(
        (app) =>
          app.name.toLowerCase().includes(q) ||
          app.packageName.toLowerCase().includes(q)
      );
    }
    return [...list].sort((a, b) => {
      const aSel = selectedPackages.has(a.packageName);
      const bSel = selectedPackages.has(b.packageName);
      if (aSel && !bSel) return -1;
      if (!aSel && bSel) return 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  }, [installedApps, searchQuery, selectedPackages]);

  const selectedCountInFiltered = useMemo(() => {
    return filteredApps.filter((a) => selectedPackages.has(a.packageName)).length;
  }, [filteredApps, selectedPackages]);

  const toggleApp = (packageName: string) => {
    triggerHaptic('light');
    setSelectedPackages((prev) => {
      const next = new Set(prev);
      if (next.has(packageName)) {
        next.delete(packageName);
      } else {
        next.add(packageName);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    triggerHaptic('medium');
    setSelectedPackages(new Set(installedApps.map((a) => a.packageName)));
  };

  const handleDeselectAll = () => {
    triggerHaptic('medium');
    setSelectedPackages(new Set());
  };

  const handleSelectEssentials = () => {
    triggerHaptic('medium');
    const essentialPkgs = installedApps
      .filter((app) => {
        const lower = (app.name + ' ' + app.packageName).toLowerCase();
        return ESSENTIAL_KEYWORDS.some((kw) => lower.includes(kw));
      })
      .map((a) => a.packageName);
    setSelectedPackages(new Set(essentialPkgs));
  };

  const handleSave = () => {
    triggerHaptic('success');
    const list = Array.from(selectedPackages);
    saveAllowedApps(list);
    onSaveAllowedApps(list);
    onClose();
  };

  if (!isOpen || !mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg max-h-[82vh] mb-16 sm:mb-0 flex flex-col rounded-3xl bg-[var(--surface,#121214)] border border-[var(--border,rgba(255,255,255,0.12))] shadow-2xl text-[var(--text,#fff)] overflow-hidden">
        {/* Header */}
        <div className="p-5 pb-3 border-b border-[var(--border)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-fg/[0.06] border border-[var(--border)] text-[var(--accent)] flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-hud text-base font-bold text-[var(--text)] tracking-wide flex items-center gap-2">
                <span>Allowed Apps in Strict Mode</span>
              </h3>
              <p className="text-xs text-[var(--text-dim)]">
                Only checked apps can be opened during your focus timer.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Bar & Quick Filters */}
        <div className="p-4 pb-2 space-y-3 shrink-0 bg-[var(--surface-2)]/50">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-dim)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search apps by name..."
              className="w-full pl-10 pr-4 py-2 text-xs rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] placeholder-[var(--text-faint)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-[11px] text-[var(--text-dim)]">
              {selectedPackages.size} of {installedApps.length} allowed
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSelectEssentials}
                className="px-2.5 py-1 rounded-lg text-[10px] font-mono uppercase tracking-wider bg-fg/[0.06] hover:bg-fg/[0.1] text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer"
              >
                Essentials
              </button>
              <button
                type="button"
                onClick={handleSelectAll}
                className="px-2.5 py-1 rounded-lg text-[10px] font-mono uppercase tracking-wider bg-fg/[0.06] hover:bg-fg/[0.1] text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer"
              >
                All
              </button>
              <button
                type="button"
                onClick={handleDeselectAll}
                className="px-2.5 py-1 rounded-lg text-[10px] font-mono uppercase tracking-wider bg-white/[0.06] hover:bg-white/[0.1] text-white/70 hover:text-white transition-colors"
              >
                None
              </button>
            </div>
          </div>
        </div>

        {/* App List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-1.5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-white/50 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-white" />
              <span>Scanning installed apps...</span>
            </div>
          ) : filteredApps.length === 0 ? (
            <div className="py-12 text-center text-white/40 text-xs">
              No matching apps found.
            </div>
          ) : (
            filteredApps.map((app, index) => {
              const isSelected = selectedPackages.has(app.packageName);
              const isFirstSelected = isSelected && index === 0;
              const prevApp = index > 0 ? filteredApps[index - 1] : null;
              const isFirstUnselected =
                !isSelected &&
                prevApp !== null &&
                selectedPackages.has(prevApp.packageName);

              return (
                <React.Fragment key={app.packageName}>
                  {isFirstSelected && (
                    <div className="pb-1 pt-0.5 px-1 flex items-center gap-2">
                      <span className="text-[10px] font-mono tracking-wider uppercase text-white/50">
                        Allowed Apps ({selectedCountInFiltered})
                      </span>
                      <div className="h-[1px] flex-1 bg-white/[0.08]" />
                    </div>
                  )}

                  {isFirstUnselected && (
                    <div className="pt-3 pb-1 px-1 flex items-center gap-2">
                      <span className="text-[10px] font-mono tracking-wider uppercase text-white/40">
                        Other Apps ({filteredApps.length - selectedCountInFiltered})
                      </span>
                      <div className="h-[1px] flex-1 bg-white/[0.08]" />
                    </div>
                  )}

                  <div
                    onClick={() => toggleApp(app.packageName)}
                    className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-white/[0.08] hover:bg-white/[0.12]'
                        : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {app.icon ? (
                        <img
                          src={app.icon}
                          alt=""
                          className="w-8 h-8 rounded-lg shrink-0 object-contain"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-lg bg-white/10 text-white/80 font-bold flex items-center justify-center text-xs shrink-0">
                          {app.name.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 text-left">
                        <p className="text-xs font-medium text-white truncate">
                          {app.name}
                        </p>
                        <p className="text-[10px] font-mono text-white/40 truncate">
                          {app.packageName}
                        </p>
                      </div>
                    </div>

                    <div
                      className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors shrink-0 ml-3 ${
                        isSelected
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border)] bg-transparent'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </div>
                  </div>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer (Guaranteed above navigation bar with safe-area padding) */}
        <div className="p-4 pb-[max(env(safe-area-inset-bottom,0px)+16px,24px)] border-t border-[var(--border)] flex items-center justify-end gap-3 shrink-0 bg-[var(--surface,#121214)] z-20">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-mono uppercase tracking-wider text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.06] transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-6 py-2.5 rounded-xl text-xs font-hud font-bold uppercase tracking-wider bg-[var(--accent)] hover:brightness-105 text-[var(--accent-contrast)] transition-all shadow-sm active:scale-95 cursor-pointer"
          >
            Save Allowed Apps
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Permission Required Prompt Dialog
 */
interface PermissionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRequestPermission: () => void;
  hasUsagePermission?: boolean;
  hasOverlayPermission?: boolean;
  onRequestOverlayPermission?: () => void;
}

function RestrictedSettingsHelper({
  hasUsagePermission,
  attemptedGrant,
}: {
  hasUsagePermission: boolean;
  attemptedGrant: boolean;
}) {
  const [manualExpand, setManualExpand] = useState(false);

  if (hasUsagePermission) return null;

  const isExpanded = attemptedGrant || manualExpand;

  if (!isExpanded) {
    return (
      <button
        type="button"
        onClick={() => {
          triggerHaptic('light');
          setManualExpand(true);
        }}
        className="w-full text-left text-[11px] text-amber-300/80 hover:text-amber-200 underline underline-offset-2 transition-colors cursor-pointer pt-0.5"
      >
        Toggle greyed out (&quot;Controlled by restricted setting&quot;)?
      </button>
    );
  }

  return (
    <div className="mt-1 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-left space-y-2">
      <p className="text-[11px] text-amber-200/90 leading-relaxed">
        If &quot;Allow permission&quot; is greyed out: tap <strong className="text-white">Open App Info</strong> below, tap <strong className="text-white">⋮</strong> (top-right) → <strong className="text-white">Allow restricted settings</strong>, then come back and tap <strong className="text-white">Grant</strong>.
      </p>
      <button
        type="button"
        onClick={() => {
          triggerHaptic('medium');
          StrictMode.openAppDetailsSettings().catch(() => {});
        }}
        className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1.5"
      >
        <Settings className="w-3 h-3" />
        <span>Open App Info</span>
      </button>
    </div>
  );
}

export function StrictModePermissionModal({
  isOpen,
  onClose,
  onRequestPermission,
  hasUsagePermission = false,
  hasOverlayPermission = false,
  onRequestOverlayPermission,
}: PermissionModalProps) {
  const [mounted, setMounted] = useState(false);
  const [attemptedUsageGrant, setAttemptedUsageGrant] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!isOpen || !mounted || typeof document === 'undefined') return null;

  const missingBoth = !hasUsagePermission && !hasOverlayPermission;
  const primaryAction = !hasUsagePermission
    ? onRequestPermission
    : (onRequestOverlayPermission || onRequestPermission);
  const primaryLabel = !hasUsagePermission
    ? 'Grant Usage Access'
    : 'Grant Display Over Apps';

  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-md rounded-3xl bg-[var(--surface,#121214)] border border-[var(--border,rgba(255,255,255,0.12))] p-6 shadow-2xl text-[var(--text,#fff)] text-center">
        <div className="w-14 h-14 rounded-3xl bg-white/10 border border-white/15 text-white flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-7 h-7" />
        </div>
        <h3 className="font-hud text-lg font-bold text-white tracking-wide">
          Permissions Required
        </h3>
        <p className="mt-2 text-xs text-white/60 leading-relaxed">
          {missingBoth
            ? 'Grant both Android permissions below before enabling Strict Mode or Ultra Strict Mode.'
            : 'All required Android permissions must be granted before Strict Mode or Ultra Strict Mode can be turned on.'}
        </p>

        <div className="mt-4 p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.08] space-y-2.5 text-left">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-white/80">1. Usage Access (Detect apps)</span>
            {hasUsagePermission ? (
              <span className="text-emerald-400 font-mono text-[11px] font-bold shrink-0">✓ Granted</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  setAttemptedUsageGrant(true);
                  onRequestPermission();
                }}
                className="px-2.5 py-1 rounded-lg bg-white text-black font-bold text-[10px] uppercase tracking-wider shrink-0 cursor-pointer"
              >
                Grant
              </button>
            )}
          </div>
          <RestrictedSettingsHelper
            hasUsagePermission={hasUsagePermission}
            attemptedGrant={attemptedUsageGrant}
          />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-white/80">2. Display Over Apps (Block screen)</span>
            {hasOverlayPermission ? (
              <span className="text-emerald-400 font-mono text-[11px] font-bold shrink-0">✓ Granted</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  (onRequestOverlayPermission || onRequestPermission)();
                }}
                className="px-2.5 py-1 rounded-lg bg-white text-black font-bold text-[10px] uppercase tracking-wider shrink-0 cursor-pointer"
              >
                Grant
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 p-3 rounded-2xl bg-white/[0.02] border border-white/[0.06] text-[11px] text-white/60 text-left flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span><strong className="text-white/90">On-Device Privacy:</strong> App usage is checked strictly on your phone to keep you focused. Zero personal or screen data is ever uploaded or shared.</span>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('medium');
              if (!hasUsagePermission) setAttemptedUsageGrant(true);
              primaryAction();
            }}
            className="w-full py-3 rounded-xl text-xs font-hud font-bold uppercase tracking-wider bg-white hover:bg-zinc-200 text-black transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
          >
            <Settings className="w-4 h-4" />
            <span>{primaryLabel}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl text-xs font-mono uppercase tracking-wider text-white/50 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

import { LockdownSheet, LockdownSheetProps } from './LockdownSheet';
export { LockdownSheet };

/**
 * Warning Confirmation Modal before starting a Countdown with Strict Mode / Ultra Strict Mode
 * Powered by shared LockdownSheet component
 */
export interface StrictCountdownWarningModalProps {
  isOpen: boolean;
  isUltraStrict: boolean;
  countdownSeconds: number;
  subjectName?: string;
  allowedApps?: string[];
  allowedAppsCount?: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export function StrictCountdownWarningModal({
  isOpen,
  isUltraStrict,
  countdownSeconds,
  subjectName,
  allowedApps = [],
  allowedAppsCount,
  onConfirm,
  onCancel,
}: StrictCountdownWarningModalProps) {
  return (
    <LockdownSheet
      isOpen={isOpen}
      mode={isUltraStrict ? 'ultra' : 'strict'}
      countdownSeconds={countdownSeconds}
      subjectName={subjectName}
      allowedApps={allowedApps}
      allowedAppsCount={allowedAppsCount}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/**
 * Blocked App Screen / Modal when non-allowed app is detected
 */
interface BlockedAppModalProps {
  isOpen: boolean;
  blockedAppName: string;
  blockedPackageName: string;
  onDismiss: () => void;
  onOpenSettings: () => void;
}

export function StrictModeBlockedModal({
  isOpen,
  blockedAppName,
  blockedPackageName,
  onDismiss,
  onOpenSettings,
}: BlockedAppModalProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!isOpen || !mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-in zoom-in-95 duration-200">
      <div className="relative w-full max-w-md rounded-3xl bg-zinc-950 border border-rose-500/30 p-6 shadow-[0_0_50px_rgba(239,68,68,0.2)] text-white text-center">
        <div className="w-16 h-16 rounded-3xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto mb-4 animate-bounce">
          <ShieldAlert className="w-8 h-8" />
        </div>

        <span className="text-[10px] font-mono uppercase tracking-widest px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-300 font-bold">
          Strict Mode Violation
        </span>

        <h3 className="mt-3 font-hud text-xl font-black text-white tracking-wide">
          App Blocked: {blockedAppName}
        </h3>

        <p className="mt-2 text-xs text-white/70 leading-relaxed">
          <strong>{blockedAppName}</strong> is not on your allowed apps list. Strict Mode is protecting your focus session from distractions.
        </p>

        {blockedPackageName && (
          <div className="mt-2 font-mono text-[10px] text-white/40">
            {blockedPackageName}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('success');
              onDismiss();
            }}
            className="w-full py-3 rounded-xl text-xs font-hud font-bold uppercase tracking-wider bg-white hover:bg-zinc-200 text-black transition-all shadow-lg flex items-center justify-center gap-2"
          >
            <span>Back to Focus Timer</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onOpenSettings();
            }}
            className="w-full py-2.5 rounded-xl text-xs font-mono uppercase tracking-wider text-white/50 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            Allow This App
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Clean, High-End Strict Mode Configuration Sheet / Modal
 */
interface StrictConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  isStrictMode: boolean;
  isUltraStrict?: boolean;
  isBlockShortsReels?: boolean;
  isDeviceAdminActive?: boolean;
  isFocusing: boolean;
  onToggleStrictMode: () => void;
  onToggleUltraStrict?: () => void;
  onToggleBlockShortsReels?: () => void;
  onRequestDeviceAdmin?: () => void;
  allowedAppsCount: number;
  onOpenAllowedApps: () => void;
  hasUsagePermission: boolean;
  hasOverlayPermission: boolean;
  onRequestUsagePermission: () => void;
  onRequestOverlayPermission: () => void;
}

export function StrictModeConfigModal({
  isOpen,
  onClose,
  isStrictMode,
  isUltraStrict = false,
  isBlockShortsReels: _isBlockShortsReels = false,
  isDeviceAdminActive = false,
  isFocusing,
  onToggleStrictMode,
  onToggleUltraStrict,
  onToggleBlockShortsReels: _onToggleBlockShortsReels,
  onRequestDeviceAdmin,
  allowedAppsCount,
  onOpenAllowedApps,
  hasUsagePermission,
  hasOverlayPermission,
  onRequestUsagePermission,
  onRequestOverlayPermission,
}: StrictConfigModalProps) {
  const [mounted, setMounted] = useState(false);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [visible, setVisible] = useState(false);
  const [dragDownY, setDragDownY] = useState(0);
  const [attemptedUsageGrant, setAttemptedUsageGrant] = useState(false);
  const [liveUsagePerm, setLiveUsagePerm] = useState(hasUsagePermission);
  const [liveOverlayPerm, setLiveOverlayPerm] = useState(hasOverlayPermission);

  const sheetRef = useRef<HTMLDivElement>(null);
  const dragStartYRef = useRef<number | null>(null);
  const lastToggleTimeRef = useRef<{ [key: string]: number }>({});

  const canToggle = (key: string, cooldownMs = 400) => {
    const now = Date.now();
    const last = lastToggleTimeRef.current[key] || 0;
    if (now - last < cooldownMs) return false;
    lastToggleTimeRef.current[key] = now;
    return true;
  };

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setLiveUsagePerm(hasUsagePermission);
  }, [hasUsagePermission]);

  useEffect(() => {
    setLiveOverlayPerm(hasOverlayPermission);
  }, [hasOverlayPermission]);

  // 280ms slide-up / slide-down animation and focus management
  useEffect(() => {
    if (isOpen) {
      setDragDownY(0);
      setShouldRender(true);
      const raf = requestAnimationFrame(() => {
        setVisible(true);
        sheetRef.current?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(raf);
    }
    setVisible(false);
    const timer = setTimeout(() => setShouldRender(false), 280);
    return () => clearTimeout(timer);
  }, [isOpen]);

  // Re-check permissions when returning to foreground
  useEffect(() => {
    if (!isOpen) return;
    const recheckPermissions = () => {
      if (!isStrictModeSupported()) return;
      Promise.all([
        StrictMode.hasUsagePermission().catch(() => null),
        StrictMode.hasOverlayPermission().catch(() => null),
      ]).then(([usageRes, overlayRes]) => {
        if (typeof usageRes?.granted === 'boolean') setLiveUsagePerm(usageRes.granted);
        if (typeof overlayRes?.granted === 'boolean') setLiveOverlayPerm(overlayRes.granted);
      });
    };

    recheckPermissions();

    let appHandle: { remove: () => Promise<void> } | null = null;
    if (isStrictModeSupported()) {
      CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) recheckPermissions();
      })
        .then((h) => {
          appHandle = h;
        })
        .catch(() => {});
    }

    const onVisOrFocus = () => {
      if (document.visibilityState === 'visible') recheckPermissions();
    };
    window.addEventListener('focus', onVisOrFocus);
    document.addEventListener('visibilitychange', onVisOrFocus);

    return () => {
      appHandle?.remove?.().catch(() => {});
      window.removeEventListener('focus', onVisOrFocus);
      document.removeEventListener('visibilitychange', onVisOrFocus);
    };
  }, [isOpen]);

  // Android Back + Escape dismissal
  useEffect(() => {
    if (!isOpen) return;
    const unsubBack = registerBackButtonHandler(() => {
      onClose();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubBack();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  // Swipe-down gesture
  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartYRef.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    if (delta > 0) setDragDownY(delta);
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    if (delta > 80) {
      onClose();
    } else {
      setDragDownY(0);
    }
  };

  if (!shouldRender || !mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[150] flex items-end justify-center">
      {/* Dimmed, blurred backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{ opacity: visible ? 1 : 0 }}
        className="fixed inset-0 bg-black/80 backdrop-blur-md transition-opacity duration-280 motion-reduce:transition-opacity"
      />

      {/* Bottom Sheet matching LockdownSheet tokens */}
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="strict-config-title"
        tabIndex={-1}
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? `translateY(${dragDownY}px)` : 'translateY(100%)',
          transition:
            dragStartYRef.current !== null
              ? 'none'
              : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease',
        }}
        className="relative z-10 w-full max-w-[460px] max-h-[90dvh] flex flex-col rounded-t-[28px] bg-[#0B0B0C] border-t border-white/[0.08] text-white overflow-hidden motion-reduce:transition-opacity motion-reduce:transform-none focus:outline-none"
      >
        {/* Subtle grain overlay */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.035] mix-blend-overlay"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='1'/%3E%3C/svg%3E")`,
          }}
          aria-hidden="true"
        />

        {/* Invisible swipe-down dismiss zone (no visible drag handle or X) */}
        <div
          className="h-5 w-full shrink-0 touch-none cursor-grab active:cursor-grabbing relative z-10"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          aria-hidden="true"
        />

        {/* Scrollable Content */}
        <div className="overflow-y-auto px-6 pt-1 pb-4 flex-1 relative z-10">
          {/* Header */}
          <div className="pb-5 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 transition-colors duration-150 ${
                  isUltraStrict
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-400'
                    : isStrictMode
                      ? 'bg-[#C9A86A]/15 border-[#C9A86A]/40 text-[#C9A86A]'
                      : 'bg-white/[0.04] border-white/[0.12] text-[#C9A86A]'
                }`}
                aria-hidden="true"
              >
                <Shield className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <h2
                  id="strict-config-title"
                  className="font-hud text-[26px] font-bold leading-tight tracking-tight text-white"
                >
                  Strict Mode
                </h2>
                <p className="text-[14px] text-white/65 mt-0.5 leading-snug">
                  Lock down distractions during focus sessions.
                </p>
              </div>
            </div>

            <span
              className={`px-2.5 py-1 rounded-full text-[12px] font-semibold tracking-wide shrink-0 border ${
                isUltraStrict
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                  : isStrictMode
                    ? 'bg-[#C9A86A]/15 border-[#C9A86A]/40 text-[#C9A86A]'
                    : 'bg-white/[0.04] border-white/[0.1] text-white/50'
              }`}
            >
              {isUltraStrict ? 'Ultra' : isStrictMode ? 'Active' : 'Off'}
            </span>
          </div>

          {/* Active Session Lock Notice */}
          {isFocusing && (
            <div className="py-3 border-t border-white/[0.08] flex items-start gap-2.5 text-[13px] text-white/75">
              <Lock className="w-4 h-4 text-[#C9A86A] shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-snug">
                {isUltraStrict
                  ? 'Ultra Strict lockdown is active. Settings are locked until your countdown reaches 00:00:00.'
                  : 'Settings are locked during active focus sessions. Pause or stop your timer to change them.'}
              </p>
            </div>
          )}

          {/* Mode Cards (scannable visual hierarchy) */}
          <div className="space-y-3">
            {/* 1. Strict Mode */}
            <div
              className={`p-4 rounded-2xl border flex items-center justify-between gap-4 transition-colors duration-150 ${
                isStrictMode
                  ? 'bg-[#C9A86A]/[0.08] border-[#C9A86A]/45'
                  : 'bg-white/[0.03] border-white/[0.08]'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <Shield
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    isStrictMode ? 'text-[#C9A86A]' : 'text-white/55'
                  }`}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-[16px] font-semibold text-white leading-snug">Strict Mode</p>
                  <p className="text-[13px] text-white/65 mt-0.5 leading-snug">
                    Block non-allowed apps when timer is active.
                  </p>
                  {isFocusing && (
                    <p className="text-[12px] text-white/45 mt-1">
                      Locked while timer is active
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={isStrictMode}
                aria-label="Toggle Strict Mode"
                disabled={isFocusing}
                onClick={() => {
                  if (isFocusing || !canToggle('strict')) return;
                  triggerHaptic('light');
                  onToggleStrictMode();
                }}
                className={`relative inline-flex items-center w-[52px] h-[30px] shrink-0 rounded-full p-1 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B0C] ${
                  isFocusing
                    ? 'opacity-40 cursor-not-allowed bg-white/[0.12]'
                    : isStrictMode
                      ? 'cursor-pointer bg-[#C9A86A]'
                      : 'cursor-pointer bg-white/[0.12]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block w-[22px] h-[22px] rounded-full transition-transform duration-150 motion-reduce:transition-none ${
                    isStrictMode ? 'translate-x-[22px] bg-[#0B0B0C]' : 'translate-x-0 bg-white/75'
                  }`}
                />
              </button>
            </div>

            {/* 2. Ultra Strict */}
            <div
              className={`p-4 rounded-2xl border flex flex-col gap-3 transition-colors duration-150 ${
                isUltraStrict
                  ? 'bg-rose-500/[0.08] border-rose-500/45'
                  : 'bg-white/[0.03] border-white/[0.08]'
              }`}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <Lock
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      isUltraStrict ? 'text-rose-400' : 'text-[#C9A86A]'
                    }`}
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[16px] font-semibold text-white leading-snug">
                        Ultra Strict
                      </span>
                      <span
                        className={`text-[12px] font-medium px-2 py-0.5 rounded-full border ${
                          isUltraStrict
                            ? 'text-rose-300 border-rose-400/40 bg-rose-500/10'
                            : 'text-[#C9A86A] border-[#C9A86A]/40 bg-transparent'
                        }`}
                      >
                        Countdown only
                      </span>
                    </div>
                    <p className="text-[13px] text-white/65 mt-1 leading-snug">
                      No stop or save button. Blocked apps stay locked until timer ends.
                    </p>
                    {isFocusing && (
                      <p className="text-[12px] text-white/45 mt-1">
                        Locked while timer is active
                      </p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={isUltraStrict}
                  aria-label="Toggle Ultra Strict"
                  disabled={isFocusing}
                  onClick={() => {
                    if (isFocusing || !canToggle('ultra')) return;
                    triggerHaptic('light');
                    onToggleUltraStrict?.();
                  }}
                  className={`relative inline-flex items-center w-[52px] h-[30px] shrink-0 rounded-full p-1 transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B0C] ${
                    isFocusing
                      ? 'opacity-40 cursor-not-allowed bg-white/[0.12]'
                      : isUltraStrict
                        ? 'cursor-pointer bg-rose-500'
                        : 'cursor-pointer bg-white/[0.12]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block w-[22px] h-[22px] rounded-full transition-transform duration-150 motion-reduce:transition-none ${
                      isUltraStrict ? 'translate-x-[22px] bg-white' : 'translate-x-0 bg-white/75'
                    }`}
                  />
                </button>
              </div>

              {/* Uninstall Protection Sub-Row when Ultra Strict is active */}
              {isUltraStrict && (
                <div className="pt-3 border-t border-white/[0.08] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-white/90">Uninstall protection</p>
                    <p className="text-[13px] text-white/60 leading-snug">
                      {isDeviceAdminActive
                        ? 'Device Admin active. App deletion and force-stop locked.'
                        : 'Activate Device Admin to prevent deleting the app during a timer.'}
                    </p>
                  </div>
                  {!isDeviceAdminActive ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!canToggle('admin')) return;
                        triggerHaptic('light');
                        onRequestDeviceAdmin?.();
                      }}
                      className="min-h-[44px] px-3.5 rounded-[10px] bg-white/[0.04] hover:bg-[#C9A86A]/10 border border-[#C9A86A]/40 text-[#C9A86A] text-[13px] font-medium cursor-pointer transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A]"
                    >
                      Activate
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[13px] font-medium text-[#6FBF8F] shrink-0">
                      <Check className="w-4 h-4 stroke-[1.75]" aria-hidden="true" />
                      <span>Active</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* 3. Allowed apps */}
            <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[16px] font-semibold text-white leading-snug">Allowed apps</p>
                <p className="text-[13px] text-white/65 mt-0.5 leading-snug">
                  {allowedAppsCount === 0
                    ? 'No apps permitted (all non-system apps blocked).'
                    : `${allowedAppsCount} app${allowedAppsCount === 1 ? '' : 's'} permitted during focus.`}
                </p>
              </div>

              {isFocusing ? (
                <span className="inline-flex items-center gap-1 text-[14px] text-white/40 shrink-0">
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Locked</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onOpenAllowedApps();
                  }}
                  aria-label="Manage allowed apps"
                  className="min-h-[44px] pl-3 -mr-1 inline-flex items-center gap-0.5 text-[14px] font-semibold text-[#C9A86A] hover:opacity-80 cursor-pointer shrink-0 transition-opacity duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A] rounded-lg"
                >
                  <span>Manage</span>
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>

          {/* Permissions Section */}
          <div className="mt-4 pt-4 border-t border-white/[0.08]">
            <p className="text-[13px] font-medium text-white/55 mb-1">
              Permissions
            </p>

            <div className="divide-y divide-white/[0.08]">
              {/* Usage access */}
              <div className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-white leading-snug">Usage access</p>
                    <p className="text-[13px] text-white/65 mt-0.5 leading-snug">
                      Detects which app is open
                    </p>
                  </div>
                  {liveUsagePerm ? (
                    <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#6FBF8F] shrink-0 transition-opacity duration-150 motion-reduce:transition-none">
                      <Check className="w-4 h-4 stroke-[1.75]" aria-hidden="true" />
                      <span>Granted</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAttemptedUsageGrant(true);
                        onRequestUsagePermission();
                      }}
                      aria-label="Allow Usage access permission"
                      className="min-h-[44px] px-4 rounded-[12px] bg-white/[0.04] hover:bg-[#C9A86A]/10 border border-[#C9A86A]/40 hover:border-[#C9A86A]/65 text-[#C9A86A] text-[14px] font-medium cursor-pointer shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A]"
                    >
                      Allow
                    </button>
                  )}
                </div>
                <RestrictedSettingsHelper
                  hasUsagePermission={liveUsagePerm}
                  attemptedGrant={attemptedUsageGrant}
                />
              </div>

              {/* Display over apps */}
              <div className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-white leading-snug">Display over apps</p>
                  <p className="text-[13px] text-white/65 mt-0.5 leading-snug">
                    Shows the block screen
                  </p>
                </div>
                {liveOverlayPerm ? (
                  <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#6FBF8F] shrink-0 transition-opacity duration-150 motion-reduce:transition-none">
                    <Check className="w-4 h-4 stroke-[1.75]" aria-hidden="true" />
                    <span>Granted</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={onRequestOverlayPermission}
                    aria-label="Allow Display over apps permission"
                    className="min-h-[44px] px-4 rounded-[12px] bg-white/[0.04] hover:bg-[#C9A86A]/10 border border-[#C9A86A]/40 hover:border-[#C9A86A]/65 text-[#C9A86A] text-[14px] font-medium cursor-pointer shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A]"
                  >
                    Allow
                  </button>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-white/[0.08] flex items-center gap-2 text-[13px] text-white/55">
              <ShieldCheck className="w-4 h-4 text-[#C9A86A] shrink-0" aria-hidden="true" />
              <span>Blocking runs on your device. Nothing leaves it.</span>
            </div>
          </div>
        </div>

        {/* Pinned Bottom Primary CTA */}
        <div className="px-6 pt-3 pb-[max(24px,env(safe-area-inset-bottom))] shrink-0 relative z-10 bg-[#0B0B0C]">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-[52px] rounded-[14px] bg-[#F2EFE8] hover:bg-[#EAE7DF] active:bg-[#E2DFD6] text-[#0B0B0C] text-[16px] font-medium flex items-center justify-center cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A86A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B0C]"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
