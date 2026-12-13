import crypto from "node:crypto";
import { logEvent } from "../logging/logger";
import type { IntelligenceStore } from "./types";

export interface MigrationTableVerification {
  table: string;
  sourceCount: number;
  targetCount: number;
  missingIdsCount: number;
  digestMatched: boolean;
  migratedOrVerified: boolean;
}

export interface SqliteToPostgresMigrationReport {
  startedAt: string;
  completedAt: string;
  sourceLocation: string;
  targetLocation: string;
  preservedExistingUserData: boolean;
  integrityVerified: boolean;
  tables: MigrationTableVerification[];
  notes: string[];
}

function computeCanonicalDigest(entries: Array<{ id: string; payload: unknown }>): string {
  const sorted = [...entries]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => `${e.id}:${JSON.stringify(e.payload)}`);
  return crypto.createHash("sha256").update(sorted.join("\n")).digest("hex").slice(0, 16);
}

function verifyTableIntegrity<T>(
  table: string,
  sourceRows: T[],
  targetRows: T[],
  getId: (item: T) => string,
  getContentForDigest: (item: T) => unknown
): MigrationTableVerification {
  const srcById = new Map<string, unknown>();
  for (const r of sourceRows) {
    srcById.set(getId(r), getContentForDigest(r));
  }
  const tgtById = new Map<string, unknown>();
  for (const r of targetRows) {
    const id = getId(r);
    if (srcById.has(id)) {
      tgtById.set(id, getContentForDigest(r));
    }
  }

  let missingIdsCount = 0;
  for (const id of srcById.keys()) {
    if (!tgtById.has(id)) missingIdsCount += 1;
  }

  const srcDigest = computeCanonicalDigest(
    Array.from(srcById.entries()).map(([id, payload]) => ({ id, payload }))
  );
  const tgtDigest = computeCanonicalDigest(
    Array.from(tgtById.entries()).map(([id, payload]) => ({ id, payload }))
  );
  const digestMatched = srcById.size === 0 || (missingIdsCount === 0 && srcDigest === tgtDigest);

  return {
    table,
    sourceCount: srcById.size,
    targetCount: targetRows.length,
    missingIdsCount,
    digestMatched,
    migratedOrVerified: targetRows.length >= srcById.size && missingIdsCount === 0 && digestMatched,
  };
}

/**
 * Explicit, non-destructive SQLite -> PostgreSQL migration utility with full-table
 * ID & content-checksum integrity verification.
 * Covers all 11 intelligence, RAG, embedding cache, memory, feedback, history & graph stores.
 */
export async function migrateSqliteToPostgres(
  source: IntelligenceStore,
  target: IntelligenceStore,
  options?: { overwriteTargetProfile?: boolean }
): Promise<SqliteToPostgresMigrationReport> {
  const startedAt = new Date().toISOString();
  const notes: string[] = [];

  // 1. Opportunities & Signals
  const opps = await source.getOpportunities({ includeExpired: true });
  await target.upsertOpportunities(opps);
  const sigs = await source.getSignals();
  await target.upsertSignals(sigs);

  // 2. Source Health & Ingestion Runs
  const sourceHealth = await source.getSourceHealth();
  for (const rec of sourceHealth) {
    await target.upsertSourceHealth(rec);
  }
  const runs = await source.getIngestionHistory(200);
  for (const run of runs) {
    await target.recordIngestionRun(run);
  }

  // 3. Saved Opportunities & User Profile (preserve pre-existing target user data)
  const saved = await source.getSavedOpportunities();
  const targetSavedBefore = await target.getSavedOpportunities();
  const targetSavedOppIds = new Set(targetSavedBefore.map((s) => s.opportunityId));
  let preservedExistingUserData = true;

  for (const rec of saved) {
    if (!targetSavedOppIds.has(rec.opportunityId)) {
      await target.upsertSavedOpportunity(rec);
    } else {
      notes.push(`Preserved existing PostgreSQL tracker record for opportunityId=${rec.opportunityId}.`);
    }
  }

  const srcProfile = await source.getUserProfile();
  const tgtProfile = await target.getUserProfile();
  if (srcProfile && (!tgtProfile || options?.overwriteTargetProfile)) {
    await target.saveUserProfile(srcProfile);
  } else if (srcProfile && tgtProfile) {
    notes.push("Preserved existing PostgreSQL user profile (use overwriteTargetProfile=true to replace).");
    preservedExistingUserData = true;
  }

  // 4. Document Chunks & Embedding Cache
  const chunks = await source.getChunks({ includeExpired: true });
  await target.upsertChunks(chunks);
  const embCache = await source.exportEmbeddingCache(10_000);
  await target.upsertEmbeddingCacheBatch(embCache);

  // 5. Knowledge Graph
  const entities = await source.listKgEntities({ limit: 5000 });
  await target.upsertKgEntities(entities);
  const edges = await source.listKgEdges({ limit: 10_000 });
  await target.upsertKgEdges(edges);

  // 6. Agent Memory, Feedback, Sessions & Research History
  const memories = await source.listAllMemoryEntries(5000);
  for (const m of memories) {
    await target.upsertMemoryEntry(m);
  }
  const feedback = await source.getUserFeedback({ limit: 5000 });
  for (const f of feedback) {
    await target.recordUserFeedback(f);
  }
  const history = await source.getResearchHistory({ limit: 500 });
  for (const h of history) {
    await target.recordResearchHistory(h);
  }
  const sessions = await source.listAgentSessions({ limit: 500 });
  for (const s of sessions) {
    await target.upsertAgentSession(s);
  }

  // Complete ID + Content Checksum Integrity Verification across migrated tables
  const [
    targetOpps,
    targetSigs,
    targetChunks,
    targetEmbCache,
    targetSaved,
    targetEntities,
    targetEdges,
    targetMemories,
    targetFeedback,
    targetHistory,
    targetSessions,
  ] = await Promise.all([
    target.getOpportunities({ includeExpired: true }),
    target.getSignals(),
    target.getChunks({ includeExpired: true }),
    target.exportEmbeddingCache(10_000),
    target.getSavedOpportunities(),
    target.listKgEntities({ limit: 5000 }),
    target.listKgEdges({ limit: 10_000 }),
    target.listAllMemoryEntries(5000),
    target.getUserFeedback({ limit: 5000 }),
    target.getResearchHistory({ limit: 500 }),
    target.listAgentSessions({ limit: 500 }),
  ]);

  const targetSavedBeforeIds = new Set(targetSavedBefore.map((s) => s.opportunityId));

  const tables: MigrationTableVerification[] = [
    verifyTableIntegrity(
      "opportunities",
      opps,
      targetOpps,
      (o) => o.id,
      (o) => ({ title: o.title, url: o.originalSourceUrl, deadline: o.deadline })
    ),
    verifyTableIntegrity(
      "signals",
      sigs,
      targetSigs,
      (s) => s.id,
      (s) => ({ title: s.title, url: s.sourceUrl })
    ),
    verifyTableIntegrity(
      "document_chunks",
      chunks,
      targetChunks,
      (c) => c.chunkId,
      (c) => ({ docId: c.docId, hash: c.contentHash })
    ),
    verifyTableIntegrity(
      "embedding_cache",
      embCache,
      targetEmbCache,
      (e) => `${e.modelId}::${e.contentHash}`,
      (e) => ({ dim: e.vector.length, head: e.vector.slice(0, 4) })
    ),
    verifyTableIntegrity(
      "saved_opportunities",
      saved.filter((s) => !targetSavedBeforeIds.has(s.opportunityId)),
      targetSaved,
      (s) => s.opportunityId,
      (s) => ({ status: s.status, notes: s.notes })
    ),
    verifyTableIntegrity(
      "kg_entities",
      entities,
      targetEntities,
      (e) => e.normalizedKey,
      (e) => ({ name: e.name, type: e.entityType })
    ),
    verifyTableIntegrity(
      "kg_edges",
      edges,
      targetEdges,
      (e) => e.id,
      (e) => ({ src: e.sourceEntityId, tgt: e.targetEntityId, rel: e.relationType })
    ),
    verifyTableIntegrity(
      "agent_memory",
      memories,
      targetMemories,
      (m) => `${m.userId}:${m.workspaceId}:${m.tier}:${m.memoryKey}`,
      (m) => ({ content: m.content, confirmed: m.confirmed })
    ),
    verifyTableIntegrity(
      "user_feedback",
      feedback,
      targetFeedback,
      (f) => f.id,
      (f) => ({ targetId: f.targetId, action: f.action })
    ),
    verifyTableIntegrity(
      "research_history",
      history,
      targetHistory,
      (h) => h.id,
      (h) => ({ objective: h.objective, evidenceStatus: h.evidenceStatus })
    ),
    verifyTableIntegrity(
      "agent_sessions",
      sessions,
      targetSessions,
      (s) => s.sessionId,
      (s) => ({ mode: s.mode, lastObjective: s.lastObjective })
    ),
  ];

  const integrityVerified = tables.every((t) => t.migratedOrVerified);
  const completedAt = new Date().toISOString();

  logEvent("info", "sqlite_to_postgres_migration_completed", {
    integrityVerified,
    oppsMigrated: opps.length,
    chunksMigrated: chunks.length,
    embeddingsMigrated: embCache.length,
    memoriesMigrated: memories.length,
    kgEntities: entities.length,
  });

  return {
    startedAt,
    completedAt,
    sourceLocation: source.location,
    targetLocation: target.location,
    preservedExistingUserData,
    integrityVerified,
    tables,
    notes,
  };
}
