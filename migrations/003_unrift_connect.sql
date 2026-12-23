-- UNRIFT Connect — Universal Integration Marketplace, Persistent Auth & Shared AI Tool Execution (Migration 003)
-- Provider-independent schema supporting Native Official APIs, Official Remote MCP, Composio, Nango,
-- OpenAPI, Custom HTTP/GraphQL, and Webhooks with AES-256-GCM encrypted credentials and RLS.

CREATE TABLE IF NOT EXISTS connect_providers (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- 'native' | 'remote_mcp' | 'composio' | 'nango' | 'custom_http'
  label TEXT NOT NULL,
  base_url TEXT,
  encrypted_config TEXT, -- AES-256-GCM encrypted JSON (API keys, host secrets)
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'unconfigured',
  last_synced_at TIMESTAMPTZ,
  catalog_app_count INTEGER NOT NULL DEFAULT 0,
  catalog_action_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connect_providers_ws ON connect_providers(workspace_id);

CREATE TABLE IF NOT EXISTS connect_policies (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  auto_share_with_assistants BOOLEAN NOT NULL DEFAULT TRUE,
  default_access_mode TEXT NOT NULL DEFAULT 'read_write',
  require_approval_for_destructive BOOLEAN NOT NULL DEFAULT TRUE,
  max_executions_per_minute INTEGER NOT NULL DEFAULT 120,
  monthly_execution_budget INTEGER NOT NULL DEFAULT 50000,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO connect_policies (workspace_id)
VALUES ('ws_default')
ON CONFLICT (workspace_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS connect_catalog_cache (
  slug TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider_kind TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'development',
  categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  maintenance_class TEXT NOT NULL DEFAULT 'third_party_official_api',
  auth_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  managed_auth_available BOOLEAN NOT NULL DEFAULT FALSE,
  logo_url TEXT,
  docs_url TEXT,
  remote_mcp_url TEXT,
  action_count INTEGER NOT NULL DEFAULT 0,
  actions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  search_text TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connect_catalog_ws_cat ON connect_catalog_cache(workspace_id, category);
CREATE INDEX IF NOT EXISTS idx_connect_catalog_search_tsv ON connect_catalog_cache USING GIN (to_tsvector('simple', search_text));

CREATE TABLE IF NOT EXISTS connect_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  app_slug TEXT NOT NULL,
  app_name TEXT NOT NULL,
  provider_kind TEXT NOT NULL, -- 'native' | 'remote_mcp' | 'composio' | 'nango' | 'custom_http'
  label TEXT NOT NULL,
  account_identifier TEXT NOT NULL DEFAULT '',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'connected',
  auth_method TEXT NOT NULL, -- 'oauth2' | 'api_key' | 'bearer' | 'pat' | 'service_account' | 'remote_mcp_oauth' | 'composio_managed' | 'nango_managed' | 'none'
  encrypted_credentials TEXT, -- AES-256-GCM envelope; NEVER returned to clients or AI models
  external_connection_id TEXT, -- Upstream Composio/Nango connection ID if managed
  token_expires_at TIMESTAMPTZ,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  access_mode TEXT NOT NULL DEFAULT 'all_assistants',
  allowed_assistant_ids JSONB,
  allowed_project_ids JSONB,
  allowed_actions JSONB,
  denied_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_verified_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_error TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connect_accounts_ws_app ON connect_accounts(workspace_id, app_slug);
CREATE INDEX IF NOT EXISTS idx_connect_accounts_status ON connect_accounts(workspace_id, status);

CREATE TABLE IF NOT EXISTS connect_custom_connectors (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL, -- 'remote_mcp' | 'local_mcp' | 'openapi' | 'rest' | 'graphql' | 'webhook'
  category TEXT NOT NULL DEFAULT 'custom',
  endpoint_url TEXT NOT NULL,
  auth_method TEXT NOT NULL DEFAULT 'bearer',
  version TEXT NOT NULL DEFAULT '1.0.0',
  actions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  openapi_spec_summary JSONB,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_tested_at TIMESTAMPTZ,
  last_test_ok BOOLEAN,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_connect_custom_ws ON connect_custom_connectors(workspace_id);

CREATE TABLE IF NOT EXISTS connect_project_bindings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES connect_accounts(id) ON DELETE CASCADE,
  app_slug TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT 'workspace', -- 'repository' | 'folder' | 'channel' | 'deployment' | 'calendar' | 'database' | 'board' | 'workspace'
  resource_id TEXT NOT NULL DEFAULT '',
  resource_label TEXT NOT NULL DEFAULT '',
  resource_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connect_bindings_proj ON connect_project_bindings(workspace_id, project_id);
CREATE INDEX IF NOT EXISTS idx_connect_bindings_acct ON connect_project_bindings(account_id);

CREATE TABLE IF NOT EXISTS connect_oauth_states (
  state_hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  app_slug TEXT NOT NULL,
  provider_kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  code_verifier TEXT,
  redirect_uri TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connect_oauth_states_exp ON connect_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS connect_executions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  idempotency_key TEXT,
  assistant_id TEXT NOT NULL,
  assistant_name TEXT NOT NULL,
  project_id TEXT,
  account_id TEXT,
  app_slug TEXT NOT NULL,
  action_name TEXT NOT NULL,
  provider_kind TEXT NOT NULL,
  status TEXT NOT NULL, -- 'ok' | 'error' | 'denied' | 'rate_limited'
  unrift_overhead_ms INTEGER NOT NULL DEFAULT 0,
  external_latency_ms INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  summary TEXT NOT NULL DEFAULT '',
  cached_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_connect_exec_ws_created ON connect_executions(workspace_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_connect_exec_idemp ON connect_executions(workspace_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS connect_webhook_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connector_slug TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'received', -- 'received' | 'processed' | 'failed' | 'dead_letter'
  retry_count INTEGER NOT NULL DEFAULT 0,
  payload_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, connector_slug, delivery_id)
);
CREATE INDEX IF NOT EXISTS idx_connect_webhooks_ws ON connect_webhook_events(workspace_id, created_at DESC);

-- Enable Row-Level Security on all UNRIFT Connect tables (consistent with migrations 001 & 002)
ALTER TABLE connect_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_catalog_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_custom_connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_project_bindings ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE connect_webhook_events ENABLE ROW LEVEL SECURITY;
