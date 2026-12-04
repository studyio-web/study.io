import { UserProfile } from '../types';

/**
 * Detects university/institutional registration codes / student roll numbers
 * (e.g., "URK26CS7129", "2021BCS012", "RA2111003010123") without flagging
 * normal user handles/names containing trailing digits like "amosbinu017" or "alex99".
 */
export function hasInstitutionalCode(value?: string | null): boolean {
  if (!value || typeof value !== 'string') return false;
  return /\b(?:[A-Za-z]{2,}\d+[A-Za-z]+[A-Za-z0-9]*|\d{2,}[A-Za-z]{2,}[A-Za-z0-9]*|[A-Za-z]{1,4}\d{6,})\b/.test(
    value.trim()
  );
}

/**
 * Checks whether a given string is a raw OAuth / Google account metadata name
 * (such as an institutional name with roll numbers like "EBIN K A URK26CS7129")
 * rather than a chosen in-app Scholar identity.
 */
export function isRawOAuthName(name?: string | null, metaFullName?: string | null): boolean {
  if (!name || typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (!trimmed) return false;

  // 1. Matches Google OAuth metadata full_name or name
  if (metaFullName && typeof metaFullName === 'string') {
    const metaClean = metaFullName.trim().toLowerCase();
    if (metaClean && trimmed.toLowerCase() === metaClean) {
      return true;
    }
    if (metaClean && metaClean.includes(trimmed.toLowerCase()) && (/\d/.test(trimmed) || trimmed.length > 5)) {
      return true;
    }
  }

  // 2. Pattern matching university/institutional registration codes / student IDs
  // e.g., "URK26CS7129", "2021BCS012", "RA2111003010123"
  if (hasInstitutionalCode(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Resolves the display name for the user in the app.
 * Guarantees that un-onboarded raw Google OAuth names (e.g. "EBIN K A URK26CS7129")
 * are hidden behind "Scholar", while preserving genuine Edit Profile names and handles
 * such as "Amos Binu" or "amosbinu017".
 */
export function resolveScholarName(user?: Partial<UserProfile> | null): string {
  if (!user) return 'Scholar';

  const isOnboarded = Boolean(user.is_onboarded);
  const rawMeta = (
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    (user as any)?.user_metadata?.display_name ||
    ''
  ).trim();

  const isDisallowedName = (val: string) =>
    hasInstitutionalCode(val) || (!isOnboarded && isRawOAuthName(val, rawMeta));

  // 1. Explicit custom in-app profile name (set via Edit Profile)
  if (user.name && user.name.trim() && !isDisallowedName(user.name)) {
    return user.name.trim();
  }

  // 2. Explicit in-app username/handle if valid (ignore uninitialized "Scholar" placeholder)
  if (
    user.username &&
    user.username.trim() &&
    user.username.trim().toLowerCase() !== 'scholar' &&
    !user.username.includes(' ') &&
    !isDisallowedName(user.username)
  ) {
    return user.username.trim();
  }

  // 3. User displayName if valid and not placeholder
  if (
    user.displayName &&
    user.displayName.trim() &&
    user.displayName !== 'Focus Scholar' &&
    user.displayName.trim().toLowerCase() !== 'scholar' &&
    !isDisallowedName(user.displayName)
  ) {
    return user.displayName.trim();
  }

  // Default in-app identity
  return 'Scholar';
}

/**
 * Resolves the handle (@username) for the user in the app.
 * Returns empty string if the current username is empty, placeholder "Scholar", or raw OAuth text.
 */
export function resolveScholarHandle(user?: Partial<UserProfile> | null): string {
  if (!user?.username || typeof user.username !== 'string') return '';
  const trimmed = user.username.trim();
  if (!trimmed || trimmed.includes(' ')) return '';
  if (trimmed.toLowerCase() === 'scholar' && !user.is_onboarded) return '';

  const rawMeta = (
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    (user as any)?.user_metadata?.display_name ||
    ''
  ).trim();

  if (hasInstitutionalCode(trimmed) || (!user.is_onboarded && isRawOAuthName(trimmed, rawMeta))) {
    return '';
  }

  return trimmed.toLowerCase();
}
