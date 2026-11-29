export interface AccessibilityBlockerPluginInterface {
  enable(): Promise<{ enabled: boolean }>;
  disable(): Promise<{ enabled: boolean }>;
  isEnabled(): Promise<{ enabled: boolean }>;
  isServiceEnabled(): Promise<{ isServiceEnabled: boolean; isRunning: boolean }>;
  openSettings(): Promise<{ success: boolean }>;
}

let mockBlockerActive = false;

/**
 * Accessibility Blocker fallback interface.
 * The Android Accessibility Service has been decommissioned to comply with Google Play Protect guidelines.
 * Strict Mode app blocking is enforced via Usage Access (PACKAGE_USAGE_STATS) + Display Over Apps (SYSTEM_ALERT_WINDOW),
 * and Ultra Strict Mode uninstall protection is enforced via Device Admin (BIND_DEVICE_ADMIN).
 */
export const AccessibilityBlocker = {
  async enable(): Promise<boolean> {
    mockBlockerActive = true;
    return true;
  },

  async disable(): Promise<boolean> {
    mockBlockerActive = false;
    return false;
  },

  async isEnabled(): Promise<boolean> {
    return mockBlockerActive;
  },

  async isServiceEnabled(): Promise<boolean> {
    return false;
  },

  async openSettings(): Promise<boolean> {
    return true;
  },
};

export const STORAGE_KEY_SHORTS_REELS_BLOCK = 'studyio_block_shorts_reels';
export const REELS_BLOCKER_TOAST_ID = 'reels-shorts-blocker-toast';

export function loadBlockShortsReelsEnabled(): boolean {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(STORAGE_KEY_SHORTS_REELS_BLOCK) === 'true';
  } catch {
    return false;
  }
}

export function saveBlockShortsReelsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_SHORTS_REELS_BLOCK, String(enabled));
  } catch {
    // ignore
  }
}
