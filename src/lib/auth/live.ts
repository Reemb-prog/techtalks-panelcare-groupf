/**
 * True when the app is built with the public Supabase settings, so the real sign-in is used and the S1 demo role
 * buttons are hidden. Without them (local demo, tests) the mock sign-in stays available. Safe in client code:
 * these two values are public by design. Next.js inlines NEXT_PUBLIC_* at build time, so they are read directly.
 */
export function isLiveAuthConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}
