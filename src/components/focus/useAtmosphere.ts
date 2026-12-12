'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { soundFx, AmbientSoundType } from '../../lib/audio';
import { usePremium } from '../../context/PremiumContext';

export type AtmosphereSoundId = AmbientSoundType | 'none';

export interface AtmosphereOption {
  id: AtmosphereSoundId;
  label: string;
  description: string;
  category: 'nature' | 'noise' | 'music' | 'silent';
  isPro?: boolean;
}

export const ATMOSPHERE_OPTIONS: AtmosphereOption[] = [
  { id: 'none', label: 'Silent', description: 'Pure quiet focus', category: 'silent' },
  { id: 'rain', label: 'Gentle Rain', description: 'Calming rainfall on rooftop', category: 'nature' },
  { id: 'campfire', label: 'Fireplace', description: 'Warm crackling hearth flame', category: 'nature' },
  { id: 'calmnoise', label: 'Calm Music', description: 'Peaceful ambient meditation music', category: 'music' },
  { id: 'starlitpiano', label: 'Starlit Piano', description: 'Warm reflective acoustic piano & soft pads', category: 'music' },
  { id: 'zensanctuary', label: 'Zen Sanctuary', description: 'Singing bowl resonance & ethereal harp', category: 'music' },
  { id: 'brownnoise', label: 'Brown Noise', description: 'Deep low-frequency rumble', category: 'noise', isPro: true },
  { id: 'pinknoise', label: 'Pink Noise', description: 'Balanced soothing static', category: 'noise', isPro: true },
  { id: 'whitenoise', label: 'White Noise', description: 'Crisp masking frequency', category: 'noise' },
];

export function getAtmosphereOption(id: AtmosphereSoundId): AtmosphereOption {
  if (id === 'waves' || id === 'lofi') {
    return ATMOSPHERE_OPTIONS.find((opt) => opt.id === 'calmnoise') || ATMOSPHERE_OPTIONS[0];
  }
  return ATMOSPHERE_OPTIONS.find((opt) => opt.id === id) || ATMOSPHERE_OPTIONS[0];
}

const STORAGE_SOUND_KEY = 'studyio-atmosphere-sound';
const STORAGE_VOLUME_KEY = 'studyio-atmosphere-volume';
const STORAGE_EVENT = 'studyio-atmosphere-update';
const DEFAULT_VOLUME = 0.5;

function subscribeStorage(callback: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  window.addEventListener(STORAGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(STORAGE_EVENT, callback);
  };
}

function notifyStorageChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(STORAGE_EVENT));
  }
}

function getSavedSoundSnapshot(): AtmosphereSoundId {
  if (typeof window === 'undefined') return 'none';
  try {
    let saved = localStorage.getItem(STORAGE_SOUND_KEY) as AtmosphereSoundId | null;
    if (saved === 'waves' || saved === 'lofi') {
      saved = 'calmnoise';
      try { localStorage.setItem(STORAGE_SOUND_KEY, 'calmnoise'); } catch {}
    }
    if (saved && (saved === 'none' || ATMOSPHERE_OPTIONS.some((o) => o.id === saved))) {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'none';
}

function getServerSoundSnapshot(): AtmosphereSoundId {
  return 'none';
}

function getVolumeSnapshot(): number {
  if (typeof window === 'undefined') return DEFAULT_VOLUME;
  try {
    const saved = localStorage.getItem(STORAGE_VOLUME_KEY);
    if (saved !== null) {
      const parsed = parseFloat(saved);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_VOLUME;
}

function getServerVolumeSnapshot(): number {
  return DEFAULT_VOLUME;
}

function subscribeLoading(callback: () => void) {
  return soundFx.onAmbientLoadingChange(() => {
    callback();
  });
}

function getIsLoadingSnapshot(): boolean {
  return soundFx.getAmbientLoadingState().isLoading;
}

function getServerIsLoadingSnapshot(): boolean {
  return false;
}

function getLoadingTypeSnapshot(): AmbientSoundType | null {
  return soundFx.getAmbientLoadingState().type;
}

function getServerLoadingTypeSnapshot(): null {
  return null;
}

export function useAtmosphere() {
  const { isPremium, openPremiumModal } = usePremium();
  const currentSound = useSyncExternalStore(
    subscribeStorage,
    getSavedSoundSnapshot,
    getServerSoundSnapshot
  );

  useEffect(() => {
    if (!isPremium && (currentSound === 'brownnoise' || currentSound === 'pinknoise')) {
      soundFx.stopAmbient();
      try {
        localStorage.setItem(STORAGE_SOUND_KEY, 'none');
        notifyStorageChange();
      } catch {}
    }
  }, [isPremium, currentSound]);

  const currentVolume = useSyncExternalStore(
    subscribeStorage,
    getVolumeSnapshot,
    getServerVolumeSnapshot
  );

  const isLoading = useSyncExternalStore(
    subscribeLoading,
    getIsLoadingSnapshot,
    getServerIsLoadingSnapshot
  );

  const loadingSound = useSyncExternalStore(
    subscribeLoading,
    getLoadingTypeSnapshot,
    getServerLoadingTypeSnapshot
  );

  const selectAtmosphere = useCallback((type: AtmosphereSoundId) => {
    if (!isPremium && (type === 'brownnoise' || type === 'pinknoise')) {
      openPremiumModal();
      return;
    }

    try {
      localStorage.setItem(STORAGE_SOUND_KEY, type);
      notifyStorageChange();
    } catch {
      // ignore
    }

    if (type === 'none') {
      soundFx.stopAmbient();
    } else {
      const vol = getVolumeSnapshot();
      soundFx.startAmbient(type, vol);
    }
  }, [isPremium, openPremiumModal]);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    try {
      localStorage.setItem(STORAGE_VOLUME_KEY, String(clamped));
      notifyStorageChange();
    } catch {
      // ignore
    }
    soundFx.setAmbientVolume(clamped);
  }, []);

  // Proactively pre-cache studio atmosphere sounds and noise tracks
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = getSavedSoundSnapshot();
    if (saved && saved !== 'none') {
      soundFx.preloadAmbient(saved as AmbientSoundType);
    }
    // Preload brown, pink, and white noise studio recordings into local cache
    soundFx.preloadAmbient('brownnoise');
    soundFx.preloadAmbient('pinknoise');
    soundFx.preloadAmbient('whitenoise');

    // Pre-cache remaining atmosphere files on background idle
    const timer = setTimeout(() => {
      soundFx.preloadAllAmbient();
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  const preloadAll = useCallback(() => {
    soundFx.preloadAllAmbient();
  }, []);

  return {
    ambientSound: currentSound,
    ambientVolume: currentVolume,
    isLoading,
    loadingSound,
    selectAtmosphere,
    setVolume,
    preloadAll,
    options: ATMOSPHERE_OPTIONS,
    activeOption: getAtmosphereOption(currentSound),
  };
}
