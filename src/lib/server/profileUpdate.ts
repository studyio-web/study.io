import 'server-only';
import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseAdmin, markAdminKeyInvalid, getFirstAdminKey } from './supabaseAdmin';
import { resolveAppAvatar } from '@/lib/avatars';
import { isAppropriateHandle, isValidHandleFormat, sanitizeHandleInput } from '@/lib/validation';

export interface ProfileUpdatePayload {
  name: string;
  username: string;
  avatar_url: string;
  daily_goal_minutes?: number;
  onboarding_done?: boolean;
  intro_completed_at?: string;
  study_mode?: string;
}

export interface ProfileUpdateResult {
  success: boolean;
  error?: string;
  profile?: Record<string, any> | null;
  timings?: {
    checksMs: number;
    upsertMs: number;
    totalMs: number;
  };
}

/**
 * Shared server-side helper to validate and upsert a scholar's profile row.
 * Works safely even when the initial profiles row was not yet created on signup.
 */
export async function applyScholarProfileUpdate(
  client: SupabaseClient,
  user: { id: string; email?: string | null },
  formData: ProfileUpdatePayload
): Promise<ProfileUpdateResult> {
  const startTotal = performance.now();
  try {
    if (!user?.id) {
      return { success: false, error: 'Session expired or not found. Please log in again.' };
    }

    let dbClient: SupabaseClient = client;
    let activeAdminKey: string | null = null;
    try {
      activeAdminKey = getFirstAdminKey();
      if (activeAdminKey) {
        dbClient = getSupabaseAdmin();
      }
    } catch {
      // Fallback to authenticated user client if service role env var is absent
    }

    const cleanName = String(formData.name || '').trim();
    const cleanHandle = sanitizeHandleInput(String(formData.username || '').replace(/^@/, ''));

    if (cleanName.length < 2) {
      return { success: false, error: 'Display name must be at least 2 characters.' };
    }

    if (!isValidHandleFormat(cleanHandle)) {
      return {
        success: false,
        error: 'Handle must be 3-24 characters, lowercase letters/numbers/dashes/underscores only.',
      };
    }

    if (!isAppropriateHandle(cleanName) || !isAppropriateHandle(cleanHandle)) {
      return {
        success: false,
        error: 'Display name or handle contains restricted or inappropriate terms.',
      };
    }

    const checksStart = performance.now();
    let [{ data: currentProfile, error: currentProfileError }, { data: existing }] = await Promise.all([
      dbClient
        .from('profiles')
        .select('username, username_updated_at, is_onboarded')
        .eq('id', user.id)
        .maybeSingle(),
      dbClient
        .from('profiles')
        .select('id')
        .eq('username', cleanHandle)
        .neq('id', user.id)
        .maybeSingle(),
    ]);

    if (
      dbClient !== client &&
      currentProfileError?.message?.toLowerCase().includes('api key')
    ) {
      if (activeAdminKey) markAdminKeyInvalid(activeAdminKey);
      dbClient = client;
      const fallbackRes = await Promise.all([
        dbClient
          .from('profiles')
          .select('username, username_updated_at, is_onboarded')
          .eq('id', user.id)
          .maybeSingle(),
        dbClient
          .from('profiles')
          .select('id')
          .eq('username', cleanHandle)
          .neq('id', user.id)
          .maybeSingle(),
      ]);
      currentProfile = fallbackRes[0].data;
      existing = fallbackRes[1].data;
    }
    const checksMs = Math.round(performance.now() - checksStart);

    const prevHandle = (currentProfile?.username || '').trim().toLowerCase();
    const isPrevPlaceholder = !prevHandle || prevHandle === 'scholar';
    const isUsernameChanging = !isPrevPlaceholder && prevHandle !== cleanHandle;

    if (isUsernameChanging && currentProfile?.username_updated_at) {
      const daysSinceUpdate =
        (Date.now() - new Date(currentProfile.username_updated_at).getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceUpdate < 30) {
        const daysLeft = Math.ceil(30 - daysSinceUpdate);
        return {
          success: false,
          error: `Cooldown active: Editable in ${daysLeft} day${daysLeft > 1 ? 's' : ''}.`,
        };
      }
    }

    if (existing && (isUsernameChanging || isPrevPlaceholder)) {
      return { success: false, error: 'Handle already claimed. Try another.' };
    }

    const resolvedAvatar = resolveAppAvatar(formData.avatar_url, cleanHandle || cleanName || user.id);
    const updatePayload: Record<string, any> = {
      id: user.id,
      name: cleanName,
      username: cleanHandle,
      avatar_url: resolvedAvatar,
      is_onboarded: true,
      onboarding_done: formData.onboarding_done ?? true,
    };

    if (typeof formData.intro_completed_at === 'string' && formData.intro_completed_at) {
      updatePayload.intro_completed_at = formData.intro_completed_at;
    }

    if (typeof formData.study_mode === 'string' && formData.study_mode) {
      updatePayload.study_mode = formData.study_mode;
    }

    if (typeof formData.daily_goal_minutes === 'number' && !isNaN(formData.daily_goal_minutes)) {
      updatePayload.daily_goal_minutes = Math.max(15, Math.round(formData.daily_goal_minutes));
    }

    if (isUsernameChanging || (isPrevPlaceholder && cleanHandle)) {
      updatePayload.username_updated_at = new Date().toISOString();
    }

    const upsertStart = performance.now();
    let { data: upserted, error: upsertError } = await dbClient
      .from('profiles')
      .upsert(updatePayload, { onConflict: 'id' })
      .select('*')
      .maybeSingle();

    // Retry with authenticated user client if service-role admin client returned an Invalid API key error
    if (
      dbClient !== client &&
      upsertError?.message?.toLowerCase().includes('api key')
    ) {
      if (activeAdminKey) markAdminKeyInvalid(activeAdminKey);
      dbClient = client;
      const retryUserClient = await dbClient
        .from('profiles')
        .upsert(updatePayload, { onConflict: 'id' })
        .select('*')
        .maybeSingle();
      upserted = retryUserClient.data;
      upsertError = retryUserClient.error;
    }

    // Retry cleanly if any optional schema column (e.g. onboarding_done / username_updated_at / daily_goal_minutes) is absent
    const isMissingColumnError = Boolean(
      upsertError &&
        (upsertError.code === '42703' ||
          upsertError.code === 'PGRST204' ||
          /Could not find the '.*' column/i.test(upsertError.message || ''))
    );
    if (isMissingColumnError) {
      const {
        onboarding_done: _o,
        username_updated_at: _u,
        daily_goal_minutes: _d,
        ...compatPayload
      } = updatePayload;
      const retry = await dbClient
        .from('profiles')
        .upsert(compatPayload, { onConflict: 'id' })
        .select('*')
        .maybeSingle();
      upserted = retry.data;
      upsertError = retry.error;
    }

    if (upsertError) {
      return { success: false, error: upsertError.message };
    }

    const upsertMs = Math.round(performance.now() - upsertStart);
    return {
      success: true,
      profile: upserted || updatePayload,
      timings: {
        checksMs,
        upsertMs,
        totalMs: Math.round(performance.now() - startTotal),
      },
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Server error while saving profile.',
    };
  }
}
