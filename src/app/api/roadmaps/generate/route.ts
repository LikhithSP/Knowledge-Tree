import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  generateConceptContentOptimized,
  generateRoadmapPlan,
  mapWithConcurrency,
} from '@/lib/ai/deepseek';
import { validateGenerateRoadmapRequest } from '@/lib/ai/schemas';

export async function POST(request: NextRequest) {
  const requestStart = Date.now();

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const validation = validateGenerateRoadmapRequest(body);
    if (!validation.success || !validation.data) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.errors },
        { status: 400 }
      );
    }

    if (
      !process.env.DEEPSEEK_API_KEY ||
      process.env.DEEPSEEK_API_KEY === 'your_deepseek_api_key'
    ) {
      return NextResponse.json(
        { error: 'DEEPSEEK_API_KEY is not configured on the server.' },
        { status: 503 }
      );
    }

    const { topic, nodeCount, difficulty } = validation.data;
    const generateContent =
      typeof (body as Record<string, unknown>).generateContent === 'boolean'
        ? ((body as Record<string, unknown>).generateContent as boolean)
        : false;

    const planStart = Date.now();
    const plan = await generateRoadmapPlan(topic, nodeCount, difficulty);
    const planMs = Date.now() - planStart;

    const db = createAdminClient() ?? supabase;

    const { data: roadmap, error: roadmapError } = await db
      .from('roadmaps')
      .insert([
        {
          title: plan.title,
          description: plan.description,
          icon: plan.icon,
        },
      ])
      .select()
      .single();

    if (roadmapError || !roadmap) {
      return NextResponse.json(
        { error: roadmapError?.message || 'Failed to save roadmap' },
        { status: 500 }
      );
    }

    const contentStart = Date.now();
    const preparedConcepts = await mapWithConcurrency(
      plan.concepts,
      3,
      async (concept) => {
        if (!generateContent) {
          return {
            title: concept.title,
            short_description: concept.shortDescription,
            article_content: null,
            quiz: {},
            prerequisites: concept.prerequisites || [],
          };
        }
        const generated = await generateConceptContentOptimized(
          concept.title,
          concept.shortDescription
        );
        return {
          title: concept.title,
          short_description: concept.shortDescription,
          article_content: generated.article,
          quiz: generated.quiz as unknown as Record<string, unknown>,
          prerequisites: concept.prerequisites || [],
        };
      }
    );
    const contentMs = Date.now() - contentStart;

    const { data: insertedConcepts, error: conceptsError } = await db
      .from('concepts')
      .insert(
        preparedConcepts.map((c) => ({
          roadmap_id: roadmap.id,
          title: c.title,
          short_description: c.short_description,
          article_content: c.article_content,
          quiz: c.quiz,
        }))
      )
      .select();

    if (conceptsError || !insertedConcepts) {
      return NextResponse.json(
        { error: conceptsError?.message || 'Failed to save concepts' },
        { status: 500 }
      );
    }

    const titleToId = new Map(insertedConcepts.map((c) => [c.title, c.id]));
    const dependencyRows: Array<{ concept_id: string; prerequisite_id: string }> = [];

    for (const c of preparedConcepts) {
      const conceptId = titleToId.get(c.title);
      if (!conceptId) continue;
      for (const prereqTitle of c.prerequisites) {
        const prereqId = titleToId.get(prereqTitle);
        if (prereqId && prereqId !== conceptId) {
          dependencyRows.push({ concept_id: conceptId, prerequisite_id: prereqId });
        }
      }
    }

    if (dependencyRows.length > 0) {
      const { error: depError } = await db
        .from('concept_dependencies')
        .insert(dependencyRows);
      if (depError) {
        console.error('Error creating roadmap dependencies:', depError);
      }
    }

    const totalMs = Date.now() - requestStart;
    return NextResponse.json(
      {
        roadmap,
        concepts: insertedConcepts,
        dependencies: dependencyRows,
        metrics: {
          totalMs,
          planMs,
          contentMs: generateContent ? contentMs : 0,
          nodeCount: insertedConcepts.length,
          eagerContent: generateContent,
        },
      },
      {
        status: 201,
        headers: {
          'Server-Timing': `plan;dur=${planMs}, total;dur=${totalMs}`,
        },
      }
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate roadmap' },
      { status: 500 }
    );
  }
}
