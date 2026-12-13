import { logEvent } from "../logging/logger";
import type { IntelligenceStore } from "./types";

export interface MigrationTableVerification {
  table: string;
  sourceCount: number;
  targetCount: number;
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

/**
 * Explicit, non-destructive SQLite -> PostgreSQL migration utility with integrity verification.
 * Uses idempotent upserts on target PostgreSQL and preserves any existing target user profile
 * unless the source profile is absent from PostgreSQL.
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

  // 3. Saved Opportunities & User Profile (never silently discard existing target user data)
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

  // 4. Document Chunks
  const chunks = await source.getChunks({ includeExpired: true });
  await target.upsertChunks(chunks);

  // 5. Knowledge Graph
  const entities = await source.listKgEntities({ limit: 5000 });
  await target.upsertKgEntities(entities);
  const edges = await source.listKgEdges({ limit: 10_000 });
  await target.upsertKgEdges(edges);

  // 6. Research History & Sessions
  const history = await source.getResearchHistory({ limit: 500 });
  for (const h of history) {
    await target.recordResearchHistory(h);
  }
  const sessions = await source.listAgentSessions({ limit: 500 });
  for (const s of sessions) {
    await target.upsertAgentSession(s);
  }

  // Integrity verification across tables
  const targetOpps = await target.getOpportunities({ includeExpired: true });
  const targetSigs = await target.getSignals();
  const targetChunks = await target.getChunks({ includeExpired: true });
  const targetEntities = await target.listKgEntities({ limit: 5000 });
  const targetEdges = await target.listKgEdges({ limit: 10_000 });
  const targetSaved = await target.getSavedOpportunities();

  const tables: MigrationTableVerification[] = [
    {
      table: "opportunities",
      sourceCount: opps.length,
      targetCount: targetOpps.length,
      migratedOrVerified: targetOpps.length >= opps.length,
    },
    {
      table: "signals",
      sourceCount: sigs.length,
      targetCount: targetSigs.length,
      migratedOrVerified: targetSigs.length >= sigs.length,
    },
    {
      table: "document_chunks",
      sourceCount: chunks.length,
      targetCount: targetChunks.length,
      migratedOrVerified: targetChunks.length >= chunks.length,
    },
    {
      table: "saved_opportunities",
      sourceCount: saved.length,
      targetCount: targetSaved.length,
      migratedOrVerified: targetSaved.length >= saved.length,
    },
    {
      table: "kg_entities",
      sourceCount: entities.length,
      targetCount: targetEntities.length,
      migratedOrVerified: targetEntities.length >= entities.length,
    },
    {
      table: "kg_edges",
      sourceCount: edges.length,
      targetCount: targetEdges.length,
      migratedOrVerified: targetEdges.length >= edges.length,
    },
  ];

  const integrityVerified = tables.every((t) => t.migratedOrVerified);
  const completedAt = new Date().toISOString();

  logEvent("info", "sqlite_to_postgres_migration_completed", {
    integrityVerified,
    oppsMigrated: opps.length,
    chunksMigrated: chunks.length,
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
