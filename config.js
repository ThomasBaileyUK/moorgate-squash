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

  courts: ['Court 1', 'Court 2', 'Court 3'],
  defaultDuration: 45,
};

export const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;
