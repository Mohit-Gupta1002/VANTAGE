export interface PgMigration {
  version: number;
  name: string;
  sql: string;
}

export const POSTGRES_MIGRATIONS: PgMigration[] = [
  {
    version: 1,
    name: "core_opportunities_signals_tracker",
    sql: `
      CREATE TABLE IF NOT EXISTS opportunities (
        id TEXT PRIMARY KEY,
        canonical_key TEXT UNIQUE,
        original_source_url TEXT,
        content_fingerprint TEXT,
        source_id TEXT,
        title TEXT NOT NULL,
        organization TEXT,
        category TEXT NOT NULL,
        geography TEXT NOT NULL,
        remote_availability TEXT,
        published_at TEXT,
        deadline TEXT,
        retrieved_at TEXT NOT NULL,
        last_verified_at TEXT NOT NULL,
        freshness_status TEXT NOT NULL,
        is_expired BOOLEAN NOT NULL DEFAULT FALSE,
        is_sample_data BOOLEAN NOT NULL DEFAULT FALSE,
        total_score INTEGER NOT NULL DEFAULT 0,
        payload_json JSONB NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pg_opp_source ON opportunities(source_id);
      CREATE INDEX IF NOT EXISTS idx_pg_opp_url ON opportunities(original_source_url);
      CREATE INDEX IF NOT EXISTS idx_pg_opp_fp ON opportunities(content_fingerprint);
      CREATE INDEX IF NOT EXISTS idx_pg_opp_deadline ON opportunities(deadline);
      CREATE INDEX IF NOT EXISTS idx_pg_opp_score ON opportunities(total_score DESC, retrieved_at DESC);

      CREATE TABLE IF NOT EXISTS signals (
        id TEXT PRIMARY KEY,
        canonical_key TEXT UNIQUE,
        source_id TEXT,
        source_url TEXT NOT NULL,
        domain TEXT NOT NULL,
        published_at TEXT NOT NULL,
        retrieved_at TEXT NOT NULL,
        freshness_status TEXT NOT NULL,
        evidence_quality INTEGER NOT NULL DEFAULT 0,
        is_sample_data BOOLEAN NOT NULL DEFAULT FALSE,
        payload_json JSONB NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pg_sig_domain ON signals(domain);
      CREATE INDEX IF NOT EXISTS idx_pg_sig_url ON signals(source_url);

      CREATE TABLE IF NOT EXISTS source_health (
        source_id TEXT PRIMARY KEY,
        payload_json JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS ingestion_runs (
        run_id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saved_opportunities (
        id TEXT PRIMARY KEY,
        opportunity_id TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_profiles (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: "pgvector_chunks_and_embedding_cache",
    sql: `
      CREATE EXTENSION IF NOT EXISTS vector;

      CREATE TABLE IF NOT EXISTS document_chunks (
        chunk_id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL,
        doc_kind TEXT NOT NULL,
        section TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        is_expired BOOLEAN NOT NULL DEFAULT FALSE,
        domains TEXT[] NOT NULL DEFAULT '{}',
        category TEXT NOT NULL DEFAULT '',
        geography TEXT NOT NULL DEFAULT '',
        freshness_status TEXT NOT NULL DEFAULT 'live',
        embedding_model TEXT,
        embedding_space TEXT,
        embedding_dimension INTEGER,
        embedding_hash_256 vector(256),
        embedding_neural_768 vector(768),
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pg_chunks_doc ON document_chunks(doc_id);
      CREATE INDEX IF NOT EXISTS idx_pg_chunks_kind_exp ON document_chunks(doc_kind, is_expired);
      CREATE INDEX IF NOT EXISTS idx_pg_chunks_model ON document_chunks(embedding_model, embedding_space);
      CREATE INDEX IF NOT EXISTS idx_pg_chunks_vec_hash_256
        ON document_chunks USING hnsw (embedding_hash_256 vector_cosine_ops);
      CREATE INDEX IF NOT EXISTS idx_pg_chunks_vec_neural_768
        ON document_chunks USING hnsw (embedding_neural_768 vector_cosine_ops);

      CREATE TABLE IF NOT EXISTS embedding_cache (
        cache_key TEXT PRIMARY KEY,
        model_id TEXT NOT NULL,
        embedding_dimension INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        vector_json JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_pg_emb_cache_model ON embedding_cache(model_id, content_hash);
    `,
  },
  {
    version: 3,
    name: "research_history_sessions_memory_feedback",
    sql: `
      CREATE TABLE IF NOT EXISTS research_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        objective TEXT NOT NULL,
        execution_mode TEXT NOT NULL,
        retrieval_mode TEXT NOT NULL,
        evidence_status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pg_hist_user ON research_history(user_id, workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_sessions (
        session_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        app_name TEXT NOT NULL,
        mode TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pg_sess_user ON agent_sessions(user_id, workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS user_feedback (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        action TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pg_fb_user ON user_feedback(user_id, target_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_memory (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        memory_key TEXT NOT NULL,
        confirmed BOOLEAN NOT NULL DEFAULT FALSE,
        consent_granted BOOLEAN NOT NULL DEFAULT FALSE,
        expires_at TEXT,
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pg_mem_user_tier ON agent_memory(user_id, workspace_id, tier, updated_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_pg_mem_unique_key ON agent_memory(user_id, workspace_id, tier, memory_key);
    `,
  },
  {
    version: 4,
    name: "knowledge_graph_entities_and_edges",
    sql: `
      CREATE TABLE IF NOT EXISTS kg_entities (
        id TEXT PRIMARY KEY,
        normalized_key TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pg_kg_ent_type ON kg_entities(entity_type, normalized_key);

      CREATE TABLE IF NOT EXISTS kg_edges (
        id TEXT PRIMARY KEY,
        source_entity_id TEXT NOT NULL REFERENCES kg_entities(id) ON DELETE CASCADE,
        target_entity_id TEXT NOT NULL REFERENCES kg_entities(id) ON DELETE CASCADE,
        relation_type TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        weight DOUBLE PRECISION NOT NULL DEFAULT 1.0,
        updated_at TEXT NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pg_kg_edge_src ON kg_edges(source_entity_id, relation_type);
      CREATE INDEX IF NOT EXISTS idx_pg_kg_edge_tgt ON kg_edges(target_entity_id, relation_type);
    `,
  },
];
