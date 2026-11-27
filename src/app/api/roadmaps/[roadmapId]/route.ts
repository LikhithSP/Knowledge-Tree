import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

interface RouteContext {
  params: Promise<{
    roadmapId: string;
  }>;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { roadmapId } = await context.params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: roadmap, error: roadmapError } = await supabase
      .from('roadmaps')
      .select('*')
      .eq('id', roadmapId)
      .single();

    if (roadmapError || !roadmap) {
      return NextResponse.json({ error: 'Roadmap not found' }, { status: 404 });
    }

    const { data: concepts, error: conceptsError } = await supabase
      .from('concepts')
      .select('*')
      .eq('roadmap_id', roadmapId);

    if (conceptsError) {
      return NextResponse.json({ error: conceptsError.message }, { status: 500 });
    }

    const conceptIds = (concepts || []).map((c) => c.id);

    const [{ data: dependencies }, { data: userProgress }] = await Promise.all([
      conceptIds.length > 0
        ? supabase
            .from('concept_dependencies')
            .select('*')
            .in('concept_id', conceptIds)
        : Promise.resolve({ data: [] }),
      conceptIds.length > 0
        ? supabase
            .from('user_progress')
            .select('*')
            .eq('user_id', user.id)
            .in('concept_id', conceptIds)
        : Promise.resolve({ data: [] }),
    ]);

    return NextResponse.json({
      roadmap,
      concepts: concepts || [],
      dependencies: dependencies || [],
      userProgress: userProgress || [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
