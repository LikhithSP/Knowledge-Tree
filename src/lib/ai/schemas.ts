import { Quiz, QuizQuestion } from '@/types/database.types';

export interface ValidationResult<T> {
  success: boolean;
  data?: T;
  errors: string[];
}

export interface GeneratedConceptInput {
  title: string;
  shortDescription: string;
  prerequisites?: string[];
}

export interface GeneratedRoadmapPlan {
  title: string;
  description: string;
  icon: string;
  concepts: GeneratedConceptInput[];
}

export interface GenerateConceptRequest {
  conceptId?: string;
  title: string;
  description?: string;
  stream?: boolean;
  forceRefresh?: boolean;
}

export interface GenerateRoadmapRequest {
  topic: string;
  nodeCount?: number;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
}

export interface ProgressRequest {
  conceptId: string;
  quizScore: number;
}

const ALLOWED_HTML_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'code',
  'pre',
  'blockquote',
  'br',
]);

/**
 * Strip DeepSeek R1 <think>...</think> reasoning blocks and surrounding markdown code fences.
 */
export function stripReasoningAndFences(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json|html)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
}

/**
 * Extract the first top-level JSON object from an LLM text response.
 */
export function extractJsonObject(raw: string): string {
  const cleaned = stripReasoningAndFences(raw);
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

/**
 * Sanitize and validate generated HTML article content so only safe educational markup remains.
 */
export function sanitizeAndValidateArticle(raw: string): ValidationResult<string> {
  const errors: string[] = [];
  let html = stripReasoningAndFences(raw);

  if (!html) {
    return { success: false, errors: ['Article content is empty.'] };
  }

  // Remove dangerous elements and their bodies
  html = html
    .replace(/<(script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|form)[^>]*\/?>/gi, '')
    // Strip inline event handlers and javascript: URIs
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');

  // Strip any disallowed tags while keeping inner text
  html = html.replace(/<\/?([a-z0-9-]+)(\s[^>]*)?>/gi, (fullMatch, tagName: string) => {
    const lower = tagName.toLowerCase();
    if (!ALLOWED_HTML_TAGS.has(lower)) {
      return '';
    }
    const isClosing = fullMatch.startsWith('</');
    return isClosing ? `</${lower}>` : `<${lower}>`;
  });

  html = html.trim();

  const textOnly = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (textOnly.length < 80) {
    errors.push(`Article text too short (${textOnly.length} chars; minimum 80 required).`);
  }

  return errors.length > 0
    ? { success: false, errors }
    : { success: true, data: html, errors: [] };
}

/**
 * Parse and strictly validate a quiz payload against the Quiz interface.
 */
export function parseAndValidateQuiz(raw: unknown): ValidationResult<Quiz> {
  const errors: string[] = [];
  let parsed: unknown = raw;

  if (typeof raw === 'string') {
    const jsonCandidate = extractJsonObject(raw);
    try {
      parsed = JSON.parse(jsonCandidate);
    } catch (err) {
      return {
        success: false,
        errors: [
          `Invalid quiz JSON: ${err instanceof Error ? err.message : 'parse failed'}`,
        ],
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { success: false, errors: ['Quiz payload must be a JSON object.'] };
  }

  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.questions) || record.questions.length === 0) {
    return {
      success: false,
      errors: ['Quiz must contain a non-empty "questions" array.'],
    };
  }

  if (record.questions.length > 10) {
    errors.push('Quiz cannot contain more than 10 questions.');
  }

  const validatedQuestions: QuizQuestion[] = [];
  record.questions.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Question ${index + 1} must be an object.`);
      return;
    }

    const q = item as Record<string, unknown>;
    const id = typeof q.id === 'string' && q.id.trim() ? q.id.trim() : `q${index + 1}`;
    const question = typeof q.question === 'string' ? q.question.trim() : '';
    const explanation = typeof q.explanation === 'string' ? q.explanation.trim() : '';

    if (!question) {
      errors.push(`Question ${index + 1} is missing non-empty "question" text.`);
    }

    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) {
      errors.push(`Question ${index + 1} must provide 2 to 6 options.`);
      return;
    }

    const options = q.options.map((opt) =>
      typeof opt === 'string' ? opt.trim() : String(opt ?? '').trim()
    );
    if (options.some((opt) => opt.length === 0)) {
      errors.push(`Question ${index + 1} contains an empty option.`);
    }

    const correctAnswer = q.correctAnswer;
    if (
      typeof correctAnswer !== 'number' ||
      !Number.isInteger(correctAnswer) ||
      correctAnswer < 0 ||
      correctAnswer >= options.length
    ) {
      errors.push(
        `Question ${index + 1} has invalid correctAnswer (${String(correctAnswer)}).`
      );
    }

    if (!explanation) {
      errors.push(`Question ${index + 1} is missing an explanation.`);
    }

    if (errors.length === 0) {
      validatedQuestions.push({
        id,
        question,
        options,
        correctAnswer: correctAnswer as number,
        explanation,
      });
    }
  });

  if (errors.length > 0) {
    return { success: false, errors };
  }

  return {
    success: true,
    data: { questions: validatedQuestions },
    errors: [],
  };
}

/**
 * Validate a roadmap plan and break any cyclic or unknown prerequisite references to guarantee a DAG.
 */
export function parseAndValidateRoadmapPlan(raw: unknown): ValidationResult<GeneratedRoadmapPlan> {
  let parsed: unknown = raw;

  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(extractJsonObject(raw));
    } catch (err) {
      return {
        success: false,
        errors: [
          `Invalid roadmap JSON: ${err instanceof Error ? err.message : 'parse failed'}`,
        ],
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { success: false, errors: ['Roadmap payload must be a JSON object.'] };
  }

  const record = parsed as Record<string, unknown>;
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const description = typeof record.description === 'string' ? record.description.trim() : '';
  const icon = typeof record.icon === 'string' && record.icon.trim() ? record.icon.trim() : 'book-open';

  if (!title) {
    return { success: false, errors: ['Roadmap title is required.'] };
  }

  if (!Array.isArray(record.concepts) || record.concepts.length < 2) {
    return { success: false, errors: ['Roadmap must include at least 2 concepts.'] };
  }

  const seenTitles = new Set<string>();
  const concepts: GeneratedConceptInput[] = [];

  for (let i = 0; i < record.concepts.length; i++) {
    const item = record.concepts[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { success: false, errors: [`Concept ${i + 1} must be an object.`] };
    }
    const c = item as Record<string, unknown>;
    const cTitle = typeof c.title === 'string' ? c.title.trim() : '';
    const shortDescription =
      typeof c.shortDescription === 'string'
        ? c.shortDescription.trim()
        : typeof c.short_description === 'string'
        ? c.short_description.trim()
        : '';

    if (!cTitle) {
      return { success: false, errors: [`Concept ${i + 1} is missing a title.`] };
    }
    if (seenTitles.has(cTitle.toLowerCase())) {
      continue; // Deduplicate identical node titles
    }
    seenTitles.add(cTitle.toLowerCase());

    const rawPrereqs = Array.isArray(c.prerequisites)
      ? c.prerequisites.filter((p): p is string => typeof p === 'string').map((p) => p.trim())
      : [];

    concepts.push({
      title: cTitle,
      shortDescription: shortDescription || `Core concepts and practical examples for ${cTitle}.`,
      prerequisites: rawPrereqs,
    });
  }

  // Enforce valid DAG: only allow prerequisites that reference an earlier concept in topological order
  const validTitles = new Set<string>();
  for (const concept of concepts) {
    concept.prerequisites = (concept.prerequisites || []).filter(
      (prereq) => prereq !== concept.title && validTitles.has(prereq)
    );
    validTitles.add(concept.title);
  }

  return {
    success: true,
    data: {
      title,
      description: description || `Interactive visual roadmap for learning ${title}.`,
      icon,
      concepts,
    },
    errors: [],
  };
}

export function validateGenerateConceptRequest(body: unknown): ValidationResult<GenerateConceptRequest> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { success: false, errors: ['Request body must be a JSON object.'] };
  }
  const b = body as Record<string, unknown>;
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  const conceptId = typeof b.conceptId === 'string' ? b.conceptId.trim() : undefined;
  const description = typeof b.description === 'string' ? b.description.trim() : '';
  const stream = typeof b.stream === 'boolean' ? b.stream : false;
  const forceRefresh = typeof b.forceRefresh === 'boolean' ? b.forceRefresh : false;

  const errors: string[] = [];
  if (!title && !conceptId) {
    errors.push('Either "title" or "conceptId" is required.');
  }
  if (title.length > 160) {
    errors.push('"title" must be 160 characters or fewer.');
  }
  if (description.length > 500) {
    errors.push('"description" must be 500 characters or fewer.');
  }

  return errors.length > 0
    ? { success: false, errors }
    : {
        success: true,
        data: { conceptId, title, description, stream, forceRefresh },
        errors: [],
      };
}

export function validateGenerateRoadmapRequest(body: unknown): ValidationResult<GenerateRoadmapRequest> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { success: false, errors: ['Request body must be a JSON object.'] };
  }
  const b = body as Record<string, unknown>;
  const topic = typeof b.topic === 'string' ? b.topic.trim() : '';
  const nodeCount = typeof b.nodeCount === 'number' ? b.nodeCount : 6;
  const difficulty =
    b.difficulty === 'beginner' || b.difficulty === 'intermediate' || b.difficulty === 'advanced'
      ? b.difficulty
      : 'beginner';

  const errors: string[] = [];
  if (topic.length < 2 || topic.length > 120) {
    errors.push('"topic" must be between 2 and 120 characters.');
  }
  if (!Number.isInteger(nodeCount) || nodeCount < 3 || nodeCount > 12) {
    errors.push('"nodeCount" must be an integer between 3 and 12.');
  }

  return errors.length > 0
    ? { success: false, errors }
    : {
        success: true,
        data: { topic, nodeCount, difficulty },
        errors: [],
      };
}

export function validateProgressRequest(body: unknown): ValidationResult<ProgressRequest> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { success: false, errors: ['Request body must be a JSON object.'] };
  }
  const b = body as Record<string, unknown>;
  const conceptId = typeof b.conceptId === 'string' ? b.conceptId.trim() : '';
  const quizScore = typeof b.quizScore === 'number' ? b.quizScore : NaN;

  const errors: string[] = [];
  if (!conceptId) {
    errors.push('"conceptId" is required.');
  }
  if (!Number.isFinite(quizScore) || quizScore < 0 || quizScore > 100) {
    errors.push('"quizScore" must be a number between 0 and 100.');
  }

  return errors.length > 0
    ? { success: false, errors }
    : {
        success: true,
        data: { conceptId, quizScore: Math.round(quizScore) },
        errors: [],
      };
}
