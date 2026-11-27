export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
}

export type CacheStatus = 'memory-hit' | 'db-hit' | 'miss' | 'coalesced';

/**
 * Bounded LRU + TTL in-memory cache with in-flight promise deduplication
 * to prevent duplicate upstream DeepSeek calls for identical prompts.
 */
export class GenerationCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();

  constructor(
    private readonly maxEntries = 200,
    private readonly ttlMs = 60 * 60 * 1000
  ) {}

  static buildKey(parts: Array<string | undefined>): string {
    return parts
      .map((part) => (part ?? '').trim().toLowerCase().replace(/\s+/g, ' '))
      .join('::');
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }

    // Refresh recency for LRU ordering
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.ttlMs): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    const now = Date.now();
    this.store.set(key, {
      value,
      createdAt: now,
      expiresAt: now + ttlMs,
    });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.inflight.clear();
  }

  size(): number {
    return this.store.size;
  }

  /**
   * Return cached value, coalesce an in-flight computation, or execute factory once.
   */
  async getOrCompute(
    key: string,
    factory: () => Promise<T>,
    options: { forceRefresh?: boolean } = {}
  ): Promise<{ value: T; cacheStatus: CacheStatus }> {
    if (!options.forceRefresh) {
      const cached = this.get(key);
      if (cached !== null) {
        return { value: cached, cacheStatus: 'memory-hit' };
      }

      const pending = this.inflight.get(key);
      if (pending) {
        const value = await pending;
        return { value, cacheStatus: 'coalesced' };
      }
    }

    const promise = factory()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    const value = await promise;
    return { value, cacheStatus: 'miss' };
  }
}

export interface CachedConceptContent {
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

// Persist singleton across Next.js hot reloads in development
const globalForCache = globalThis as unknown as {
  __knowledgeTreeConceptCache?: GenerationCache<CachedConceptContent>;
};

export const conceptContentCache =
  globalForCache.__knowledgeTreeConceptCache ??
  (globalForCache.__knowledgeTreeConceptCache = new GenerationCache<CachedConceptContent>(200, 60 * 60 * 1000));
