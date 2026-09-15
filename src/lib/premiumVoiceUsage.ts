// ============================================================
// FILE: src/lib/premiumVoiceUsage.ts
// Recording-only tracker for ElevenLabs character usage per user.
// (VC2: recording. VC3 will add enforcement.)
// ============================================================

import { createClient } from "@supabase/supabase-js";

// Lazy init — avoids build-time env var errors
let _supabaseAdmin: ReturnType<typeof createClient> | null = null;
function getAdmin() {
  if (!_supabaseAdmin) {
    _supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _supabaseAdmin;
}

// Rolling 30-day window: reset counter when period_start is older than 30 days
const PERIOD_DAYS = 30;

/**
 * Records ElevenLabs character usage against a user's premium voice quota.
 * VC2: recording-only, never blocks. VC3 will add enforcement via a
 * separate checkPremiumVoiceQuota() function.
 */
export async function recordPremiumVoiceUsage(
  userId: string,
  characterCount: number
): Promise<void> {
  if (!userId || characterCount <= 0) return;

  try {
    // Read current state
    const { data, error } = await (getAdmin() as any)
      .from("user_profiles")
      .select("premium_voice_chars_used_this_month, premium_voice_period_start")
      .eq("id", userId)
      .single();

    if (error || !data) {
      console.warn(`[premium-voice] could not read profile for user ${userId}:`, error?.message);
      return;
    }

    const periodStart = new Date(data.premium_voice_period_start);
    const now = new Date();
    const daysSincePeriodStart = (now.getTime() - periodStart.getTime()) / (1000 * 60 * 60 * 24);

    // Reset counter if period is over
    const shouldReset = daysSincePeriodStart >= PERIOD_DAYS;
    const currentUsed = shouldReset ? 0 : (data.premium_voice_chars_used_this_month ?? 0);
    const newUsed = currentUsed + characterCount;

    await (getAdmin() as any)
      .from("user_profiles")
      .upsert(
        {
          id: userId,
          premium_voice_chars_used_this_month: newUsed,
          ...(shouldReset ? { premium_voice_period_start: now.toISOString() } : {}),
          updated_at: now.toISOString(),
        },
        { onConflict: "id" }
      );

    console.log(`[premium-voice] recorded ${characterCount} chars for user ${userId} (total this period: ${newUsed}${shouldReset ? ", period reset" : ""})`);
  } catch (err) {
    // Fail-open: don't block generations because of tracking errors
    console.error("[premium-voice] error recording usage:", err instanceof Error ? err.message : err);
  }
}