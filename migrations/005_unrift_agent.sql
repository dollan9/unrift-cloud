-- UNRIFT Agent — Persistent Autonomous Agent Workforce, Identity, Browser Sessions,
-- Private Working Memory, Execution Instances, Cross-Agent Messaging & Access Requests.
-- Reuses canonical workspaces, connections, workspace_entities, and audit_log tables.

CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
  assistant_id TEXT,
  name TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  platform_id TEXT NOT NULL,
  platform_label TEXT NOT NULL,
  external_agent_id TEXT,
  model_name TEXT,
  role TEXT NOT NULL DEFAULT 'Autonomous Agent',
  description TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  avatar_data BYTEA,
  avatar_mime TEXT,
  permission_profile TEXT NOT NULL DEFAULT 'collaborator',
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  allowed_project_ids JSONB,
  capability_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  auth_state TEXT NOT NULL DEFAULT 'authorized' CHECK (auth_state IN ('pending', 'authorized', 'expired', 'suspended', 'revoked')),
  connection_state TEXT NOT NULL DEFAULT 'registered' CHECK (connection_state IN ('registered', 'connected', 'idle', 'disconnected', 'suspended', 'revoked', 'unknown')),
  current_task_id TEXT,
  last_activity_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agents_workspace ON agents(workspace_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agents_provider ON agents(workspace_id, provider_id);
CREATE INDEX IF NOT EXISTS idx_agents_connection ON agents(connection_id) WHERE connection_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_agents_assistant ON agents(assistant_id) WHERE assistant_id IS NOT NULL;

-- Short-lived authenticated browser sessions minted via Bearer credential exchange.
-- Strictly isolated from human owner sessions (unrift_session).
CREATE TABLE IF NOT EXISTS agent_browser_sessions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  connection_id TEXT REFERENCES connections(id) ON DELETE CASCADE,
  session_token_hash TEXT NOT NULL UNIQUE,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_browser_sessions_agent ON agent_browser_sessions(agent_id, expires_at DESC);

-- Distinct execution instances belonging to one persistent agent identity.
CREATE TABLE IF NOT EXISTS agent_execution_instances (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  task_id TEXT,
  project_id TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'waiting', 'completed', 'failed', 'suspended', 'unknown')),
  summary TEXT NOT NULL DEFAULT '',
  checkpoint_id TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_exec_agent ON agent_execution_instances(agent_id, started_at DESC);

-- Private agent working memory (distinct from canonical shared intelligence in workspace_entities).
CREATE TABLE IF NOT EXISTS agent_memories (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  project_id TEXT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'working_note',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  promoted_intelligence_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_memories_agent ON agent_memories(agent_id, updated_at DESC);

-- Real recorded agent events (zero fabricated activity).
CREATE TABLE IF NOT EXISTS agent_activity_log (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  execution_id TEXT,
  event_type TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  project_id TEXT,
  outcome TEXT NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok', 'denied', 'error', 'info')),
  detail TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_activity_agent ON agent_activity_log(agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_activity_ws ON agent_activity_log(workspace_id, created_at DESC);

-- Structured agent-to-agent messages, collaboration requests, delegations, and handoff notices.
CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  from_agent_id TEXT,
  from_name TEXT NOT NULL,
  to_agent_id TEXT,
  project_id TEXT,
  task_id TEXT,
  handoff_id TEXT,
  kind TEXT NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'collaboration', 'review_request', 'delegation', 'handoff', 'blocker', 'finding')),
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'completed', 'declined')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_messages_to ON agent_messages(workspace_id, to_agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_messages_from ON agent_messages(workspace_id, from_agent_id, created_at DESC);

-- Pending authorization requests initiated by external autonomous agents.
CREATE TABLE IF NOT EXISTS agent_access_requests (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_name TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  platform_id TEXT NOT NULL,
  external_agent_id TEXT,
  role TEXT NOT NULL DEFAULT 'Autonomous Agent',
  description TEXT NOT NULL DEFAULT '',
  requested_profile TEXT NOT NULL DEFAULT 'collaborator',
  requested_scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  requested_project_ids JSONB,
  callback_info TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  approved_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_requests_ws_status ON agent_access_requests(workspace_id, status, created_at DESC);

INSERT INTO schema_migrations (version)
VALUES ('005_unrift_agent')
ON CONFLICT (version) DO NOTHING;
