-- UNRIFT Cloud — Durable PostgreSQL Schema (Migration 001)
-- Supports multi-instance Vercel serverless, ACID transactions, optimistic locking,
-- strict workspace isolation, monotonic sync cursors, tombstones, and conflict tracking.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_email TEXT,
  sync_seq BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO workspaces (id, name)
VALUES ('ws_default', 'Default Workspace')
ON CONFLICT (id) DO NOTHING;

-- Integration identities & hashed Bearer/refresh tokens
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  assistant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  host_id TEXT NOT NULL,
  host_label TEXT NOT NULL,
  method TEXT NOT NULL,
  profile TEXT NOT NULL,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_project_ids JSONB,
  status TEXT NOT NULL,
  token_hash TEXT,
  token_prefix TEXT,
  refresh_token_hash TEXT,
  token_expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_op TEXT,
  last_latency_ms INTEGER,
  request_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connections_workspace ON connections(workspace_id);
CREATE INDEX IF NOT EXISTS idx_connections_token_hash ON connections(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_connections_refresh_hash ON connections(refresh_token_hash) WHERE refresh_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
  grant_types JSONB NOT NULL DEFAULT '["authorization_code","refresh_token"]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  code_challenge_method TEXT NOT NULL DEFAULT 'S256',
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires_at);

-- Registered first-party Desktop devices (deduplicated by installation_id)
CREATE TABLE IF NOT EXISTS desktop_devices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  installation_id TEXT NOT NULL UNIQUE,
  connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  account_name TEXT NOT NULL,
  account_email TEXT NOT NULL,
  workspace_name TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  app_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'online',
  sync_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_sync_seq BIGINT NOT NULL DEFAULT 0,
  last_sync_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_desktop_devices_workspace ON desktop_devices(workspace_id);
CREATE INDEX IF NOT EXISTS idx_desktop_devices_connection ON desktop_devices(connection_id);

-- Canonical row-per-entity durable storage for ALL workspace & intelligence records:
-- project, milestone, task, document, memory, knowledge, rule, skill,
-- software_intel, domain_intel, lesson, failure, decision, checkpoint, handoff,
-- channel, message, database, db_record, artifact, approval, automation, assistant, preference
CREATE TABLE IF NOT EXISTS workspace_entities (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  project_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  origin_device_id TEXT,
  content_hash TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_entities_ws_type ON workspace_entities(workspace_id, entity_type) WHERE NOT deleted;
CREATE INDEX IF NOT EXISTS idx_entities_ws_project ON workspace_entities(workspace_id, project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entities_ws_updated ON workspace_entities(workspace_id, updated_at DESC);

-- Append-only transactional synchronization log with monotonic global seq & idempotency
CREATE TABLE IF NOT EXISTS sync_changes (
  seq BIGSERIAL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  project_id TEXT,
  op TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
  version INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  client_mutation_id TEXT,
  content_hash TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sync_changes_ws_seq ON sync_changes(workspace_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_sync_changes_entity ON sync_changes(workspace_id, entity_type, entity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sync_changes_idemp
  ON sync_changes(workspace_id, device_id, client_mutation_id)
  WHERE client_mutation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS sync_conflicts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  base_version INTEGER NOT NULL,
  server_version INTEGER NOT NULL,
  client_payload JSONB NOT NULL,
  server_payload JSONB NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolution TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_ws_open ON sync_conflicts(workspace_id, resolved);

-- Persistent object storage index (private Vercel Blob / S3 compatible)
CREATE TABLE IF NOT EXISTS stored_objects (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT,
  storage_provider TEXT NOT NULL,
  object_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stored_objects_ws ON stored_objects(workspace_id, project_id);

-- Durable audit log
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  correlation_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  project_id TEXT,
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_ws_at ON audit_log(workspace_id, at DESC);

-- Workspace event journal
CREATE TABLE IF NOT EXISTS workspace_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  project_id TEXT,
  actor_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_events_ws_at ON workspace_events(workspace_id, at DESC);

INSERT INTO schema_migrations (version)
VALUES ('001_unrift_cloud_schema')
ON CONFLICT (version) DO NOTHING;
