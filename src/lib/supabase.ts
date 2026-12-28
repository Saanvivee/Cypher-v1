import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? "";
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? "";

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    supabaseUrl.startsWith("http") &&
    !supabaseUrl.includes("your-project") &&
    !supabaseAnonKey.includes("your-anon-key")
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export const edgeFunctionUrl = (fn: string) =>
  `${supabaseUrl}/functions/v1/${fn}`;

export async function callEdgeFunction<T>(
  fn: string,
  body: unknown
): Promise<T> {
  if (!isSupabaseConfigured) {
    throw new Error("Supabase is not configured");
  }
  const res = await fetch(edgeFunctionUrl(fn), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${supabaseAnonKey}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Edge function ${fn} failed: ${err}`);
  }
  return res.json() as Promise<T>;
}
