import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabaseServer';
import { withSupabaseAdminFallback } from '@/lib/server/supabaseAdmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PRO_STREAK_RESTORES = 2;

function isValidDateKey(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function isFutureDate(val: unknown): boolean {
  if (!val) return false;
  const ms = new Date(String(val)).getTime();
  return !isNaN(ms) && ms > Date.now();
}

function isUserPro(profile: any, subscription: any): boolean {
  if (profile) {
    if (profile.is_pro === true || profile.is_premium === true) return true;
    if (
      typeof profile.subscription_tier === 'string' &&
      profile.subscription_tier.toLowerCase() === 'pro'
    ) {
      return true;
    }
    if (
      isFutureDate(profile.pro_expires_at) ||
      isFutureDate(profile.premium_until) ||
      isFutureDate(profile.current_period_end) ||
      isFutureDate(profile.trial_ends_at)
    ) {
      return true;
    }
  }

  if (subscription) {
    if (
      isFutureDate(subscription.premium_until) ||
      isFutureDate(subscription.current_period_end) ||
      isFutureDate(subscription.trial_ends_at)
    ) {
      return true;
    }
    const subStatus = String(
      subscription.subscription_status || subscription.status || ''
    ).toLowerCase();
    if (subStatus === 'active' || subStatus === 'trialing' || subStatus === 'authenticated') {
      return true;
    }
  }

  return false;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawDates: unknown[] = Array.isArray(body?.dates) ? body.dates : [];
    const requestedDates = Array.from(new Set(rawDates.filter(isValidDateKey)));

    if (requestedDates.length === 0) {
      return NextResponse.json(
        { error: 'No valid missed dates provided to restore.' },
        { status: 400 }
      );
    }

    let user: any = null;
    let dbClient: any = null;

    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      if (token) {
        try {
          const { data: tokenData, error: adminErr } = await withSupabaseAdminFallback(async (client) => {
            const res = await client.auth.getUser(token);
            if (!res.error && res.data?.user) {
              dbClient = client;
            }
            return { data: res.data?.user ?? null, error: res.error };
          });
          if (!adminErr && tokenData) {
            user = tokenData;
          }
        } catch {
          // Fall through to anon-key scoped client
        }

        if (!user) {
          const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
          const key =
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
            process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
            process.env.SUPABASE_ANON_KEY ||
            '';
          if (url && key) {
            const tokenClient = createSupabaseClient(url, key, {
              global: { headers: { Authorization: `Bearer ${token}` } },
              auth: { persistSession: false, autoRefreshToken: false },
            });
            const { data: tokenData } = await tokenClient.auth.getUser(token);
            if (tokenData?.user) {
              user = tokenData.user;
              dbClient = tokenClient;
            }
          }
        }
      }
    }

    if (!user) {
      const cookieClient = await createClient();
      const { data: cookieData } = await cookieClient.auth.getUser();
      if (cookieData?.user) {
        user = cookieData.user;
        dbClient = cookieClient;
      }
    }

    if (!user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const fetchProfile = async (client: any) =>
      client.from('profiles').select('*').eq('id', user.id).maybeSingle();

    const fetchSubscription = async (client: any) =>
      client.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle();

    const [profileRes, subRes] = await Promise.all([
      withSupabaseAdminFallback(fetchProfile).catch(async () =>
        dbClient ? fetchProfile(dbClient) : { data: null, error: null }
      ),
      withSupabaseAdminFallback(fetchSubscription).catch(async () =>
        dbClient ? fetchSubscription(dbClient) : { data: null, error: null }
      ),
    ]);

    const profile = profileRes?.data;
    const subscription = subRes?.data;

    if (!isUserPro(profile, subscription)) {
      return NextResponse.json(
        { error: 'Streak restore is a Pro feature (includes 2 restores per month).' },
        { status: 403 }
      );
    }

    const profileRestored: string[] = Array.isArray(profile?.streak_restored_dates)
      ? profile.streak_restored_dates.filter(isValidDateKey)
      : [];
    const metaRestored: string[] = Array.isArray(user?.user_metadata?.streak_restored_dates)
      ? user.user_metadata.streak_restored_dates.filter(isValidDateKey)
      : [];
    const existingDates: string[] = Array.from(new Set([...profileRestored, ...metaRestored]));

    const now = new Date();
    const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-`;
    const usedThisMonth = existingDates.filter((d) => d.startsWith(currentMonthPrefix)).length;

    const newDatesToAdd = requestedDates.filter((d) => !existingDates.includes(d));
    const newThisMonthCount = newDatesToAdd.filter((d) => d.startsWith(currentMonthPrefix)).length;
    const mergedDates = Array.from(new Set([...existingDates, ...newDatesToAdd]));

    if (usedThisMonth + newThisMonthCount > MAX_PRO_STREAK_RESTORES) {
      const remaining = Math.max(0, MAX_PRO_STREAK_RESTORES - usedThisMonth);
      return NextResponse.json(
        {
          error: `Only ${MAX_PRO_STREAK_RESTORES} streak restores per month are included with Pro (${remaining} remaining this month).`,
          restoresRemaining: remaining,
          restoresTotal: MAX_PRO_STREAK_RESTORES,
        },
        { status: 400 }
      );
    }

    const updatePayload: Record<string, any> = {
      streak_restored_dates: mergedDates,
    };
    if (typeof body?.restoredStreak === 'number' && Number.isFinite(body.restoredStreak)) {
      updatePayload.streak_days = Math.max(0, Math.round(body.restoredStreak));
    }

    const { error: updateErr } = await withSupabaseAdminFallback(async (client) => {
      const res = await client.from('profiles').update(updatePayload).eq('id', user.id);
      if (
        res.error &&
        (res.error.code === '42703' ||
          res.error.code === 'PGRST204' ||
          res.error.message?.toLowerCase().includes('streak_restored_dates'))
      ) {
        // Column not yet migrated in DB; still update streak_days if provided
        if (updatePayload.streak_days !== undefined) {
          return client
            .from('profiles')
            .update({ streak_days: updatePayload.streak_days })
            .eq('id', user.id);
        }
        return { data: null, error: null };
      }
      return res;
    });

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    // Also persist in auth user_metadata so restored dates sync across devices even if profiles.streak_restored_dates is not migrated
    await withSupabaseAdminFallback(async (client) => {
      await client.auth.admin.updateUserById(user.id, {
        user_metadata: {
          ...(user.user_metadata || {}),
          streak_restored_dates: mergedDates,
        },
      });
      return { data: true, error: null };
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      restoredDates: mergedDates,
      restoresRemaining: Math.max(
        0,
        MAX_PRO_STREAK_RESTORES -
          mergedDates.filter((d) => d.startsWith(currentMonthPrefix)).length
      ),
      restoresTotal: MAX_PRO_STREAK_RESTORES,
    });
  } catch (err: any) {
    console.error('[API Streak Restore] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to restore streak' },
      { status: 500 }
    );
  }
}
