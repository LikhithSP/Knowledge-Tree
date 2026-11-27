'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Roadmap } from '@/types/database.types';
import { User } from '@supabase/supabase-js';
import { BookOpen, LogOut, User as UserIcon, Search, Loader2, Sparkles, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';


interface DashboardSummary {
  topicsCompleted: number;
  quizzesCompleted: number;
  hoursCompleted: number;
  totalTopics: number;
  history: Array<{
    id: string;
    title: string;
    date: string;
    score?: number;
  }>;
}

interface DashboardClientProps {
  roadmaps: Roadmap[];
  user: User;
  summary: DashboardSummary;
}

export default function DashboardClient({ roadmaps, user, summary }: DashboardClientProps) {
  const router = useRouter();
  const supabase = createClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [navigatingTo, setNavigatingTo] = useState<string | null>(null);
  const [isGeneratorOpen, setIsGeneratorOpen] = useState(false);
  const [topicInput, setTopicInput] = useState('');
  const [nodeCountInput, setNodeCountInput] = useState(6);
  const [difficultyInput, setDifficultyInput] = useState<'beginner' | 'intermediate' | 'advanced'>('beginner');
  const [eagerContent, setEagerContent] = useState(false);
  const [isGeneratingRoadmap, setIsGeneratingRoadmap] = useState(false);
  const [generatorError, setGeneratorError] = useState<string | null>(null);

  const handleGenerateRoadmap = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsGeneratingRoadmap(true);
    setGeneratorError(null);

    try {
      const response = await fetch('/api/roadmaps/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: topicInput,
          nodeCount: nodeCountInput,
          difficulty: difficultyInput,
          generateContent: eagerContent,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || 'Failed to generate roadmap');
      }

      setIsGeneratorOpen(false);
      router.push(`/roadmap/${payload.roadmap.id}`);
    } catch (error) {
      setGeneratorError(
        error instanceof Error ? error.message : 'Unable to generate roadmap.'
      );
    } finally {
      setIsGeneratingRoadmap(false);
    }
  };

  const handleLogout = async () => {
    setNavigatingTo('logout');
    await supabase.auth.signOut();
    router.push('/auth/login');
  };

  // Filter roadmaps based on search query
  const filteredRoadmaps = roadmaps.filter(roadmap =>
    roadmap.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (roadmap.description && roadmap.description.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-yellow-50 via-white to-blue-50">
  {/* ...existing code... */}
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center space-x-3">
              <Image 
                src="/logo.svg" 
                alt="Knowledge Tree Logo" 
                width={40} 
                height={40}
                className="w-10 h-10"
              />
              <h1 className="text-2xl font-bold text-gray-900">Knowledge Tree</h1>
            </div>
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2 bg-gray-100 px-3 py-2 rounded-full">
                <UserIcon className="h-4 w-4 text-gray-600" />
                <span className="text-sm text-gray-700 font-medium">{user.email}</span>
              </div>
              <button
                onClick={handleLogout}
                disabled={navigatingTo === 'logout'}
                className="flex items-center space-x-2 text-red-600 bg-red-50 transition-colors duration-200 px-3 py-2 rounded-lg hover:text-red-700 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {navigatingTo === 'logout' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LogOut className="h-4 w-4" />
                )}
                <span className="text-sm font-medium">
                  {navigatingTo === 'logout' ? 'Logging out...' : 'Logout'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-2">
            Welcome back to your learning journey!👋🏻
          </h2>
          <p className="text-lg text-gray-600 mb-6">
            Choose a roadmap to continue exploring new concepts and unlocking knowledge.
          </p>
          {/* Your Stats */}
          <div className="mb-8">
            <h3 className="text-xl font-bold text-gray-800 mb-4">Your Stats 🏆</h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
              <div className="bg-white rounded-2xl shadow p-6 flex flex-col items-center text-center border border-gray-300">
                <span className="text-3xl font-bold text-yellow-600 mb-1">{summary.topicsCompleted}</span>
                <span className="text-gray-700 font-semibold">Topics Completed</span>
                <span className="text-xs text-gray-400 mt-1">of {summary.totalTopics} total</span>
              </div>
              <div className="bg-white rounded-2xl shadow p-6 flex flex-col items-center text-center border border-gray-300">
                <span className="text-3xl font-bold text-yellow-600 mb-1">{summary.quizzesCompleted}</span>
                <span className="text-gray-700 font-semibold">Quizzes Completed</span>
              </div>
              <div className="bg-white rounded-2xl shadow p-6 flex flex-col items-center text-center border border-gray-300">
                <span className="text-3xl font-bold text-yellow-600 mb-1">{summary.hoursCompleted}</span>
                <span className="text-gray-700 font-semibold">Hours Learned</span>
              </div>
              <div className="bg-white rounded-2xl shadow p-6 flex flex-col items-center text-center border border-gray-300">
                <span className="text-3xl font-bold text-yellow-600 mb-1">{summary.history.length}</span>
                <span className="text-gray-700 font-semibold">History Entries</span>
              </div>
            </div>
          </div>
          {/* Search Bar */}
          <div className="relative max-w-md mb-8">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-5 w-5 text-gray-400" />
            </div>
            <input
              type="text"
              placeholder="Search topics, roadmaps..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-3 bg-white border border-gray-300 rounded-3xl focus:outline-none focus:ring-2 focus:ring-yellow-500 focus:border-transparent text-gray-900 placeholder-gray-500 shadow-sm"
            />
          </div>
          
          {/* Learning Path Subheading */}
          <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="text-2xl font-bold text-gray-800">Learning Path</h3>
              <p className="text-gray-600 mt-1">Choose your journey and start learning</p>
            </div>
            <button
              onClick={() => {
                setGeneratorError(null);
                setIsGeneratorOpen(true);
              }}
              className="inline-flex items-center space-x-2 px-5 py-2.5 bg-yellow-500 hover:bg-yellow-600 text-white font-semibold rounded-full shadow-sm transition-colors self-start sm:self-auto"
            >
              <Sparkles className="h-4 w-4" />
              <span>Generate AI Roadmap</span>
            </button>
          </div>
        </div>

        {/* Results count */}
        {searchQuery && (
          <div className="mb-6">
            <p className="text-sm text-gray-600">
              {filteredRoadmaps.length === 0 
                ? `No results found for "${searchQuery}"` 
                : `Found ${filteredRoadmaps.length} ${filteredRoadmaps.length === 1 ? 'roadmap' : 'roadmaps'} for "${searchQuery}"`
              }
            </p>
          </div>
        )}

        {/* Roadmaps Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {filteredRoadmaps.length > 0 ? (
            filteredRoadmaps.map((roadmap) => (
              <Link
                key={roadmap.id}
                href={`/roadmap/${roadmap.id}`}
                prefetch={true}
                className="group bg-white rounded-2xl shadow-sm hover:shadow-xl transition-all duration-200 cursor-pointer border border-gray-300 hover:border-yellow-200 hover:-translate-y-1 overflow-hidden block"
                onClick={() => setNavigatingTo(roadmap.id)}
              >
                <div className="p-8 relative">
                  {navigatingTo === roadmap.id && (
                    <div className="absolute inset-0 bg-white/80 flex items-center justify-center z-10 rounded-2xl">
                      <Loader2 className="h-8 w-8 text-yellow-600 animate-spin" />
                    </div>
                  )}
                  <div className="flex items-start mb-6">
                    <div className="bg-gradient-to-br from-yellow-400 to-yellow-500 p-4 rounded-2xl shadow-lg group-hover:shadow-yellow-200 transition-shadow duration-200">
                      <BookOpen className="h-8 w-8 text-white" />
                    </div>
                    <div className="ml-5 flex-1">
                      <h3 className="text-xl font-bold text-gray-900 group-hover:text-yellow-600 transition-colors duration-200 leading-tight">
                        {roadmap.title}
                      </h3>
                    </div>
                  </div>
                  {roadmap.description && (
                    <p className="text-gray-600 text-sm leading-relaxed mb-6 line-clamp-3">
                      {roadmap.description}
                    </p>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center px-4 py-2 rounded-full text-sm font-semibold bg-yellow-100 text-yellow-800 group-hover:bg-yellow-200 transition-colors duration-200">
                      Start Learning
                    </span>
                    <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center group-hover:bg-yellow-100 transition-colors duration-200">
                      <svg className="w-4 h-4 text-gray-600 group-hover:text-yellow-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </div>
                  </div>
                </div>
              </Link>
            ))
          ) : (
            <div className="col-span-full text-center py-16">
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-12 max-w-md mx-auto">
                <div className="bg-gray-100 p-6 rounded-2xl w-fit mx-auto mb-6">
                  {searchQuery ? (
                    <Search className="h-16 w-16 text-gray-400 mx-auto" />
                  ) : (
                    <BookOpen className="h-16 w-16 text-gray-400 mx-auto" />
                  )}
                </div>
                <h3 className="text-xl font-bold text-gray-900 mb-3">
                  {searchQuery ? `No results found for "${searchQuery}"` : 'No roadmaps available yet'}
                </h3>
                <p className="text-gray-600 leading-relaxed">
                  {searchQuery 
                    ? 'Try searching with different keywords or browse all available roadmaps.'
                    : 'Roadmaps will appear here once they are created. Check back soon to start your learning journey!'
                  }
                </p>
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="mt-4 px-4 py-2 bg-yellow-600 text-white rounded-lg hover:bg-yellow-700 transition-colors duration-200 font-medium"
                  >
                    Clear Search
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {isGeneratorOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full border border-yellow-100 overflow-hidden">
            <div className="bg-yellow-200 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-2">
                <Sparkles className="h-5 w-5 text-yellow-700" />
                <h3 className="text-lg font-bold text-gray-900">Generate AI Roadmap</h3>
              </div>
              <button
                onClick={() => setIsGeneratorOpen(false)}
                className="text-gray-700 hover:text-gray-900 rounded-full p-1"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleGenerateRoadmap} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">
                  Topic
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="e.g., Distributed Systems, TypeScript, Quantum Computing"
                  value={topicInput}
                  onChange={(e) => setTopicInput(e.target.value)}
                  className="w-full px-4 py-2.5 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-yellow-500 text-gray-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Nodes ({nodeCountInput})
                  </label>
                  <input
                    type="range"
                    min={3}
                    max={12}
                    value={nodeCountInput}
                    onChange={(e) => setNodeCountInput(Number(e.target.value))}
                    className="w-full accent-yellow-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">
                    Difficulty
                  </label>
                  <select
                    value={difficultyInput}
                    onChange={(e) =>
                      setDifficultyInput(
                        e.target.value as 'beginner' | 'intermediate' | 'advanced'
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-yellow-500 text-gray-900 bg-white"
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center space-x-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={eagerContent}
                  onChange={(e) => setEagerContent(e.target.checked)}
                  className="h-4 w-4 accent-yellow-500 rounded"
                />
                <span>
                  Pre-generate all node lessons now (unchecked = instant tree, stream on open)
                </span>
              </label>

              {generatorError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
                  {generatorError}
                </div>
              )}

              <div className="flex justify-end space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsGeneratorOpen(false)}
                  className="px-4 py-2 text-sm font-semibold text-gray-600 hover:text-gray-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isGeneratingRoadmap}
                  className="inline-flex items-center space-x-2 px-5 py-2.5 bg-yellow-500 hover:bg-yellow-600 text-white font-semibold rounded-xl disabled:opacity-50"
                >
                  {isGeneratingRoadmap && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{isGeneratingRoadmap ? 'Generating...' : 'Create Roadmap'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
