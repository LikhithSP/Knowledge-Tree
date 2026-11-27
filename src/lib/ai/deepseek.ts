import OpenAI from 'openai';
import { Quiz } from '@/types/database.types';
import { CacheStatus, conceptContentCache, GenerationCache } from './cache';
import {
  GeneratedRoadmapPlan,
  parseAndValidateQuiz,
  parseAndValidateRoadmapPlan,
  sanitizeAndValidateArticle,
  stripReasoningAndFences,
} from './schemas';

export interface GenerationMetrics {
  totalMs: number;
  articleMs: number;
  quizMs: number;
  cacheStatus: CacheStatus;
  model: string;
  retriedQuiz: boolean;
}

export interface GeneratedConceptResult {
  article: string;
  quiz: Quiz;
  metrics: GenerationMetrics;
}

export interface ConceptStreamHandlers {
  onStatus?: (message: string) => void;
  onArticleDelta?: (delta: string, accumulated: string) => void;
  onArticleDone?: (article: string, durationMs: number) => void;
  onQuizDone?: (quiz: Quiz, durationMs: number) => void;
}

export const DEFAULT_DEEPSEEK_MODEL =
  process.env.DEEPSEEK_MODEL?.trim() || 'deepseek/deepseek-chat';

const REQUEST_TIMEOUT_MS = 45_000;
const MAX_RETRIES = 2;

export function createDeepSeekClient(apiKey = process.env.DEEPSEEK_API_KEY): OpenAI {
  if (!apiKey) {
    throw new Error('Missing DEEPSEEK_API_KEY environment variable.');
  }

  return new OpenAI({
    baseURL: process.env.DEEPSEEK_BASE_URL?.trim() || 'https://openrouter.ai/api/v1',
    apiKey,
    timeout: REQUEST_TIMEOUT_MS,
    defaultHeaders: {
      'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
      'X-Title': 'Knowledge Tree',
    },
  });
}

function buildArticlePrompt(conceptTitle: string, conceptDescription: string): string {
  return [
    `Write a clear, practical educational article about "${conceptTitle}".`,
    conceptDescription ? `Context: ${conceptDescription}` : '',
    'Requirements:',
    '- Audience: beginner to intermediate learners.',
    '- Include concrete real-world examples and step-by-step explanations.',
    '- Output ONLY clean HTML using <h3>, <h4>, <p>, <ul>, <ol>, <li>, <strong>, <em>, <code>, <pre> tags.',
    '- Do NOT include <html>, <head>, <body>, <script>, markdown fences, or <think> tags.',
    '- Target 400-700 words.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildQuizPrompt(conceptTitle: string, conceptDescription: string): string {
  return [
    `Create 4 practical multiple-choice questions testing "${conceptTitle}".`,
    conceptDescription ? `Context: ${conceptDescription}` : '',
    'Requirements:',
    '- Each question must have exactly 4 distinct options and 1 integer correctAnswer (0-3).',
    '- Include a concise explanation for the correct answer.',
    '- Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):',
    '{"questions":[{"id":"q1","question":"...","options":["...","...","...","..."],"correctAnswer":0,"explanation":"..."}]}',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildRoadmapPlanPrompt(
  topic: string,
  nodeCount: number,
  difficulty: 'beginner' | 'intermediate' | 'advanced'
): string {
  return [
    `Design a visual learning roadmap (directed acyclic graph) for "${topic}" at a ${difficulty} level.`,
    `Create exactly ${nodeCount} ordered concept nodes progressing from fundamentals to applied mastery.`,
    'Requirements:',
    '- Each concept must list "prerequisites" referencing ONLY earlier concept titles in the array (root concepts use []).',
    '- Choose an appropriate lucide icon slug from: code, brain, shield-check, chart-bar, cloud, device-phone-mobile, megaphone, clipboard-document-list, book-open.',
    '- Return ONLY valid JSON matching this exact schema:',
    '{"title":"...","description":"...","icon":"book-open","concepts":[{"title":"...","shortDescription":"...","prerequisites":[]}]}',
  ].join('\n');
}

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { status?: number }).status;
  return status === 429 || (typeof status === 'number' && status >= 500);
}

async function withRetry<T>(fn: () => Promise<T>, retries = MAX_RETRIES): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === retries || !isRetryableError(err)) {
        throw err;
      }
      const backoffMs = 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  throw lastError;
}

/**
 * Request JSON completion, using response_format when supported and falling back if rejected.
 */
async function createJsonCompletion(
  client: OpenAI,
  model: string,
  prompt: string,
  maxTokens: number
): Promise<string> {
  return withRetry(async () => {
    try {
      const response = await client.chat.completions.create({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.4,
        max_tokens: maxTokens,
        response_format: { type: 'json_object' },
      });
      return response.choices[0]?.message?.content || '';
    } catch (err) {
      const status = (err as { status?: number })?.status;
      // Some OpenRouter/DeepSeek endpoints reject response_format: retry without it
      if (status === 400 || status === 422) {
        const response = await client.chat.completions.create({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.4,
          max_tokens: maxTokens,
        });
        return response.choices[0]?.message?.content || '';
      }
      throw err;
    }
  });
}

async function generateValidatedQuiz(
  client: OpenAI,
  model: string,
  conceptTitle: string,
  conceptDescription: string
): Promise<{ quiz: Quiz; durationMs: number; retried: boolean }> {
  const start = Date.now();
  const raw = await createJsonCompletion(
    client,
    model,
    buildQuizPrompt(conceptTitle, conceptDescription),
    900
  );

  const firstAttempt = parseAndValidateQuiz(raw);
  if (firstAttempt.success && firstAttempt.data) {
    return { quiz: firstAttempt.data, durationMs: Date.now() - start, retried: false };
  }

  // Targeted low-temperature repair attempt when schema validation fails
  const repairPrompt = [
    'Fix the following JSON so it strictly matches {"questions":[{"id":"q1","question":"...","options":["A","B","C","D"],"correctAnswer":0,"explanation":"..."}]}.',
    `Validation errors: ${firstAttempt.errors.join('; ')}`,
    `Input:\n${raw}`,
  ].join('\n\n');

  const repairedRaw = await createJsonCompletion(client, model, repairPrompt, 900);
  const secondAttempt = parseAndValidateQuiz(repairedRaw);
  if (secondAttempt.success && secondAttempt.data) {
    return { quiz: secondAttempt.data, durationMs: Date.now() - start, retried: true };
  }

  // Safe deterministic fallback if upstream model repeatedly fails schema validation
  return {
    quiz: {
      questions: [
        {
          id: 'q1',
          question: `Which statement best describes the core purpose of ${conceptTitle}?`,
          options: [
            conceptDescription || `Core principles and applications of ${conceptTitle}`,
            `Unrelated legacy hardware configuration`,
            `Manual file compression only`,
            `None of the above`,
          ],
          correctAnswer: 0,
          explanation: `Understanding ${conceptTitle} centers on ${conceptDescription || 'its core principles and practical applications'}.`,
        },
      ],
    },
    durationMs: Date.now() - start,
    retried: true,
  };
}

async function generateValidatedArticle(
  client: OpenAI,
  model: string,
  conceptTitle: string,
  conceptDescription: string
): Promise<{ article: string; durationMs: number }> {
  const start = Date.now();
  const raw = await withRetry(async () => {
    const response = await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: buildArticlePrompt(conceptTitle, conceptDescription) }],
      temperature: 0.6,
      max_tokens: 1200,
    });
    return response.choices[0]?.message?.content || '';
  });

  const validated = sanitizeAndValidateArticle(raw);
  if (validated.success && validated.data) {
    return { article: validated.data, durationMs: Date.now() - start };
  }

  const fallbackArticle = `<h3>${conceptTitle}</h3><p>${conceptDescription || `Overview of ${conceptTitle} and its practical applications.`}</p>`;
  return { article: fallbackArticle, durationMs: Date.now() - start };
}

/**
 * Generate article + quiz concurrently with caching, schema validation, and latency metrics.
 */
export async function generateConceptContentOptimized(
  conceptTitle: string,
  conceptDescription: string,
  options: { forceRefresh?: boolean; model?: string; apiKey?: string } = {}
): Promise<GeneratedConceptResult> {
  const model = options.model || DEFAULT_DEEPSEEK_MODEL;
  const cacheKey = GenerationCache.buildKey([model, conceptTitle, conceptDescription]);

  const totalStart = Date.now();
  let articleMs = 0;
  let quizMs = 0;
  let retriedQuiz = false;

  const { value, cacheStatus } = await conceptContentCache.getOrCompute(
    cacheKey,
    async () => {
      const client = createDeepSeekClient(options.apiKey);
      // Run article and quiz generation in parallel to halve per-concept latency
      const [articleRes, quizRes] = await Promise.all([
        generateValidatedArticle(client, model, conceptTitle, conceptDescription),
        generateValidatedQuiz(client, model, conceptTitle, conceptDescription),
      ]);
      articleMs = articleRes.durationMs;
      quizMs = quizRes.durationMs;
      retriedQuiz = quizRes.retried;
      return {
        article: articleRes.article,
        quiz: quizRes.quiz,
      };
    },
    { forceRefresh: options.forceRefresh }
  );

  return {
    article: value.article,
    quiz: value.quiz,
    metrics: {
      totalMs: Date.now() - totalStart,
      articleMs,
      quizMs,
      cacheStatus,
      model,
      retriedQuiz,
    },
  };
}

/**
 * Stream article tokens live via DeepSeek SSE while generating the validated quiz in parallel.
 */
export async function streamConceptContentOptimized(
  conceptTitle: string,
  conceptDescription: string,
  handlers: ConceptStreamHandlers,
  options: { forceRefresh?: boolean; model?: string; apiKey?: string } = {}
): Promise<GeneratedConceptResult> {
  const model = options.model || DEFAULT_DEEPSEEK_MODEL;
  const cacheKey = GenerationCache.buildKey([model, conceptTitle, conceptDescription]);
  const totalStart = Date.now();

  if (!options.forceRefresh) {
    const cached = conceptContentCache.get(cacheKey);
    if (cached) {
      handlers.onStatus?.('Loaded from cache');
      handlers.onArticleDelta?.(cached.article, cached.article);
      handlers.onArticleDone?.(cached.article, 0);
      handlers.onQuizDone?.(cached.quiz, 0);
      return {
        article: cached.article,
        quiz: cached.quiz,
        metrics: {
          totalMs: Date.now() - totalStart,
          articleMs: 0,
          quizMs: 0,
          cacheStatus: 'memory-hit',
          model,
          retriedQuiz: false,
        },
      };
    }
  }

  const client = createDeepSeekClient(options.apiKey);
  handlers.onStatus?.('Generating article and quiz in parallel...');

  const articleStart = Date.now();
  const quizPromise = generateValidatedQuiz(client, model, conceptTitle, conceptDescription).then(
    (res) => {
      handlers.onQuizDone?.(res.quiz, res.durationMs);
      return res;
    }
  );

  const articleStreamPromise = (async () => {
    const stream = await withRetry(() =>
      client.chat.completions.create({
        model,
        messages: [{ role: 'user', content: buildArticlePrompt(conceptTitle, conceptDescription) }],
        temperature: 0.6,
        max_tokens: 1200,
        stream: true,
      })
    );

    let rawArticle = '';
    let insideThink = false;

    for await (const chunk of stream) {
      const token = chunk.choices[0]?.delta?.content || '';
      if (!token) continue;
      rawArticle += token;

      // Suppress <think>...</think> reasoning tokens from user-facing stream
      if (rawArticle.includes('<think>') && !rawArticle.includes('</think>')) {
        insideThink = true;
        continue;
      }
      if (insideThink && rawArticle.includes('</think>')) {
        insideThink = false;
        const visible = stripReasoningAndFences(rawArticle);
        if (visible) {
          handlers.onArticleDelta?.(visible, visible);
        }
        continue;
      }

      if (!insideThink) {
        const visibleAccumulated = stripReasoningAndFences(rawArticle);
        handlers.onArticleDelta?.(token, visibleAccumulated);
      }
    }

    const validated = sanitizeAndValidateArticle(rawArticle);
    const article =
      validated.success && validated.data
        ? validated.data
        : `<h3>${conceptTitle}</h3><p>${conceptDescription || `Overview of ${conceptTitle}.`}</p>`;

    const durationMs = Date.now() - articleStart;
    handlers.onArticleDone?.(article, durationMs);
    return { article, durationMs };
  })();

  const [articleRes, quizRes] = await Promise.all([articleStreamPromise, quizPromise]);

  conceptContentCache.set(cacheKey, {
    article: articleRes.article,
    quiz: quizRes.quiz,
  });

  return {
    article: articleRes.article,
    quiz: quizRes.quiz,
    metrics: {
      totalMs: Date.now() - totalStart,
      articleMs: articleRes.durationMs,
      quizMs: quizRes.durationMs,
      cacheStatus: 'miss',
      model,
      retriedQuiz: quizRes.retried,
    },
  };
}

/**
 * Generate and validate a DAG roadmap structure for a given topic.
 */
export async function generateRoadmapPlan(
  topic: string,
  nodeCount = 6,
  difficulty: 'beginner' | 'intermediate' | 'advanced' = 'beginner',
  options: { model?: string; apiKey?: string } = {}
): Promise<GeneratedRoadmapPlan> {
  const model = options.model || DEFAULT_DEEPSEEK_MODEL;
  const client = createDeepSeekClient(options.apiKey);
  const prompt = buildRoadmapPlanPrompt(topic, nodeCount, difficulty);

  const raw = await createJsonCompletion(client, model, prompt, 1200);
  const first = parseAndValidateRoadmapPlan(raw);
  if (first.success && first.data) {
    return first.data;
  }

  const repairRaw = await createJsonCompletion(
    client,
    model,
    `Repair this JSON roadmap plan (${first.errors.join('; ')}):\n${raw}`,
    1200
  );
  const second = parseAndValidateRoadmapPlan(repairRaw);
  if (second.success && second.data) {
    return second.data;
  }

  throw new Error(`Failed to generate a valid roadmap plan: ${second.errors.join('; ')}`);
}

/**
 * Run async tasks with bounded concurrency to reduce total latency without triggering rate limits.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
