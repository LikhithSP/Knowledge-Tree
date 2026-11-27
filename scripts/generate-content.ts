import { createClient } from '@supabase/supabase-js';
import { Database } from '../src/types/database.types';
import * as dotenv from 'dotenv';
import * as path from 'path';
import {
  generateConceptContentOptimized,
  mapWithConcurrency,
} from '../src/lib/ai/deepseek';
import { parseAndValidateQuiz, sanitizeAndValidateArticle } from '../src/lib/ai/schemas';

// Load environment variables from .env.local
dotenv.config({ path: path.join(__dirname, '../.env.local') });

// Initialize Supabase client
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !supabaseServiceKey) {
  console.error('Missing required environment variables:');
  console.error('NEXT_PUBLIC_SUPABASE_URL:', supabaseUrl ? '✓' : '✗');
  console.error('SUPABASE_SERVICE_ROLE_KEY:', supabaseServiceKey ? '✓' : '✗');
  process.exit(1);
}

const supabase = createClient<Database>(supabaseUrl, supabaseServiceKey);

if (!process.env.DEEPSEEK_API_KEY) {
  console.error('Missing DEEPSEEK_API_KEY environment variable');
  process.exit(1);
}

interface ConceptData {
  title: string;
  shortDescription: string;
  prerequisites?: string[];
}

interface GeneratedContent {
  article: string;
  quiz: {
    questions: Array<{
      id: string;
      question: string;
      options: string[];
      correctAnswer: number;
      explanation: string;
    }>;
  };
}

async function generateConceptContent(
  conceptTitle: string,
  conceptDescription: string
): Promise<GeneratedContent> {
  const result = await generateConceptContentOptimized(conceptTitle, conceptDescription, {
    model: process.env.DEEPSEEK_MODEL || 'deepseek/deepseek-r1',
  });
  console.log(
    `[DeepSeek] "${conceptTitle}" cache=${result.metrics.cacheStatus} total=${result.metrics.totalMs}ms (article=${result.metrics.articleMs}ms, quiz=${result.metrics.quizMs}ms)`
  );
  return {
    article: result.article,
    quiz: result.quiz,
  };
}

async function createRoadmapWithConcepts(
  roadmapTitle: string,
  roadmapDescription: string,
  concepts: ConceptData[]
) {
  try {
    // Reuse existing roadmap if already seeded, or create a new one
    const { data: existingRoadmap } = await supabase
      .from('roadmaps')
      .select('*')
      .eq('title', roadmapTitle)
      .maybeSingle();

    const roadmap =
      existingRoadmap ??
      (await (async () => {
        const { data, error } = await supabase
          .from('roadmaps')
          .insert([{ title: roadmapTitle, description: roadmapDescription }])
          .select()
          .single();
        if (error) throw error;
        return data;
      })());

    console.log(`Using roadmap: ${roadmap.title}`);

    // Load existing concepts for DB-level caching
    const { data: existingConcepts } = await supabase
      .from('concepts')
      .select('*')
      .eq('roadmap_id', roadmap.id);

    const existingByTitle = new Map(
      (existingConcepts || []).map((c) => [c.title.toLowerCase(), c])
    );

    // Generate or reuse concepts with bounded concurrency (3 parallel workers)
    const processedConcepts = await mapWithConcurrency(
      concepts,
      3,
      async (conceptData) => {
        const cachedRow = existingByTitle.get(conceptData.title.toLowerCase());
        if (
          cachedRow &&
          cachedRow.article_content &&
          sanitizeAndValidateArticle(cachedRow.article_content).success &&
          parseAndValidateQuiz(cachedRow.quiz).success
        ) {
          console.log(`[DB Cache Hit] Reusing concept: ${cachedRow.title}`);
          return { ...cachedRow, prerequisites: conceptData.prerequisites || [] };
        }

        console.log(`Generating content for: ${conceptData.title}`);
        const content = await generateConceptContent(
          conceptData.title,
          conceptData.shortDescription
        );

        const { data: concept, error: conceptError } = await supabase
          .from('concepts')
          .insert([
            {
              roadmap_id: roadmap.id,
              title: conceptData.title,
              short_description: conceptData.shortDescription,
              article_content: content.article,
              quiz: content.quiz as unknown as Record<string, unknown>,
            },
          ])
          .select()
          .single();

        if (conceptError) {
          throw conceptError;
        }

        console.log(`Created concept: ${concept.title}`);
        return { ...concept, prerequisites: conceptData.prerequisites || [] };
      }
    );

    // Create dependencies
    const dependencyRows: Array<{ concept_id: string; prerequisite_id: string }> = [];
    for (const concept of processedConcepts) {
      if (concept.prerequisites && concept.prerequisites.length > 0) {
        for (const prereqTitle of concept.prerequisites) {
          const prerequisite = processedConcepts.find((c) => c.title === prereqTitle);
          if (prerequisite) {
            dependencyRows.push({
              concept_id: concept.id,
              prerequisite_id: prerequisite.id,
            });
          }
        }
      }
    }

    if (dependencyRows.length > 0) {
      const { error: depError } = await supabase
        .from('concept_dependencies')
        .upsert(dependencyRows, { onConflict: 'concept_id,prerequisite_id' });
      if (depError) {
        console.error('Error creating dependencies:', depError);
      } else {
        console.log(`Synced ${dependencyRows.length} concept dependencies`);
      }
    }

    console.log(
      `Successfully processed roadmap "${roadmapTitle}" with ${concepts.length} concepts`
    );
    return roadmap;
  } catch (error) {
    console.error('Error creating roadmap:', error);
    throw error;
  }
}

// Sample roadmap: Web Development Fundamentals
async function createWebDevRoadmap() {
  const concepts: ConceptData[] = [
    {
      title: 'HTML Basics',
      shortDescription: 'Learn the fundamental structure of web pages using HTML',
    },
    {
      title: 'CSS Fundamentals',
      shortDescription: 'Style your web pages with CSS styling and layout',
      prerequisites: ['HTML Basics'],
    },
    {
      title: 'CSS Flexbox',
      shortDescription: 'Master flexible box layout for responsive design',
      prerequisites: ['CSS Fundamentals'],
    },
    {
      title: 'JavaScript Basics',
      shortDescription: 'Add interactivity to your web pages with JavaScript',
      prerequisites: ['HTML Basics'],
    },
    {
      title: 'DOM Manipulation',
      shortDescription: 'Learn to interact with HTML elements using JavaScript',
      prerequisites: ['JavaScript Basics'],
    },
    {
      title: 'Responsive Design',
      shortDescription: 'Create websites that work on all device sizes',
      prerequisites: ['CSS Flexbox'],
    },
  ];

  return createRoadmapWithConcepts(
    'Web Development Fundamentals',
    'Learn the essential building blocks of modern web development',
    concepts
  );
}

// Sample roadmap: AI & Machine Learning
async function createAIRoadmap() {
  const concepts: ConceptData[] = [
    {
      title: 'Introduction to AI',
      shortDescription: 'Understanding what artificial intelligence is and its applications',
    },
    {
      title: 'Machine Learning Basics',
      shortDescription: 'Learn the fundamentals of machine learning algorithms',
      prerequisites: ['Introduction to AI'],
    },
    {
      title: 'Supervised Learning',
      shortDescription: 'Understand classification and regression algorithms',
      prerequisites: ['Machine Learning Basics'],
    },
    {
      title: 'Unsupervised Learning',
      shortDescription: 'Explore clustering and dimensionality reduction techniques',
      prerequisites: ['Machine Learning Basics'],
    },
    {
      title: 'Neural Networks',
      shortDescription: 'Introduction to artificial neural networks and deep learning',
      prerequisites: ['Supervised Learning'],
    },
    {
      title: 'Model Evaluation',
      shortDescription: 'Learn how to assess and improve model performance',
      prerequisites: ['Supervised Learning', 'Unsupervised Learning'],
    },
  ];

  return createRoadmapWithConcepts(
    'AI & Machine Learning',
    'Explore the exciting world of artificial intelligence and machine learning',
    concepts
  );
}

// Main execution
async function main() {
  try {
    console.log('Starting optimized DeepSeek content generation...');
    await Promise.all([createWebDevRoadmap(), createAIRoadmap()]);
    console.log('Content generation completed successfully!');
  } catch (error) {
    console.error('Content generation failed:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

export { createRoadmapWithConcepts, generateConceptContent };
