import assert from 'node:assert/strict';
import { GenerationCache } from '../src/lib/ai/cache';
import { mapWithConcurrency } from '../src/lib/ai/deepseek';
import {
  parseAndValidateQuiz,
  parseAndValidateRoadmapPlan,
  sanitizeAndValidateArticle,
  validateGenerateConceptRequest,
  validateGenerateRoadmapRequest,
  validateProgressRequest,
} from '../src/lib/ai/schemas';

async function runTests() {
  // 1. Article sanitization & <think> stripping
  const rawArticle = `
    <think>Internal reasoning should never reach learners.</think>
    \`\`\`html
    <h3>Intro to Caching</h3>
    <p onclick="alert(1)">Caching stores computed results for fast reuse across subsequent requests and dramatically reduces API latency.</p>
    <script>console.log('xss')</script>
    \`\`\`
  `;
  const articleRes = sanitizeAndValidateArticle(rawArticle);
  assert.equal(articleRes.success, true);
  assert.ok(articleRes.data?.includes('<h3>Intro to Caching</h3>'));
  assert.ok(!articleRes.data?.includes('<script>'));
  assert.ok(!articleRes.data?.includes('onclick'));
  assert.ok(!articleRes.data?.includes('<think>'));

  // 2. Quiz schema validation
  const rawQuiz = `
    <think>Thinking about options</think>
    \`\`\`json
    {
      "questions": [
        {
          "id": "q1",
          "question": "Why use caching?",
          "options": ["Lower latency", "More bugs", "Higher cost", "No reason"],
          "correctAnswer": 0,
          "explanation": "Caching avoids repeating expensive LLM generation."
        }
      ]
    }
    \`\`\`
  `;
  const quizRes = parseAndValidateQuiz(rawQuiz);
  assert.equal(quizRes.success, true);
  assert.equal(quizRes.data?.questions.length, 1);

  const invalidQuizRes = parseAndValidateQuiz({
    questions: [
      {
        id: 'q1',
        question: 'Bad index',
        options: ['A', 'B'],
        correctAnswer: 5,
        explanation: 'Out of bounds',
      },
    ],
  });
  assert.equal(invalidQuizRes.success, false);

  // 3. Roadmap DAG validation & cycle prevention
  const roadmapPlanRes = parseAndValidateRoadmapPlan({
    title: 'System Design',
    description: 'Learn scalable systems',
    icon: 'cloud',
    concepts: [
      { title: 'Networking Basics', shortDescription: 'HTTP and TCP', prerequisites: ['Caching'] },
      { title: 'Caching', shortDescription: 'Redis and CDN', prerequisites: ['Networking Basics', 'Unknown'] },
      { title: 'Networking Basics', shortDescription: 'Duplicate node', prerequisites: [] },
    ],
  });
  assert.equal(roadmapPlanRes.success, true);
  assert.equal(roadmapPlanRes.data?.concepts.length, 2);
  assert.deepEqual(roadmapPlanRes.data?.concepts[0].prerequisites, []);
  assert.deepEqual(roadmapPlanRes.data?.concepts[1].prerequisites, ['Networking Basics']);

  // 4. Request validators
  assert.equal(validateGenerateConceptRequest({ title: 'Trees' }).success, true);
  assert.equal(validateGenerateConceptRequest({}).success, false);
  assert.equal(validateGenerateRoadmapRequest({ topic: 'Rust', nodeCount: 6 }).success, true);
  assert.equal(validateGenerateRoadmapRequest({ topic: 'A', nodeCount: 99 }).success, false);
  assert.equal(validateProgressRequest({ conceptId: 'c1', quizScore: 90 }).success, true);
  assert.equal(validateProgressRequest({ conceptId: 'c1', quizScore: 150 }).success, false);

  // 5. Cache hit, LRU eviction, and in-flight coalescing
  const cache = new GenerationCache<string>(2, 1000);
  let calls = 0;
  const slowFactory = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 25));
    return 'generated-value';
  };
  const [r1, r2] = await Promise.all([
    cache.getOrCompute('k1', slowFactory),
    cache.getOrCompute('k1', slowFactory),
  ]);
  assert.equal(calls, 1);
  assert.equal(r1.value, 'generated-value');
  assert.equal(r2.value, 'generated-value');
  assert.ok([r1.cacheStatus, r2.cacheStatus].includes('coalesced'));

  const r3 = await cache.getOrCompute('k1', slowFactory);
  assert.equal(r3.cacheStatus, 'memory-hit');
  assert.equal(calls, 1);

  cache.set('k2', 'v2');
  cache.set('k3', 'v3');
  assert.equal(cache.size(), 2);
  assert.equal(cache.get('k1'), null); // Evicted LRU entry

  // 6. Bounded concurrency helper
  let active = 0;
  let maxActive = 0;
  const output = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, 15));
    active--;
    return n * 10;
  });
  assert.deepEqual(output, [10, 20, 30, 40, 50]);
  assert.ok(maxActive <= 2);

  console.log('All AI schema, cache, DAG, and concurrency checks passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
