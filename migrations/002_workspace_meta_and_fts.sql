-- UNRIFT Cloud — Durable PostgreSQL Schema (Migration 002)
-- Adds atomic task_counters / saved_searches on workspaces, indexed search_text FTS on workspace_entities,
-- and composite indexes for high-scale search and sync queries.

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS task_counters JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS saved_searches JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE workspace_entities
  ADD COLUMN IF NOT EXISTS search_text TEXT NOT NULL DEFAULT '';

-- Backfill search_text for any pre-existing entities written by Migration 001
UPDATE workspace_entities
SET search_text = left(
  coalesce(payload->>'title', '') || ' ' ||
  coalesce(payload->>'name', '') || ' ' ||
  coalesce(payload->>'key', '') || ' ' ||
  coalesce(payload->>'summary', '') || ' ' ||
  coalesce(payload->>'description', '') || ' ' ||
  coalesce(payload->>'objective', '') || ' ' ||
  coalesce(payload->>'content', '') || ' ' ||
  coalesce(payload->>'body', '') || ' ' ||
  coalesce(payload->>'currentState', ''),
  16000
)
WHERE search_text = '';

CREATE INDEX IF NOT EXISTS idx_entities_search_tsv
  ON workspace_entities
  USING GIN (to_tsvector('simple', search_text))
  WHERE NOT deleted;

CREATE INDEX IF NOT EXISTS idx_entities_ws_type_updated
  ON workspace_entities(workspace_id, entity_type, updated_at DESC)
  WHERE NOT deleted;

CREATE INDEX IF NOT EXISTS idx_sync_changes_ws_project_seq
  ON sync_changes(workspace_id, project_id, seq ASC)
  WHERE project_id IS NOT NULL;

-- Ensure default #general channel exists in workspace_entities for fresh workspaces
INSERT INTO workspace_entities (
  workspace_id, entity_type, entity_id, project_id, version, deleted, origin_device_id, content_hash, payload, search_text
)
VALUES (
  'ws_default',
  'channel',
  'chn_general',
  NULL,
  1,
  FALSE,
  'cloud',
  'seed_chn_general_v1',
  jsonb_build_object(
    'id', 'chn_general',
    'slug', 'general',
    'name', 'general',
    'description', 'Workspace-wide coordination, handoffs, and system events.',
    'kind', 'general',
    'projectId', NULL,
    'unreadCount', 0,
    'createdAt', NOW(),
    'updatedAt', NOW()
  ),
  'general Workspace-wide coordination, handoffs, and system events.'
)
ON CONFLICT (workspace_id, entity_type, entity_id) DO NOTHING;

INSERT INTO schema_migrations (version)
VALUES ('002_workspace_meta_and_fts')
ON CONFLICT (version) DO NOTHING;
