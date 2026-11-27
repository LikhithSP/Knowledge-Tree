import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  generateConceptContentOptimized,
  streamConceptContentOptimized,
} from '@/lib/ai/deepseek';
import {
  parseAndValidateQuiz,
  sanitizeAndValidateArticle,
  validateGenerateConceptRequest,
} from '@/lib/ai/schemas';
import { Quiz } from '@/types/database.types';

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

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

    const validation = validateGenerateConceptRequest(body);
    if (!validation.success || !validation.data) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.errors },
        { status: 400 }
      );
    }

    const { conceptId, forceRefresh } = validation.data;
    let { title, description } = validation.data;
    const wantsStream =
      validation.data.stream ||
      request.headers.get('accept')?.includes('text/event-stream');

    const db = createAdminClient() ?? supabase;

    // 1. Database cache lookup when conceptId is provided
    if (conceptId) {
      const { data: existing, error: fetchError } = await db
        .from('concepts')
        .select('id, title, short_description, article_content, quiz')
        .eq('id', conceptId)
        .single();

      if (fetchError || !existing) {
        return NextResponse.json({ error: 'Concept not found' }, { status: 404 });
      }

      if (!title) title = existing.title;
      if (!description) description = existing.short_description ?? '';

      if (!forceRefresh && existing.article_content) {
        const validArticle = sanitizeAndValidateArticle(existing.article_content);
        const validQuiz = parseAndValidateQuiz(existing.quiz);

        if (validArticle.success && validArticle.data && validQuiz.success && validQuiz.data) {
          const totalMs = Date.now() - requestStart;
          if (wantsStream) {
            const encoder = new TextEncoder();
            const stream = new ReadableStream({
              start(controller) {
                controller.enqueue(
                  encoder.encode(formatSseEvent('status', { message: 'Loaded from database cache' }))
                );
                controller.enqueue(
                  encoder.encode(
                    formatSseEvent('article_delta', {
                      delta: validArticle.data,
                      accumulated: validArticle.data,
                    })
                  )
                );
                controller.enqueue(
                  encoder.encode(
                    formatSseEvent('article_done', {
                      article: validArticle.data,
                      durationMs: 0,
                    })
                  )
                );
                controller.enqueue(
                  encoder.encode(
                    formatSseEvent('quiz_done', {
                      quiz: validQuiz.data,
                      durationMs: 0,
                    })
                  )
                );
                controller.enqueue(
                  encoder.encode(
                    formatSseEvent('done', {
                      article: validArticle.data,
                      quiz: validQuiz.data,
                      metrics: {
                        totalMs,
                        articleMs: 0,
                        quizMs: 0,
                        cacheStatus: 'db-hit',
                        model: 'cached',
                        retriedQuiz: false,
                      },
                    })
                  )
                );
                controller.close();
              },
            });

            return new Response(stream, {
              headers: {
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                Connection: 'keep-alive',
                'X-Cache': 'DB-HIT',
                'Server-Timing': `total;dur=${totalMs}`,
              },
            });
          }

          return NextResponse.json(
            {
              article: validArticle.data,
              quiz: validQuiz.data,
              metrics: {
                totalMs,
                articleMs: 0,
                quizMs: 0,
                cacheStatus: 'db-hit',
                model: 'cached',
                retriedQuiz: false,
              },
            },
            {
              headers: {
                'X-Cache': 'DB-HIT',
                'Server-Timing': `total;dur=${totalMs}`,
              },
            }
          );
        }
      }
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

    const persistToConcept = async (article: string, quiz: Quiz) => {
      if (!conceptId) return;
      const { error: updateError } = await db
        .from('concepts')
        .update({
          article_content: article,
          quiz: quiz as unknown as Record<string, unknown>,
        })
        .eq('id', conceptId);

      if (updateError) {
        console.error('Failed to persist generated concept content:', updateError);
      }
    };

    // 2. Streaming SSE mode
    if (wantsStream) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          try {
            const result = await streamConceptContentOptimized(
              title,
              description || '',
              {
                onStatus: (message) => {
                  controller.enqueue(encoder.encode(formatSseEvent('status', { message })));
                },
                onArticleDelta: (delta, accumulated) => {
                  controller.enqueue(
                    encoder.encode(formatSseEvent('article_delta', { delta, accumulated }))
                  );
                },
                onArticleDone: (article, durationMs) => {
                  controller.enqueue(
                    encoder.encode(formatSseEvent('article_done', { article, durationMs }))
                  );
                },
                onQuizDone: (quiz, durationMs) => {
                  controller.enqueue(
                    encoder.encode(formatSseEvent('quiz_done', { quiz, durationMs }))
                  );
                },
              },
              { forceRefresh }
            );

            await persistToConcept(result.article, result.quiz);

            controller.enqueue(
              encoder.encode(
                formatSseEvent('done', {
                  article: result.article,
                  quiz: result.quiz,
                  metrics: result.metrics,
                })
              )
            );
          } catch (error) {
            controller.enqueue(
              encoder.encode(
                formatSseEvent('error', {
                  message: error instanceof Error ? error.message : 'Generation failed',
                })
              )
            );
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      });
    }

    // 3. Standard JSON mode (parallel generation + memory cache)
    const result = await generateConceptContentOptimized(title, description || '', {
      forceRefresh,
    });
    await persistToConcept(result.article, result.quiz);

    return NextResponse.json(result, {
      headers: {
        'X-Cache': result.metrics.cacheStatus.toUpperCase(),
        'Server-Timing': `article;dur=${result.metrics.articleMs}, quiz;dur=${result.metrics.quizMs}, total;dur=${result.metrics.totalMs}`,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
