-- Migration 004: Extended catalog metadata, provider provenance, OpenAPI spec discovery, and popularity sorting
ALTER TABLE connect_catalog_cache
  ADD COLUMN IF NOT EXISTS api_base_url TEXT,
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS popularity_score INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_connect_catalog_ws_rank
  ON connect_catalog_cache(workspace_id, popularity_score DESC, action_count DESC, name ASC);
