'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { useStudy } from '../../context/StudyContext';
import { usePremium } from '../../context/PremiumContext';
import { X, Target, User, Loader2, Save, Plus, Dices, Lock, Sparkles, Check, Gem } from 'lucide-react';
import { ProCrown } from './ProCrown';

import { useRank } from '../../context/RankContext';
import { useDevRankPreview } from '../../lib/devRankPreview';
import { getRankTheme } from '../../lib/rankTheme';
import { getSupabase } from '../../lib/supabase';
import { toast } from 'react-hot-toast';
import { isAppropriateHandle, isValidHandleFormat, sanitizeHandleInput } from '../../lib/validation';
import { updateScholarProfile } from '../../app/actions/profile';
import { PRESET_AVATARS, VAULT_CATEGORIES, PREMIUM_AVATAR_MAP, resolveAppAvatar, resolveAvatarImage, isAppAvatar } from '@/lib/avatars';
import { resolveScholarName, resolveScholarHandle, isRawOAuthName } from '@/lib/scholarIdentity';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user?: any;
  profile?: any;
}

const differenceInDays = (d1: Date, d2: Date) => Math.floor((d1.getTime() - d2.getTime()) / (1000 * 3600 * 24));

const generateThematicIdentity = () => {
  const adjectives = ['Silent', 'Astral', 'Quantum', 'Nova', 'Apex', 'Cyber', 'Zen', 'Lucid', 'Phantom', 'Chrono', 'Arcane', 'Kinetic'];
  const nouns = ['Scholar', 'Archivist', 'Tactician', 'Monk', 'Nomad', 'Pioneer', 'Mind', 'Seeker', 'Scribe', 'Alchemist'];
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  return {
    displayName: `${adj} ${noun}`,
    baseHandle: `${adj.toLowerCase()}${noun.toLowerCase()}`,
  };
};

const getInitials = (name: string) => {
  if (!name) return 'S';
  const parts = name.trim().split(' ');
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.substring(0, 2).toUpperCase();
};

const normalizeAvatar = (val?: string | null): string => {
  if (!val) return '';
  const resolved = resolveAvatarImage(val);
  return resolved.split('?')[0];
};

export function ProfileModal({ isOpen, onClose, user: parentUser, profile }: ProfileModalProps) {
  const { user: contextUser, updateProfile, refetchProfile } = useAuth();
  const { isPremium, openPremiumModal } = usePremium();
  const user = parentUser || contextUser; // Use parentUser if provided, fallback to contextUser
  const { gamification, sessions } = useStudy();
  const { userRank: sharedRank, refetchRank } = useRank();
  const userRank = sharedRank.tier;

  const [displayName, setDisplayName] = useState(() => {
    const resolved = resolveScholarName(user);
    return resolved === 'Scholar' && !user?.is_onboarded ? '' : resolved;
  });
  const [username, setUsername] = useState(() => resolveScholarHandle(user));
  const [dailyGoalHours, setDailyGoalHours] = useState(user?.dailyGoalHours ?? 4);
  const [avatarUrl, setAvatarUrl] = useState(() => {
    const currentResolvedName = resolveScholarName(user);
    const currentResolvedHandle = resolveScholarHandle(user);
    return resolveAppAvatar(user?.avatarUrl, currentResolvedHandle || currentResolvedName || user?.id);
  });
  
  const [isSaving, setIsSaving] = useState(false);
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isGeneratingIdentity, setIsGeneratingIdentity] = useState(false);

  const generateUniqueHandle = async (baseHandle: string) => {
    const supabase = getSupabase();
    const candidates = Array.from({ length: 3 }, () => `${baseHandle}_${Math.floor(1000 + Math.random() * 9000)}`)
      .filter((c) => isAppropriateHandle(c));
    const fallback = candidates[0] || `${baseHandle}_${Math.floor(1000 + Math.random() * 9000)}`;
    if (!supabase || (typeof navigator !== 'undefined' && navigator.onLine === false)) return fallback;

    try {
      const { data } = await supabase
        .from('profiles')
        .select('username')
        .in('username', candidates);
      const taken = new Set((data || []).map((r: any) => String(r.username || '').toLowerCase()));
      return candidates.find((c) => !taken.has(c.toLowerCase())) || fallback;
    } catch {
      return fallback;
    }
  };

  const rollNewIdentity = async () => {
    setIsGeneratingIdentity(true);
    try {
      const { displayName: newName, baseHandle } = generateThematicIdentity();
      setDisplayName(newName);
      const uniqueHandle = await generateUniqueHandle(baseHandle);
      setUsername(uniqueHandle);
      setAvatarUrl(prev => prev || resolveAvatarImage(PRESET_AVATARS[0]));
    } finally {
      setIsGeneratingIdentity(false);
    }
  };

  // Sync state whenever user or modal open status changes
  useEffect(() => {
    if (isOpen) {
      const currentResolvedName = resolveScholarName(user);
      const currentResolvedHandle = resolveScholarHandle(user);
      setDisplayName(currentResolvedName === 'Scholar' && !user.is_onboarded ? '' : currentResolvedName);
      setUsername(currentResolvedHandle);
      setDailyGoalHours(user.dailyGoalHours ?? 4);
      
      const effectiveAvatarUrl = resolveAppAvatar(user.avatarUrl, currentResolvedHandle || currentResolvedName || user.id);
      setAvatarUrl(effectiveAvatarUrl);
      
      setErrorMsg('');

      const hasPlaceholderHandle = !user.username || user.username.trim().toLowerCase() === 'scholar';
      if (!user.is_onboarded && !currentResolvedHandle && hasPlaceholderHandle && currentResolvedName === 'Scholar') {
        rollNewIdentity();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, user.name, user.displayName, user.username, user.dailyGoalHours, user.avatarUrl, user.is_onboarded]);

  // Scroll lock effect for the background page when the modal is open
  useEffect(() => {
    if (isOpen) {
      const originalStyle = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalStyle || '';
      };
    }
  }, [isOpen]);

  const cleanedHandle = sanitizeHandleInput(username.replace(/^@/, ''));
  const handleIsAppropriate = cleanedHandle === '' || isAppropriateHandle(cleanedHandle);
  
  const trimmedDisplayName = displayName.trim();
  const displayNameIsAppropriate = trimmedDisplayName === '' || isAppropriateHandle(trimmedDisplayName);

  const getCooldownDays = () => {
    const timestamp = user?.username_updated_at || user?.username_changed_at;
    if (!timestamp) return 0;
    const diffDays = (Date.now() - new Date(timestamp).getTime()) / (1000 * 60 * 60 * 24);
    return diffDays < 30 ? Math.ceil(30 - diffDays) : 0;
  };
  
  const cooldownDaysLeft = getCooldownDays();
  const isCooldownActive = cooldownDaysLeft > 0;

  const handleClose = async () => {
    if (!user.is_onboarded) {
      try {
        await updateProfile({ is_onboarded: true });
      } catch (err) {
        console.error(err);
      }
    }
    onClose();
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSaving) return;
    
    if (!displayNameIsAppropriate || !handleIsAppropriate) {
      setErrorMsg("Display name or handle contains restricted or inappropriate terms.");
      return;
    }
    
    setIsSaving(true);
    setErrorMsg("");
    
    try {
      const existingHandle = resolveScholarHandle(user);
      const usernameChanged = Boolean(existingHandle) && cleanedHandle !== existingHandle;

      if (cleanedHandle !== existingHandle) {
        if (usernameChanged && isCooldownActive) {
          throw new Error(`User ID can only be changed once every 30 days. Available again in ${cooldownDaysLeft} days.`);
        }

        if (!isValidHandleFormat(cleanedHandle)) {
          throw new Error("Handle must be 3-24 characters, alphanumeric, dashes or underscores only, without consecutive special characters.");
        }

        if (!isAppropriateHandle(cleanedHandle)) {
          throw new Error("Handle contains restricted or inappropriate terms. Please choose a different identity.");
        }
      }

      const finalAvatarUrl = resolveAvatarImage(avatarUrl) || avatarUrl || '';
      const goalMinutes = Math.max(15, Math.round(Number(dailyGoalHours || 4) * 60));
      const trimmedName = displayName.trim();

      // Short-circuit immediately if no profile fields actually changed
      const currentName = (user?.name || user?.displayName || '').trim();
      const currentGoal = Number(user?.dailyGoalHours ?? 4);
      const currentAvatar = resolveAvatarImage(user?.avatarUrl || '') || user?.avatarUrl || '';
      if (
        trimmedName === currentName &&
        cleanedHandle === existingHandle &&
        finalAvatarUrl === currentAvatar &&
        Number(dailyGoalHours || 4) === currentGoal
      ) {
        onClose();
        return;
      }

      // Offline fast-path: update local state immediately without hanging on network calls
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await updateProfile({
          name: trimmedName,
          displayName: trimmedName,
          username: cleanedHandle,
          dailyGoalHours: Number(dailyGoalHours || 4),
          avatarUrl: finalAvatarUrl || undefined,
          is_onboarded: true,
          ...(usernameChanged ? { username_updated_at: new Date().toISOString() } : {}),
        });
        toast.success('Profile saved locally (offline)');
        onClose();
        return;
      }

      const payload = {
        name: trimmedName,
        username: cleanedHandle,
        avatar_url: finalAvatarUrl,
        daily_goal_minutes: goalMinutes,
      };

      let saveRes: { success: boolean; error?: string } | null = null;
      const supabase = getSupabase();

      // 1. Prefer Bearer-authenticated API route with 8s timeout (prevents hanging UI)
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (supabase) {
          const { data: sessData } = await supabase.auth.getSession();
          let token = sessData?.session?.access_token;
          if (!token) {
            const { data: refreshed } = await supabase.auth.refreshSession();
            token = refreshed?.session?.access_token;
          }
          if (token) {
            headers['Authorization'] = `Bearer ${token}`;
          }
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 8000);
        let apiRes: Response;
        try {
          apiRes = await fetch('/api/profile/update', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeoutId);
        }

        if (apiRes.status === 401 && supabase) {
          const { data: refreshed } = await supabase.auth.refreshSession();
          const newToken = refreshed?.session?.access_token;
          if (newToken) {
            const retryCtrl = new AbortController();
            const retryTid = setTimeout(() => retryCtrl.abort(), 8000);
            try {
              apiRes = await fetch('/api/profile/update', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${newToken}`,
                },
                body: JSON.stringify(payload),
                signal: retryCtrl.signal,
              });
            } finally {
              clearTimeout(retryTid);
            }
          }
        }

        const apiJson = await apiRes.json().catch(() => null);
        if (apiJson && (apiRes.ok || typeof apiJson.error === 'string')) {
          saveRes = apiJson;
        }
      } catch {
        // Fallback to Server Action below
      }

      // 2. Fallback to Next.js Server Action if API fetch failed due to network/routing
      if (!saveRes) {
        saveRes = await updateScholarProfile(payload);
      }

      if (!saveRes.success) {
        throw new Error(saveRes.error || "Failed to save profile.");
      }

      // Refresh profile & rank contexts immediately without redundant remote write
      updateProfile({
        name: trimmedName,
        displayName: trimmedName,
        username: cleanedHandle,
        dailyGoalHours: Number(dailyGoalHours || 4),
        avatarUrl: finalAvatarUrl || undefined,
        is_onboarded: true,
        onboarding_done: true,
        ...(usernameChanged ? { username_updated_at: new Date().toISOString() } : {}),
      }, { skipRemoteWrite: true });
      void refetchProfile(true).catch(() => {});
      void refetchRank().catch(() => {});
      toast.success('Profile updated!');
      onClose(); // Only close AFTER successful write
    } catch (err: any) {
      console.error("Failed to update profile:", err);
      setErrorMsg(err.message || "Failed to save profile");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-no-swipe="true"
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-hidden pointer-events-auto touch-pan-y"
          style={{ touchAction: 'pan-y' }}
        >
          {/* Backdrop Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/80"
            aria-hidden="true"
          />

          {/* Spring-based Scaling Modal */}
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ type: "spring", damping: 25, stiffness: 300 }}
            data-no-swipe="true"
            className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-md my-auto max-h-[90vh] overflow-y-auto overflow-x-hidden shadow-2xl relative z-10 touch-pan-y"
            style={{ touchAction: 'pan-y' }}
          >
            {/* Header */}
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-[var(--border)] shrink-0 bg-[var(--surface)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0 shadow-[0_0_15px_rgba(6,182,212,0.15)]">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-lg text-white leading-tight uppercase tracking-wider">
                {!user.is_onboarded ? "// WELCOME SCHOLAR" : "Edit Profile"}
              </h3>
              <p className="text-xs text-neutral-400 font-mono tracking-tight mt-0.5">
                {!user.is_onboarded ? "Set your identity" : "Customize your identity & targets"}
              </p>
            </div>
          </div>
          <button
            onClick={handleClose}
            className="p-2 text-neutral-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Compact Top Header with Avatar Picker */}
          <div className="flex flex-col gap-3 bg-[var(--surface-2)] border border-[var(--border)] p-4 rounded-xl">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setIsVaultOpen(true)}
                className="relative group cursor-pointer shrink-0 rounded-full w-16 h-16 overflow-hidden flex items-center justify-center border-2 border-amber-500/80 shadow-lg shadow-amber-500/10 transition-transform hover:scale-105"
                title="Change Avatar"
                aria-label="Change Avatar"
              >
                {avatarUrl && isAppAvatar(avatarUrl) ? (
                  <img
                    src={resolveAvatarImage(avatarUrl)}
                    alt="Selected Avatar"
                    className="w-full h-full object-cover rounded-full"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-full rounded-full bg-gradient-to-br from-violet-600 to-indigo-700 flex items-center justify-center font-bold text-lg text-white">
                    {getInitials(displayName || resolveScholarName(user))}
                  </div>
                )}
                <div className="absolute inset-0 bg-black/60 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <Sparkles className="w-5 h-5 text-amber-400" />
                </div>
              </button>
              <div className="min-w-0">
                <div className="font-bold text-base text-white truncate">{displayName || resolveScholarName(user)}</div>
                <div className="text-sm text-neutral-400 font-mono truncate mt-0.5">@{cleanedHandle || resolveScholarHandle(user) || 'handle'}</div>
                
                <div className="mt-2 inline-flex items-center gap-1.5 px-2 py-0.5 rounded border bg-[var(--surface)]" style={{ borderColor: getRankTheme(userRank.tier).accent, color: getRankTheme(userRank.tier).accent }}>
                  <span className="text-[10px] font-black uppercase tracking-wider">
                    {userRank.name.toUpperCase()}
                  </span>
                </div>
              </div>
            </div>
            
            {/* Presets Row - Perfectly fits all 6 presets + vault trigger without horizontal overflow or swiping */}
            <div className="pt-2 mt-2 border-t border-white/5 pb-1 w-full overflow-hidden" data-no-swipe="true">
              <div className="flex items-center justify-between w-full p-1.5 sm:p-2 bg-[var(--bg)] border border-[var(--border)] rounded-xl overflow-hidden">
                {PRESET_AVATARS.map((url, i) => {
                  const resolvedPreset = resolveAvatarImage(url);
                  const isActive = normalizeAvatar(avatarUrl) === normalizeAvatar(url);
                  return (
                    <button
                      type="button"
                      key={i}
                      onClick={() => setAvatarUrl(resolvedPreset)}
                      className={`relative w-8 h-8 sm:w-10 sm:h-10 rounded-lg flex items-center justify-center overflow-hidden transition-all shrink-0 cursor-pointer ${
                        isActive
                          ? 'ring-2 ring-amber-500 scale-105 z-10 shadow-[0_0_15px_rgba(245,158,11,0.3)]'
                          : 'border border-white/10 opacity-70 hover:opacity-100 hover:scale-105 hover:border-amber-500/50 hover:bg-amber-500/10'
                      }`}
                    >
                      <img src={resolvedPreset} alt={`Preset ${i}`} loading="lazy" className="w-full h-full object-cover" />
                    </button>
                  );
                })}
                
                {/* Vault Trigger */}
                <button
                  type="button"
                  onClick={() => setIsVaultOpen(true)}
                  className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl border border-dashed border-white/20 bg-[var(--surface)] flex items-center justify-center text-zinc-400 hover:text-amber-400 hover:border-amber-400/50 hover:bg-amber-500/[0.05] transition-all cursor-pointer shrink-0"
                  title="More Avatars"
                >
                  <Plus className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              </div>
            </div>
          </div>

          <form onSubmit={handleSave} className="space-y-5">
            {/* Display Name */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-[11px] font-mono uppercase tracking-widest text-neutral-400 font-semibold block">
                  Display Name
                </label>
                {!user.is_onboarded && (
                  <button
                    type="button"
                    onClick={rollNewIdentity}
                    disabled={isGeneratingIdentity}
                    className="text-[10px] flex items-center gap-1 font-mono uppercase text-amber-400 hover:text-amber-300 transition-colors cursor-pointer"
                  >
                    <Dices className={`w-3 h-3 ${isGeneratingIdentity ? 'animate-spin' : ''}`} />
                    Shuffle Identity
                  </button>
                )}
              </div>
              <input
                type="text"
                required
                maxLength={30}
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                className={`w-full bg-[var(--surface-2)] border rounded-lg px-4 py-3 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:ring-1 transition-all font-mono shadow-[inset_0_2px_4px_rgba(0,0,0,0.2)] ${
                  !displayNameIsAppropriate
                    ? 'border-amber-500/80 focus:border-amber-500 focus:ring-amber-500'
                    : 'border-[var(--border)] focus:border-cyan-500/80 focus:ring-cyan-500/80'
                }`}
              />
              {!displayNameIsAppropriate && (
                <div className="mt-1.5 text-[10px] font-mono text-amber-500">
                  Display name contains restricted or inappropriate terms. Please choose a different identity.
                </div>
              )}
            </div>

            {/* Handle */}
            <div>
              <label className="text-[11px] font-mono uppercase tracking-widest text-neutral-400 font-semibold mb-2 block">
                User ID / Handle
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-4 text-neutral-500 font-mono select-none pr-1">@</span>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={username}
                  disabled={isCooldownActive}
                  onChange={(e) => setUsername(sanitizeHandleInput(e.target.value.replace(/^@/, '')))}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-lg pl-9 pr-4 py-3 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-cyan-500/80 focus:ring-1 focus:ring-cyan-500/80 transition-all font-mono disabled:opacity-50 disabled:cursor-not-allowed shadow-[inset_0_2px_4px_rgba(0,0,0,0.2)]"
                />
              </div>
              <div className="mt-1.5 text-[10px] font-mono">
                {!handleIsAppropriate ? (
                  <span className="text-amber-500">Handle contains restricted or inappropriate terms. Please choose a different identity.</span>
                ) : isCooldownActive ? (
                  <span className="text-amber-400">Cooldown active: Editable in {cooldownDaysLeft} day{cooldownDaysLeft > 1 ? 's' : ''}</span>
                ) : (
                  <span className="text-neutral-500">Can only be changed once every 30 days.</span>
                )}
              </div>
            </div>

            {errorMsg && (
              <div className="text-[11px] text-amber-500 font-mono mt-2 bg-amber-500/10 border border-amber-500/20 p-2 rounded">
                {errorMsg}
              </div>
            )}

            {/* Actions */}
            <div className="pt-4 flex gap-3 border-t border-white/5">
              <button
                type="button"
                onClick={handleClose}
                disabled={isSaving}
                className="flex-1 py-3 px-4 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] hover:bg-white/[0.08] text-neutral-200 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || displayName.trim().length < 2 || cleanedHandle.length < 3 || (Boolean(resolveScholarHandle(user)) && cleanedHandle !== resolveScholarHandle(user) && isCooldownActive) || !handleIsAppropriate || !displayNameIsAppropriate}
                className="flex-1 py-3 px-4 rounded-lg bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-black text-xs font-bold uppercase tracking-wider transition-all shadow-[0_0_20px_rgba(245,158,11,0.2)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> SAVING...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" /> {!user.is_onboarded ? "SAVE IDENTITY" : "SAVE PROFILE"}
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </motion.div>
      
      {/* Avatar Vault Modal */}
      <AnimatePresence>
        {isVaultOpen && (
          <div
            role="dialog"
            aria-modal="true"
            data-no-swipe="true"
            onTouchStart={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
            onTouchEnd={(e) => e.stopPropagation()}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 overflow-hidden pointer-events-auto touch-pan-y"
            style={{ touchAction: 'pan-y' }}
          >
            {/* Vault Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeInOut" }}
              onClick={() => setIsVaultOpen(false)}
              className="fixed inset-0 bg-black/80"
              aria-hidden="true"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              data-no-swipe="true"
              className="bg-[var(--surface)] border border-amber-500/20 rounded-2xl w-full max-w-xl my-auto max-h-[85vh] overflow-y-auto overflow-x-hidden shadow-2xl relative flex flex-col z-10 touch-pan-y"
              style={{ touchAction: 'pan-y' }}
            >
            {/* Vault Header */}
            <div className="flex items-center justify-between px-6 py-5 border-b border-[var(--border)] shrink-0 bg-[var(--surface)]">
              <div>
                <h3 className="font-bold text-lg text-white leading-tight uppercase tracking-wider">
                  CHOOSE SCHOLAR AVATAR
                </h3>
                <p className="text-xs text-neutral-400 font-mono tracking-tight mt-1">
                  Select an avatar that matches your study persona.
                </p>
              </div>
              <button
                onClick={() => setIsVaultOpen(false)}
                className="p-2 text-neutral-400 hover:text-amber-400 rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            {/* Vault Content */}
            <div className="p-6 overflow-y-auto space-y-8 scrollbar-thin scrollbar-thumb-white/10">
              {/* Preset & Premium Categories */}
              <div className="space-y-6">
                {VAULT_CATEGORIES.map((category, idx) => {
                  const isCatPremium = !!category.isPremium;
                  return (
                    <div key={idx} className="space-y-3">
                      {isCatPremium ? (
                        <div className="space-y-3">
                          <style>{`
                            @keyframes legendary-border-shimmer {
                              0%, 100% { border-color: rgba(245, 158, 11, 0.4); }
                              50% { border-color: rgba(253, 230, 138, 0.85); box-shadow: 0 0 10px rgba(245, 158, 11, 0.25); }
                            }
                            @keyframes premium-shine-sweep {
                              0% { transform: translateX(-160%) rotate(35deg); opacity: 0; }
                              30% { opacity: 0.6; }
                              100% { transform: translateX(260%) rotate(35deg); opacity: 0; }
                            }
                            @media (prefers-reduced-motion: no-preference) {
                              .anim-legendary-shimmer {
                                animation: legendary-border-shimmer 8s ease-in-out infinite;
                              }
                              .group:hover .anim-shine-sweep {
                                animation: premium-shine-sweep 1.2s ease-out 1 forwards;
                              }
                            }
                          `}</style>

                          {/* Upgraded Premium Section Header */}
                          <div className="flex items-center justify-between pl-1 pb-1">
                            <div>
                              <div className="flex items-center gap-2">
                                <ProCrown size={15} variant="gold" />
                                <h4 className="text-[11px] font-mono font-bold uppercase tracking-widest text-amber-400">
                                  {category.name}
                                </h4>
                              </div>
                              <p className="text-[10px] text-slate-400 font-mono pl-5.5 mt-0.5">
                                12 exclusive collectible portraits
                              </p>
                            </div>
                          </div>

                          {/* 12 Premium Collectibles Grid */}
                          <div className="grid grid-cols-4 sm:grid-cols-6 gap-3">
                            {category.avatars.map((url, i) => {
                              const meta = PREMIUM_AVATAR_MAP[url] || {
                                name: `Elite Scholar #${i + 1}`,
                                rarity: i < 6 ? 'Epic' : 'Legendary',
                                image: url,
                                signatureColor: i < 6 ? '#A855F7' : '#F59E0B',
                                glowColor: i < 6 ? 'rgba(168, 85, 247, 0.45)' : 'rgba(245, 158, 11, 0.45)',
                                borderColor: i < 6 ? '#C084FC' : '#FDE68A',
                              };
                              const isEpic = meta.rarity === 'Epic';
                              const resolvedTarget = meta.image || resolveAvatarImage(url);
                              const isActive = normalizeAvatar(avatarUrl) === normalizeAvatar(resolvedTarget);
                              const isLocked = !isPremium;

                              return (
                                <button
                                  type="button"
                                  key={i}
                                  aria-label={`${meta.name} avatar, ${meta.rarity}`}
                                  onClick={() => {
                                    if (isLocked) {
                                      toast.error('Study.io Pro unlocks this exclusive avatar! ✨');
                                      openPremiumModal();
                                      return;
                                    }
                                    setAvatarUrl(resolvedTarget);
                                    setIsVaultOpen(false);
                                  }}
                                  className={`group aspect-square rounded-xl flex items-center justify-center overflow-hidden cursor-pointer relative transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 hover:-translate-y-[2px] ${
                                    isActive
                                      ? isEpic
                                        ? 'ring-2 ring-purple-400 border-[1.5px] border-purple-400 shadow-[0_0_18px_rgba(192,132,252,0.5)] scale-105 z-10'
                                        : 'ring-2 ring-amber-400 border-[1.5px] border-amber-400 shadow-[0_0_18px_rgba(245,158,11,0.5)] scale-105 z-10'
                                      : isEpic
                                      ? 'border-[1.5px] border-purple-500/40 hover:border-purple-400/80 hover:shadow-[0_6px_20px_rgba(168,85,247,0.35)]'
                                      : 'border-[1.5px] border-amber-400/40 hover:border-amber-300/80 hover:shadow-[0_6px_20px_rgba(245,158,11,0.35)] anim-legendary-shimmer'
                                  }`}
                                  style={{
                                    background: `radial-gradient(circle at 50% 30%, ${meta.glowColor} 0%, rgba(13, 17, 26, 0.95) 75%)`,
                                    boxShadow: `inset 0 0 12px ${meta.glowColor}`,
                                  }}
                                >
                                  {/* Avatar Image (512x512 Transparent PNG) */}
                                  <img
                                    src={meta.image}
                                    alt={`${meta.name} avatar`}
                                    loading="lazy"
                                    className="w-full h-full object-cover p-1 transition-transform duration-300 group-hover:scale-105"
                                  />

                                  {/* Top Right Refined Gem or Crown Icon in Rarity Color */}
                                  <div
                                    className={`absolute top-1.5 right-1.5 z-20 pointer-events-none ${
                                      isEpic
                                        ? 'text-purple-300 drop-shadow-[0_0_6px_rgba(192,132,252,0.8)]'
                                        : 'text-amber-300 drop-shadow-[0_0_6px_rgba(245,158,11,0.8)]'
                                    }`}
                                    title={`${meta.rarity} Collectible`}
                                  >
                                    {isEpic ? (
                                      <Gem className="w-3.5 h-3.5" />
                                    ) : (
                                      <ProCrown size={14} variant="gold" />
                                    )}
                                  </div>

                                  {/* Selected Check Badge */}
                                  {isActive && (
                                    <div className="absolute top-1.5 left-1.5 w-4 h-4 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shadow-md z-20">
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                    </div>
                                  )}

                                  {/* Locked State: Frosted pill at bottom reading "PRO" (Art remains fully visible!) */}
                                  {isLocked && (
                                    <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-black/70 backdrop-blur-md border border-amber-400/30 text-amber-300 text-[9px] font-hud font-bold tracking-wider uppercase flex items-center gap-1 shadow-lg pointer-events-none z-20">
                                      <Lock className="w-2.5 h-2.5 text-amber-400" />
                                      <span>PRO</span>
                                    </div>
                                  )}

                                  {/* Hover Diagonal Shine Sweep */}
                                  <div
                                    aria-hidden="true"
                                    className="absolute inset-0 pointer-events-none overflow-hidden rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                                  >
                                    <div
                                      className="w-[45%] h-[220%] -top-1/2 absolute bg-gradient-to-r from-transparent via-white/25 to-transparent anim-shine-sweep"
                                      style={{
                                        transform: 'translateX(-160%) rotate(35deg)',
                                      }}
                                    />
                                  </div>

                                  {/* Tooltip on Hover */}
                                  <div className="absolute -top-7 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-30 px-2 py-0.5 rounded-md bg-[#0a0d14]/95 border border-white/15 text-[10px] font-hud font-semibold text-white whitespace-nowrap shadow-xl">
                                    <span className={isEpic ? 'text-purple-300' : 'text-amber-300'}>
                                      {meta.name}
                                    </span>
                                    <span className="text-slate-400 ml-1">· {meta.rarity}</span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between pl-1">
                            <h4 className="text-[11px] font-mono font-bold uppercase tracking-widest text-neutral-500">
                              {category.name}
                            </h4>
                          </div>

                          <div className="grid grid-cols-4 sm:grid-cols-6 gap-3">
                            {category.avatars.map((url, i) => {
                              const resolvedUrl = resolveAvatarImage(url);
                              const isActive = normalizeAvatar(avatarUrl) === normalizeAvatar(resolvedUrl);
                              return (
                                <button
                                  type="button"
                                  key={i}
                                  onClick={() => {
                                    setAvatarUrl(resolvedUrl);
                                    setIsVaultOpen(false);
                                  }}
                                  className={`aspect-square rounded-xl flex items-center justify-center overflow-hidden transition-all cursor-pointer relative border ${
                                    isActive
                                      ? 'ring-2 ring-amber-500 border-amber-500 shadow-[0_0_20px_rgba(245,158,11,0.3)] scale-105 z-10'
                                      : 'border-white/10 bg-white/[0.03] hover:scale-105 hover:border-amber-500/50 hover:bg-amber-500/10'
                                  }`}
                                >
                                  <img src={resolvedUrl} alt={`Vault ${idx}-${i}`} loading="lazy" className="w-full h-full object-cover" />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              
            </div>
          </motion.div>
        </div>
      )}
      </AnimatePresence>
    </div>
      )}
    </AnimatePresence>
  );
}

export { ProfileModal as EditProfileModal };

