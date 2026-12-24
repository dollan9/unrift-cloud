-- 013_skills_plugins_library.sql
-- Additive schema for canonical UNRIFT Plugins registry and per-host deployment tracking.
-- Skills remain canonical inside workspace_entities (entity_type = 'skill') with structured metadata;
-- no skill documents are ever duplicated per connected AI host.

CREATE TABLE IF NOT EXISTS library_plugins (
  id                TEXT PRIMARY KEY,
  workspace_id      TEXT NOT NULL DEFAULT 'ws_default',
  slug              TEXT NOT NULL,
  name              TEXT NOT NULL,
  short_description TEXT NOT NULL DEFAULT '',
  documentation     TEXT NOT NULL DEFAULT '',
  version           TEXT NOT NULL DEFAULT '1.0.0',
  origin            TEXT NOT NULL DEFAULT 'custom',
  publisher         TEXT NOT NULL DEFAULT '',
  source_url        TEXT,
  creator_identity  TEXT,
  package_ref       TEXT,
  plugin_type       TEXT NOT NULL DEFAULT 'mcp',
  runtime_mode      TEXT NOT NULL DEFAULT 'local',
  supported_hosts   JSONB NOT NULL DEFAULT '[]'::jsonb,
  supported_os      JSONB NOT NULL DEFAULT '[]'::jsonb,
  required_perms    JSONB NOT NULL DEFAULT '[]'::jsonb,
  dependencies      JSONB NOT NULL DEFAULT '[]'::jsonb,
  associated_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  capabilities      JSONB NOT NULL DEFAULT '[]'::jsonb,
  distribution_json JSONB NOT NULL DEFAULT '{"scope":"all_coding_ais","assignedHosts":[]}'::jsonb,
  enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  lifecycle_state   TEXT NOT NULL DEFAULT 'available',
  verification      TEXT NOT NULL DEFAULT 'unverified',
  update_available  TEXT,
  content_hash      TEXT NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_library_plugins_ws_origin
  ON library_plugins (workspace_id, origin);

CREATE INDEX IF NOT EXISTS idx_library_plugins_ws_enabled
  ON library_plugins (workspace_id, enabled);

CREATE TABLE IF NOT EXISTS library_deployments (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL DEFAULT 'ws_default',
  artifact_kind    TEXT NOT NULL CHECK (artifact_kind IN ('skill', 'plugin')),
  artifact_id      TEXT NOT NULL,
  host_id          TEXT NOT NULL,
  delivery_method  TEXT NOT NULL,
  status           TEXT NOT NULL,
  deployed_version TEXT NOT NULL,
  content_hash     TEXT NOT NULL DEFAULT '',
  last_error       TEXT,
  last_synced_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at      TIMESTAMPTZ,
  UNIQUE (workspace_id, artifact_kind, artifact_id, host_id)
);

CREATE INDEX IF NOT EXISTS idx_library_deployments_artifact
  ON library_deployments (workspace_id, artifact_kind, artifact_id);

CREATE INDEX IF NOT EXISTS idx_library_deployments_host
  ON library_deployments (workspace_id, host_id);
