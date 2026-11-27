'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import ReactFlow, {
  Node,
  Edge,
  addEdge,
  Connection,
  useNodesState,
  useEdgesState,
  Controls,
  Background,
  BackgroundVariant,
  MarkerType,
} from 'reactflow';
import 'reactflow/dist/style.css';

import {
  Roadmap,
  Concept,
  ConceptDependency,
  UserProgress,
  Quiz,
} from '@/types/database.types';
import { User } from '@supabase/supabase-js';
import { ArrowLeft, BookOpen, Lock, CheckCircle2, Loader2 } from 'lucide-react';
import ConceptModal from './ConceptModal';
import Link from 'next/link';

interface RoadmapClientProps {
  roadmap: Roadmap;
  concepts: Concept[];
  dependencies: ConceptDependency[];
  userProgress: UserProgress[];
  user: User;
}

interface ConceptNode extends Node {
  data: {
    concept: Concept;
    isCompleted: boolean;
    isUnlocked: boolean;
  };
}

export default function RoadmapClient({
  roadmap,
  concepts,
  dependencies,
  userProgress,
  user,
}: RoadmapClientProps) {
  const [conceptsState, setConceptsState] = useState<Concept[]>(concepts);
  const [progressState, setProgressState] = useState<UserProgress[]>(userProgress);
  const [selectedConcept, setSelectedConcept] = useState<Concept | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isNavigatingBack, setIsNavigatingBack] = useState(false);

  const completedConceptIds = useMemo(
    () => new Set(progressState.map((progress) => progress.concept_id)),
    [progressState]
  );

  const isConceptUnlocked = useCallback(
    (conceptId: string): boolean => {
      const prerequisites = dependencies.filter((dep) => dep.concept_id === conceptId);
      if (prerequisites.length === 0) {
        return true;
      }
      return prerequisites.every((prereq) => completedConceptIds.has(prereq.prerequisite_id));
    },
    [dependencies, completedConceptIds]
  );

  const getNodePosition = useCallback(
    (conceptId: string, allConcepts: Concept[], deps: ConceptDependency[]) => {
      const dependencyMap = new Map<string, string[]>();
      allConcepts.forEach((concept) => {
        dependencyMap.set(concept.id, []);
      });

      deps.forEach((dep) => {
        dependencyMap.get(dep.concept_id)?.push(dep.prerequisite_id);
      });

      const levels = new Map<string, number>();
      const visited = new Set<string>();

      const calculateLevel = (nodeId: string): number => {
        if (visited.has(nodeId)) return levels.get(nodeId) || 0;
        visited.add(nodeId);

        const prerequisites = dependencyMap.get(nodeId) || [];
        if (prerequisites.length === 0) {
          levels.set(nodeId, 0);
          return 0;
        }

        const maxPrereqLevel = Math.max(
          ...prerequisites.map((prereqId) => calculateLevel(prereqId))
        );
        const level = maxPrereqLevel + 1;
        levels.set(nodeId, level);
        return level;
      };

      allConcepts.forEach((concept) => calculateLevel(concept.id));

      const levelGroups = new Map<number, string[]>();
      levels.forEach((level, id) => {
        if (!levelGroups.has(level)) {
          levelGroups.set(level, []);
        }
        levelGroups.get(level)?.push(id);
      });

      const level = levels.get(conceptId) || 0;
      const conceptsAtLevel = levelGroups.get(level) || [];
      const indexAtLevel = conceptsAtLevel.indexOf(conceptId);
      const totalAtLevel = conceptsAtLevel.length;

      const verticalSpacing = 200;
      const horizontalSpacing = 400;
      const centerOffset = ((totalAtLevel - 1) * horizontalSpacing) / 2;

      return {
        x: indexAtLevel * horizontalSpacing - centerOffset + 400,
        y: level * verticalSpacing + 100,
      };
    },
    []
  );

  const initialNodes: ConceptNode[] = useMemo(() => {
    return conceptsState.map((concept) => {
      const isCompleted = completedConceptIds.has(concept.id);
      const isUnlocked = isConceptUnlocked(concept.id);
      const { x, y } = getNodePosition(concept.id, conceptsState, dependencies);

      return {
        id: concept.id,
        type: 'default',
        position: { x, y },
        data: {
          concept,
          isCompleted,
          isUnlocked,
          label: (
            <div
              className={`flex items-start space-x-4 p-6 min-w-0 transition-all duration-200 ${
                isCompleted
                  ? 'bg-yellow-50 border-yellow-400 shadow-md'
                  : isUnlocked
                  ? 'bg-white border-yellow-200 shadow'
                  : 'bg-gray-100 border-gray-400 opacity-80'
              } rounded-2xl border-2 w-80 min-h-[110px]`}
              style={{
                boxShadow:
                  isCompleted || isUnlocked
                    ? '0 4px 24px 0 rgba(0,0,0,0.04)'
                    : undefined,
              }}
            >
              {isCompleted ? (
                <CheckCircle2 className="h-8 w-8 text-yellow-500 flex-shrink-0 mt-1" />
              ) : isUnlocked ? (
                <BookOpen className="h-8 w-8 text-yellow-400 flex-shrink-0 mt-1" />
              ) : (
                <Lock className="h-8 w-8 text-gray-400 flex-shrink-0 mt-1" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-bold text-lg text-gray-900 leading-tight mb-2">
                  {concept.title}
                </div>
                {concept.short_description && (
                  <div className="text-sm text-gray-500 leading-relaxed">
                    {concept.short_description}
                  </div>
                )}
              </div>
            </div>
          ),
        },
        style: {
          border: 'none',
          borderRadius: 22,
          background: 'transparent',
          boxShadow: 'none',
          cursor: isUnlocked ? 'pointer' : 'not-allowed',
          opacity: isUnlocked ? 1 : 0.7,
        },
      };
    });
  }, [conceptsState, completedConceptIds, isConceptUnlocked, getNodePosition, dependencies]);

  const initialEdges: Edge[] = useMemo(() => {
    const conceptIdSet = new Set(conceptsState.map((c) => c.id));
    return dependencies
      .filter((dep) => conceptIdSet.has(dep.concept_id) && conceptIdSet.has(dep.prerequisite_id))
      .map((dep) => ({
        id: `${dep.prerequisite_id}-${dep.concept_id}`,
        source: dep.prerequisite_id,
        target: dep.concept_id,
        type: 'smoothstep',
        animated: false,
        style: {
          stroke: '#fde68a',
          strokeWidth: 2,
          borderRadius: 8,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: '#facc15',
          width: 12,
          height: 12,
        },
      }));
  }, [dependencies, conceptsState]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    setNodes(initialNodes);
  }, [initialNodes, setNodes]);

  useEffect(() => {
    setEdges(initialEdges);
  }, [initialEdges, setEdges]);

  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge(params, eds)),
    [setEdges]
  );

  const onNodeClick = useCallback((_event: React.MouseEvent, node: ConceptNode) => {
    if (node.data.isUnlocked) {
      setSelectedConcept(node.data.concept);
      setIsModalOpen(true);
    }
  }, []);

  const handleContentUpdated = useCallback(
    (conceptId: string, articleContent: string, quiz: Quiz) => {
      setConceptsState((prev) =>
        prev.map((c) =>
          c.id === conceptId
            ? {
                ...c,
                article_content: articleContent,
                quiz: quiz as unknown as Record<string, unknown>,
              }
            : c
        )
      );
      setSelectedConcept((prev) =>
        prev && prev.id === conceptId
          ? {
              ...prev,
              article_content: articleContent,
              quiz: quiz as unknown as Record<string, unknown>,
            }
          : prev
      );
    },
    []
  );

  const handleConceptCompletion = async (conceptId: string, score: number) => {
    const response = await fetch('/api/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conceptId, quizScore: score }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      console.error('Error saving progress:', err);
      return;
    }

    const { progress } = await response.json();
    setProgressState((prev) => {
      const exists = prev.some((p) => p.concept_id === conceptId);
      if (exists) {
        return prev.map((p) => (p.concept_id === conceptId ? progress : p));
      }
      return [
        ...prev,
        progress || {
          user_id: user.id,
          concept_id: conceptId,
          quiz_score: score,
          completed_at: new Date().toISOString(),
        },
      ];
    });
  };

  return (
    <div className="h-screen flex flex-col">
      {/* Header */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-gray-200/50 px-6 py-4 shadow-sm">
        <div className="flex items-center justify-between">
          <Link
            href="/dashboard"
            prefetch={true}
            onClick={() => setIsNavigatingBack(true)}
            className="group flex items-center space-x-3 px-4 py-2 rounded-full text-sm font-semibold bg-yellow-100 text-yellow-800 hover:bg-yellow-200 transition-all duration-200 shadow-sm hover:shadow-md disabled:opacity-50"
          >
            {isNavigatingBack ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowLeft className="h-4 w-4 group-hover:-translate-x-1 transition-transform duration-200" />
            )}
            <span>{isNavigatingBack ? 'Going back...' : 'Dashboard'}</span>
          </Link>

          <div className="absolute left-1/2 transform -translate-x-1/2 flex items-center space-x-4">
            <div className="p-2 bg-yellow-100 rounded-lg">
              <BookOpen className="h-6 w-6 text-yellow-600" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-tight">
                {roadmap.title}
              </h1>
              {roadmap.description && (
                <p className="text-sm text-gray-600 mt-1 max-w-md leading-relaxed">
                  {roadmap.description}
                </p>
              )}
            </div>
          </div>

          <div className="w-32 text-right text-xs font-semibold text-gray-500">
            {completedConceptIds.size}/{conceptsState.length} nodes
          </div>
        </div>
      </header>

      {/* Roadmap Flow */}
      <div className="flex-1 bg-gradient-to-br from-yellow-50 via-white to-gray-50">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeClick={onNodeClick}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          panOnScroll
          zoomOnScroll
        >
          <Controls
            style={{
              background: 'rgba(255,255,255,0.8)',
              borderRadius: 12,
              boxShadow: '0 2px 8px 0 rgba(0,0,0,0.04)',
            }}
          />
          <Background
            variant={BackgroundVariant.Dots}
            gap={18}
            size={1.5}
            color="#fde68a"
          />
        </ReactFlow>
      </div>

      {/* Concept Modal */}
      {selectedConcept && (
        <ConceptModal
          concept={selectedConcept}
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedConcept(null);
          }}
          onComplete={handleConceptCompletion}
          onContentUpdated={handleContentUpdated}
          isCompleted={completedConceptIds.has(selectedConcept.id)}
        />
      )}
    </div>
  );
}
