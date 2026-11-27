import { NextResponse } from 'next/server';
import { conceptContentCache } from '@/lib/ai/cache';
import { DEFAULT_DEEPSEEK_MODEL } from '@/lib/ai/deepseek';

export async function GET() {
  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      process.env.NEXT_PUBLIC_SUPABASE_URL !== 'your_supabase_project_url'
  );
  const deepseekConfigured = Boolean(
    process.env.DEEPSEEK_API_KEY &&
      process.env.DEEPSEEK_API_KEY !== 'your_deepseek_api_key'
  );

  return NextResponse.json({
    status: 'ok',
    supabaseConfigured,
    deepseekConfigured,
    deepseekModel: DEFAULT_DEEPSEEK_MODEL,
    cacheEntries: conceptContentCache.size(),
  });
}
