import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./constant";

let client: SupabaseClient | null = null;

/**
 * Server-side Supabase client using the secret key (bypasses RLS). Backend only; never expose it to the app.
 * The key is read from env and never logged.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!client) {
    client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}
