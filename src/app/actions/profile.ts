'use server';

import { createClient } from '@/lib/supabaseServer';
import { revalidatePath } from 'next/cache';
import { applyScholarProfileUpdate } from '@/lib/server/profileUpdate';

export async function updateScholarProfile(formData: {
  name: string;
  username: string;
  avatar_url: string;
  daily_goal_minutes: number;
}) {
  try {
    const supabase = await createClient();

    // Read user session from cookies on the server
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return { success: false, error: 'Session expired or not found. Please log in again.' };
    }

    const result = await applyScholarProfileUpdate(supabase, user, formData);
    if (!result.success) {
      return result;
    }

    revalidatePath('/', 'layout');
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Server error while saving profile.' };
  }
}
