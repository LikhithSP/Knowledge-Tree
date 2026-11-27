import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const [{ data: roadmaps, error: roadmapsError }, { data: concepts }, { data: progress }] =
      await Promise.all([
        supabase
          .from('roadmaps')
          .select('*')
          .order('created_at', { ascending: true }),
        supabase.from('concepts').select('id, roadmap_id'),
        supabase
          .from('user_progress')
          .select('concept_id')
          .eq('user_id', user.id),
      ]);

    if (roadmapsError) {
      return NextResponse.json({ error: roadmapsError.message }, { status: 500 });
    }

    const completedSet = new Set((progress || []).map((p) => p.concept_id));
    const countsByRoadmap = new Map<string, { totalNodes: number; completedNodes: number }>();

    for (const concept of concepts || []) {
      const current = countsByRoadmap.get(concept.roadmap_id) ?? {
        totalNodes: 0,
        completedNodes: 0,
      };
      current.totalNodes += 1;
      if (completedSet.has(concept.id)) {
        current.completedNodes += 1;
      }
      countsByRoadmap.set(concept.roadmap_id, current);
    }

    const enriched = (roadmaps || []).map((roadmap) => {
      const counts = countsByRoadmap.get(roadmap.id) ?? {
        totalNodes: 0,
        completedNodes: 0,
      };
      return {
        ...roadmap,
        ...counts,
      };
    });

    return NextResponse.json({
      roadmaps: enriched,
      totalRoadmaps: enriched.length,
      totalNodes: (concepts || []).length,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
