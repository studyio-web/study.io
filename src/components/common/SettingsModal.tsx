'use client';

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Volume2,
  ShieldCheck,
  Sparkles,
  Download,
  User,
  AlertTriangle,
  Loader2,
  Trash2,
  Smartphone,
  CheckCircle2,
  Bug,
  Send,
  Paperclip,
  Compass,
  HelpCircle,
  Vibrate,
  ArrowUpRight,
} from 'lucide-react';
import { ProCrown } from './ProCrown';
import { isHapticsEnabled, setHapticsEnabled, hapticMedium } from '@/lib/haptics';
import { submitReport } from '../../app/actions/report';
import { soundFx } from '../../lib/audio';
import { useAuth } from '../../context/AuthContext';
import { usePremium } from '../../context/PremiumContext';
import { resolveAppAvatar, isAppAvatar } from '@/lib/avatars';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { InstallInstructionModal } from './InstallInstructionModal';
import { useRankTheme } from '../../hooks/useRankTheme';
import { getSupabase } from '../../lib/supabase';
import { toast } from 'react-hot-toast';
import { ThemePicker } from '../settings/ThemePicker';
import { SettingsPlanSection } from '../settings/SettingsPlanSection';
import { SettingsStudyModeSection } from '../settings/SettingsStudyModeSection';
import { useIntro } from '../../context/IntroContext';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SettingsModal({ isOpen, onClose }: SettingsModalProps) {
  const { user, resetFocusData, updateProfile } = useAuth();
  const { isPremium, refresh } = usePremium();
  const { canInstall, isInstalled, isPrompting, deferredPrompt, triggerInstall } = usePwaInstall();
  const { theme } = useRankTheme();
  const { openReplay } = useIntro();

  // Refresh entitlements whenever the Settings modal opens
  useEffect(() => {
    if (isOpen) {
      refresh();
    }
  }, [isOpen, refresh]);

  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [showFinalDeleteModal, setShowFinalDeleteModal] = useState(false);
  const [typedEmail, setTypedEmail] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [showInstallInstructions, setShowInstallInstructions] = useState(false);
  
  const [showReportForm, setShowReportForm] = useState(false);
  const [reportCategory, setReportCategory] = useState('Bug');
  const [reportMessage, setReportMessage] = useState('');
  const [isReporting, setIsReporting] = useState(false);
  const [reportError, setReportError] = useState('');
  
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [hapticsActive, setHapticsActive] = useState<boolean>(() => isHapticsEnabled());

  useEffect(() => {
    setHapticsActive(isHapticsEnabled());
    const handleHapticsChange = (e: any) => {
      setHapticsActive(Boolean(e.detail));
    };
    window.addEventListener('studyio_haptics_changed', handleHapticsChange);
    return () => {
      window.removeEventListener('studyio_haptics_changed', handleHapticsChange);
    };
  }, []);

  const handleToggleHaptics = () => {
    const nextVal = !hapticsActive;
    setHapticsActive(nextVal);
    setHapticsEnabled(nextVal);
    if (nextVal) {
      hapticMedium();
    }
  };

  const handleInstallClick = async () => {
    if (deferredPrompt || canInstall) {
      await triggerInstall();
    } else {
      setShowInstallInstructions(true);
    }
  };

  const REQUIRED_PHRASE = "I know what I'm doing";
  const canDelete = typedEmail.trim() === REQUIRED_PHRASE;

  const handleConfirmationChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputType = (e.nativeEvent as InputEvent)?.inputType;
    if (inputType === 'insertFromPaste' || inputType === 'insertFromDrop') return;
    setTypedEmail(e.target.value);
  };

  const handleDeleteAccount = async () => {
    if (!canDelete) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      await resetFocusData();
    } catch (err: any) {
      setDeleteError(err?.message || 'Failed to delete account data. Please try again.');
      setIsDeleting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast.error('File size must be less than 5MB');
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Only JPEG, PNG, and WebP images are allowed');
      return;
    }

    setScreenshotFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      setScreenshotPreview(e.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  const clearScreenshot = () => {
    setScreenshotFile(null);
    setScreenshotPreview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsReporting(true);
    setReportError('');
    let imageUrl: string | null = null;

    try {
      if (screenshotFile) {
        const supabase = getSupabase();
        if (!supabase) {
          throw new Error('Database client not initialized. Cannot upload screenshot.');
        }
        
        const fileName = `${Date.now()}-${screenshotFile.name.replace(/\s+/g, '_')}`;
        
        const { error: uploadError } = await supabase.storage
          .from('report-screenshots')
          .upload(fileName, screenshotFile);

        if (uploadError) {
          throw new Error('Failed to upload screenshot. Please try again.');
        }

        const { data: urlData } = supabase.storage
          .from('report-screenshots')
          .getPublicUrl(fileName);
        
        imageUrl = urlData.publicUrl;
      }

      const formData = new FormData();
      formData.append('category', reportCategory);
      formData.append('message', reportMessage);
      if (imageUrl) {
        formData.append('imageUrl', imageUrl);
      }

      const res = await submitReport(formData);
      
      if (res.success) {
        toast.success('Report submitted! Thanks for your feedback.');
        setShowReportForm(false);
        setReportMessage('');
        setReportCategory('Bug');
        clearScreenshot();
      } else {
        setReportError(res.error || 'Failed to send report.');
      }
    } catch (err: any) {
      setReportError(err.message || 'An unexpected error occurred.');
    } finally {
      setIsReporting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden pointer-events-auto">
          {/* Backdrop Overlay (fades in and out independently) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            onClick={onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-md"
            aria-hidden="true"
          />

          {/* Swipeable Bottom Sheet on Mobile / Centered Modal on Desktop */}
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", bounce: 0, duration: 0.4 }}
            drag="y"
            dragConstraints={{ top: 0 }}
            dragElastic={0.2}
            onDragEnd={(_e, info) => {
              if (info.offset.y > 100 || info.velocity.y > 500) {
                onClose();
              }
            }}
            className="relative w-full max-w-lg bg-[var(--surface)] backdrop-blur-3xl rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[85vh] sm:max-h-[90vh] flex flex-col z-10 border-t sm:border border-[var(--border)] overscroll-contain pb-[env(safe-area-inset-bottom,0px)]"
          >
            {/* Native Mobile Drag Handle Pill */}
            <div className="w-full flex items-center justify-center pt-2.5 pb-1 sm:hidden shrink-0 cursor-grab active:cursor-grabbing">
              <div className="w-10 h-1.5 rounded-full bg-fg/20" />
            </div>

            {/* Ambient background lighting */}
            <div
              className="absolute -top-24 -right-24 w-52 h-52 rounded-full blur-3xl pointer-events-none opacity-15"
              style={{ backgroundColor: theme.accent }}
            />
            <div className="absolute -bottom-24 -left-24 w-52 h-52 bg-fg/5 rounded-full blur-3xl pointer-events-none" />

        {/* Fixed Header (Never scrolls when scrolling through settings) */}
        <div className="flex items-center justify-between p-5 sm:p-6 pb-4 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-xl relative z-20 shrink-0">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl bg-fg/[0.04] border border-[var(--border)] flex items-center justify-center shadow-sm shrink-0"
              style={{ color: theme.accent }}
            >
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-hud font-extrabold text-base text-[var(--text)] tracking-wider uppercase">
                Settings &amp; Preferences
              </h3>
              <p className="text-xs text-[var(--text-dim)] font-mono tracking-tight mt-0.5">
                Audio synthesizer, preferences &amp; account controls
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[var(--text-dim)] hover:text-[var(--text)] rounded-xl hover:bg-fg/[0.08] transition-colors cursor-pointer shrink-0"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 pt-4 space-y-4 relative z-10 scrollbar-thin overscroll-contain">
          {/* Plan Section */}
          <SettingsPlanSection />

          {/* Appearance Section */}
          <ThemePicker />

          {/* Study Mode Section */}
          <SettingsStudyModeSection />

          {/* Section 1: Account & Avatar */}
          <div className="p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative">
                  <div
                    className="w-12 h-12 rounded-xl border border-[var(--border)] flex items-center justify-center font-bold text-[var(--accent-contrast)] text-lg flex-shrink-0 shadow-md overflow-hidden relative"
                    style={{ background: theme.accent }}
                  >
                    {user.avatarUrl && isAppAvatar(user.avatarUrl) ? (
                      <img src={resolveAppAvatar(user.avatarUrl, user.displayName || user.id)} alt="Avatar" className="w-full h-full object-cover" />
                    ) : user.displayName ? (
                      user.displayName.slice(0, 2).toUpperCase()
                    ) : (
                      <User className="w-6 h-6" />
                    )}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate">
                    <div className="text-sm font-bold text-[var(--text)] truncate tracking-tight">
                      {user.displayName || 'Scholar'}
                    </div>
                    {isPremium && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border)] text-[10px] font-bold tracking-wider uppercase shrink-0"
                        title="study.io Premium Scholar"
                      >
                        <ProCrown size={13} variant="gold" aria-label="Pro member" />
                        <span>Premium</span>
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--text-dim)] font-mono truncate">{user.email}</div>
                </div>
              </div>
              <div className="flex-shrink-0 self-start">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fg/[0.05] border border-[var(--border)] text-[11px] font-mono text-[var(--text-dim)]">
                  <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ backgroundColor: theme.accent }} />
                  <span>Cloud Synced</span>
                </span>
              </div>
            </div>
          </div>

          {/* Section: Install App / Add to Home Screen */}
          <div className="p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl bg-fg/[0.04] border border-[var(--border)] flex items-center justify-center flex-shrink-0"
                style={{ color: theme.accent }}
              >
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-hud font-bold tracking-wider text-[var(--text)] uppercase">Install App / Progressive Web App</div>
                <div className="text-[11px] text-[var(--text-dim)] font-mono">Install Study.io on your device for standalone focus</div>
              </div>
            </div>

            {isInstalled ? (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-fg/[0.05] border border-[var(--border)] text-emerald-400 text-xs font-mono font-medium flex-shrink-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>Installed</span>
              </div>
            ) : canInstall ? (
              <button
                type="button"
                onClick={handleInstallClick}
                disabled={isPrompting}
                className="px-3.5 py-1.5 rounded-xl text-[var(--accent-contrast)] text-xs font-hud font-extrabold tracking-wider transition-all active:scale-95 flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50 flex-shrink-0"
                style={{ background: theme.accent }}
              >
                {isPrompting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>INSTALL APP</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleInstallClick}
                className="px-3 py-1.5 rounded-xl bg-fg/[0.06] hover:bg-fg/[0.12] border border-[var(--border)] text-xs font-hud font-bold tracking-wider text-[var(--text)] transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer shadow-sm flex-shrink-0"
                title="View manual install instructions"
              >
                <Smartphone className="w-3.5 h-3.5" style={{ color: theme.accent }} />
                <span>ADD TO HOME</span>
              </button>
            )}
          </div>

          {/* Section: Touch Vibrations (Haptics) - Mobile only */}
          <div className="md:hidden p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl bg-fg/[0.04] border border-[var(--border)] flex items-center justify-center flex-shrink-0"
                style={{ color: theme.accent }}
              >
                <Vibrate className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-hud font-bold tracking-wider text-[var(--text)] uppercase">
                  Touch Vibrations (Haptics)
                </div>
                <div className="text-[11px] text-[var(--text-dim)] font-mono">
                  Tactile vibration for timer controls, task actions, and room navigation
                </div>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={hapticsActive}
              onClick={handleToggleHaptics}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                hapticsActive ? 'bg-emerald-500' : 'bg-zinc-700'
              }`}
              title={hapticsActive ? 'Disable touch vibrations' : 'Enable touch vibrations'}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                  hapticsActive ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Section: Replay Welcome Intro */}
          <div className="p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl bg-fg/[0.04] border border-[var(--border)] flex items-center justify-center flex-shrink-0"
                style={{ color: theme.accent }}
              >
                <Compass className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-hud font-bold tracking-wider text-[var(--text)] uppercase">
                  Welcome Walkthrough
                </div>
                <div className="text-[11px] text-[var(--text-dim)] font-mono">
                  Replay the 7-step intro to study.io
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                openReplay();
              }}
              className="px-3.5 py-1.5 rounded-xl bg-fg/[0.06] hover:bg-fg/[0.12] border border-[var(--border)] text-xs font-hud font-bold tracking-wider text-[var(--text)] transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer shadow-sm flex-shrink-0"
            >
              <Compass className="w-3.5 h-3.5" style={{ color: theme.accent }} />
              <span>REPLAY INTRO</span>
            </button>
          </div>

          {/* Section: Help & Feedback / Report a Problem */}
          <div className="p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl bg-fg/[0.04] border border-[var(--border)] flex items-center justify-center flex-shrink-0"
                style={{ color: theme.accent }}
              >
                <HelpCircle className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-hud font-bold tracking-wider text-[var(--text)] uppercase">Help &amp; Feedback</div>
                <div className="text-[11px] text-[var(--text-dim)] font-mono">Found a bug or have feedback? Let us know.</div>
              </div>
            </div>
            
            <button
              type="button"
              onClick={() => setShowReportForm(!showReportForm)}
              className="px-3.5 py-1.5 rounded-xl bg-fg/[0.06] hover:bg-fg/[0.12] border border-[var(--border)] text-xs font-hud font-bold tracking-wider text-[var(--text)] transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer shadow-sm flex-shrink-0"
            >
              <span>{showReportForm ? 'CANCEL' : 'HELP / REPORT'}</span>
            </button>
          </div>

          {showReportForm && (
            <div className="p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] space-y-3 animate-in fade-in zoom-in-95 duration-200">
              <form onSubmit={handleReportSubmit} className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {['Bug', 'Timer', 'UI Glitch', 'Feedback'].map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setReportCategory(cat)}
                      className={`px-3 py-1 rounded-full text-[10px] font-hud font-bold tracking-wider transition-colors border ${reportCategory === cat ? 'bg-fg/20 text-[var(--text)] border-[var(--border-strong)]' : 'bg-transparent text-[var(--text-dim)] border-[var(--border)] hover:border-[var(--border-strong)] hover:text-[var(--text)]'}`}
                    >
                      {cat.toUpperCase()}
                    </button>
                  ))}
                </div>
                <textarea
                  value={reportMessage}
                  onChange={(e) => setReportMessage(e.target.value)}
                  placeholder="Describe the issue you encountered..."
                  className="w-full px-3 py-2 bg-[var(--surface)] border border-[var(--border)] rounded-xl text-xs text-[var(--text)] placeholder-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)] transition-colors font-mono min-h-[80px]"
                  required
                />
                
                {/* Screenshot Attachment */}
                <div className="flex items-center gap-3">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    accept="image/png, image/jpeg, image/webp"
                    className="hidden"
                  />
                  {!screenshotPreview ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3 py-1.5 rounded-xl border border-[var(--border)] bg-fg/[0.04] hover:bg-fg/[0.08] text-xs font-hud font-bold tracking-wider text-[var(--text-dim)] hover:text-[var(--text)] transition-colors flex items-center gap-1.5"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      <span>ATTACH SCREENSHOT (OPTIONAL)</span>
                    </button>
                  ) : (
                    <div className="relative group">
                      <img
                        src={screenshotPreview}
                        alt="Preview"
                        className="h-12 w-12 object-cover rounded-lg border border-[var(--border)] shadow-md"
                      />
                      <button
                        type="button"
                        onClick={clearScreenshot}
                        className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white rounded-full p-0.5 shadow-md opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                {reportError && (
                  <div className="text-xs text-rose-400 font-medium font-mono">{reportError}</div>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isReporting || !reportMessage.trim()}
                    className="px-4 py-2 rounded-xl text-[var(--accent-contrast)] text-xs font-hud font-extrabold tracking-wider transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-md"
                    style={{ background: theme.accent }}
                  >
                    {isReporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>{isReporting ? 'SENDING...' : 'SUBMIT REPORT'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Section: Privacy & Security Charter */}
          <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] backdrop-blur-md flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
              <div>
                <div className="text-xs font-hud font-bold tracking-wider text-white uppercase">Privacy &amp; Security Charter</div>
                <div className="text-[11px] text-[var(--text-dim)] font-mono">100% on-device blocking &bull; Zero telemetry tracking</div>
              </div>
            </div>

            <a
              href="/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 text-xs font-mono transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <span>View Policy</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-60" />
            </a>
          </div>

          {/* Section 4: High-Security Danger Zone (Delete Account) */}
          <div className="p-4 rounded-xl bg-rose-500/[0.03] border border-rose-500/20 backdrop-blur-md space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0" />
                <div>
                  <div className="text-xs font-hud font-bold tracking-wider text-rose-400 uppercase">Danger Zone</div>
                  <div className="text-[11px] text-[var(--text-dim)] font-mono">Irreversible deletion of all study data, RP, level, and streaks</div>
                </div>
              </div>

              {!showDeleteConfirmation && (
                <button
                  type="button"
                  onClick={() => setShowDeleteConfirmation(true)}
                  className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 text-xs font-hud font-bold tracking-wider transition-all active:scale-95 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>DELETE ACCOUNT</span>
                </button>
              )}
            </div>

            {showDeleteConfirmation && (
              <div className="pt-2 border-t border-rose-500/20 space-y-3 animate-in fade-in duration-150">
                <p className="text-xs text-rose-300 leading-relaxed font-mono">
                  This action is permanent and cannot be undone. All your study sessions, streaks, goals, tasks, and rank standings will be purged. Your account stays active.
                </p>

                <div className="space-y-1.5">
                  <label className="block text-[11px] text-[var(--text-dim)] font-mono">
                    Type{' '}
                    <span className="font-mono text-xs text-[var(--text)] font-bold">{REQUIRED_PHRASE}</span>{' '}
                    to confirm (pasting is disabled):
                  </label>
                  <input
                    type="text"
                    value={typedEmail}
                    onChange={handleConfirmationChange}
                    onPaste={(e) => e.preventDefault()}
                    onDrop={(e) => e.preventDefault()}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={REQUIRED_PHRASE}
                    className="w-full px-3 py-2 bg-[var(--surface)] border border-rose-500/30 rounded-xl text-xs text-[var(--text)] placeholder-[var(--text-dim)] focus:outline-none focus:border-rose-500 transition-colors font-mono"
                  />
                </div>

                {deleteError && (
                  <div className="text-xs text-rose-400 font-medium font-mono">{deleteError}</div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDeleteConfirmation(false);
                      setTypedEmail('');
                      setDeleteError('');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-fg/[0.05] hover:bg-fg/[0.1] text-[var(--text-dim)] hover:text-[var(--text)] text-xs font-hud font-bold tracking-wider transition-colors cursor-pointer"
                  >
                    CANCEL
                  </button>
                  <button
                    type="button"
                    disabled={!canDelete || isDeleting}
                    onClick={() => setShowFinalDeleteModal(true)}
                    className="danger-solid-btn px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-hud font-bold tracking-wider transition-all disabled:opacity-55 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-md shadow-rose-600/30 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>CONFIRM DELETE</span>
                  </button>
                </div>
                {showFinalDeleteModal && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
                  >
                    <div className="w-full max-w-md rounded-3xl bg-[var(--surface)] border border-[var(--border)] p-6 shadow-2xl space-y-4 text-[var(--text)]">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-500 shrink-0">
                          <AlertTriangle className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="font-hud font-bold text-base text-[var(--text)] tracking-wide uppercase">
                            Confirm Permanent Deletion
                          </h3>
                          <p className="text-xs text-[var(--text-dim)]">This action cannot be undone.</p>
                        </div>
                      </div>
                      <div className="rounded-2xl bg-[var(--surface-2)] border border-[var(--border)] p-3.5 space-y-1.5 text-xs">
                        <div className="font-semibold text-rose-500">What will be permanently deleted:</div>
                        <ul className="list-disc pl-4 space-y-1 text-[var(--text-dim)]">
                          <li>All recorded study sessions and focus history</li>
                          <li>Seasonal Rank Points (RP) and rank progress (reset to Bronze I)</li>
                          <li>Lifetime XP, Scholar Level (reset to Lv. 1), and streaks</li>
                          <li>All focus goals and tasks</li>
                        </ul>
                      </div>
                      <div className="rounded-2xl bg-[var(--surface-2)] border border-[var(--border)] p-3.5 text-xs text-[var(--text-dim)]">
                        <span className="font-semibold text-emerald-500">Premium subscription:</span>{' '}
                        Your study.io Pro / Premium subscription and billing status will remain active.
                      </div>
                      <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--border)]">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setShowFinalDeleteModal(false)}
                          className="px-4 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] hover:bg-fg/[0.08] text-[var(--text)] text-xs font-hud font-bold tracking-wider transition-colors cursor-pointer disabled:opacity-50"
                        >
                          CANCEL
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={handleDeleteAccount}
                          className="danger-solid-btn px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-hud font-bold tracking-wider transition-all disabled:opacity-55 cursor-pointer flex items-center gap-2"
                        >
                          {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          <span>{isDeleting ? 'DELETING...' : 'DELETE EVERYTHING'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Fixed Footer */}
        <div className="p-4 sm:px-6 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-xl relative z-20 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 rounded-xl text-[var(--accent-contrast)] font-hud font-extrabold text-xs tracking-wider transition-all active:scale-[0.99] shadow-lg cursor-pointer uppercase"
            style={{ background: theme.accent }}
          >
            Done
          </button>
        </div>
      </motion.div>

      {/* Fallback Install / Add to Home Screen Instructions Modal */}
      <InstallInstructionModal
        isOpen={showInstallInstructions}
        onClose={() => setShowInstallInstructions(false)}
      />
    </div>
      )}
    </AnimatePresence>
  );
}
