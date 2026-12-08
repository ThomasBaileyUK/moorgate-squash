// ---------------------------------------------------------------------
// App settings. Fill in SUPABASE_URL and SUPABASE_ANON_KEY to go live
// (Supabase > Project Settings > API). Leave them empty to run in demo
// mode, where everything is stored only in this browser.
// ---------------------------------------------------------------------

export const CONFIG = {
  SUPABASE_URL: 'https://bvydtnksemyndwlhvjuh.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_YrVhiBmsE0_ucZBJwj-q0g_ePKZgt_k',

  appName: 'Moorgate Squash',
  clubName: 'Virgin Active Moorgate',
  timeZone: 'Europe/London',

  // Court booking link. {date} is replaced with YYYY-MM-DD.
  bookingUrl: 'https://virginactive.exerp.site/resource-booking?center=59&date={date}&activityId=65001',

  // Public key for push notifications (safe to share; the private key lives in Supabase secrets).
  VAPID_PUBLIC_KEY: 'BLc_HFskcaGMGaupRwmuRc427qAYe2_glmCtwjxQJZhvABvG6r3E-b2C9kL8YBhHZkiEVtbVgzb5G5SZtnyZdI4',

  courts: ['Court 1', 'Court 2', 'Court 3'],
  defaultDuration: 45,
};

export const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;
