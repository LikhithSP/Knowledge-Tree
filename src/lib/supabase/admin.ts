import { createClient as createSupabaseClient, SupabaseClient } from '@supabase/supabase-js';
import { Database } from '@/types/database.types';

/**
 * Create a Supabase service-role client when SUPABASE_SERVICE_ROLE_KEY is configured.
 * Returns null if not configured so callers can fall back to the authenticated user client.
 */
export function createAdminClient(): SupabaseClient<Database> | null {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (
    !supabaseUrl ||
    !serviceKey ||
    supabaseUrl === 'your_supabase_project_url' ||
    serviceKey === 'your_supabase_service_role_key'
  ) {
    return null;
  }

  return createSupabaseClient<Database>(supabaseUrl, serviceKey);
}
