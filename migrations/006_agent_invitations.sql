-- UNRIFT Agent Onboarding — Secure, Time-Limited, Single-Use Agent Connection Invitations
-- Allows external autonomous agents to self-register their own identity, metadata, and
-- capabilities using a short-lived one-time enrollment code (never a permanent token in prompts).

CREATE TABLE IF NOT EXISTS agent_invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  permission_profile TEXT NOT NULL DEFAULT 'full_workspace',
  allowed_project_ids JSONB,
  code_hash TEXT NOT NULL UNIQUE,
  code_prefix TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'authenticating', 'registering', 'connected', 'failed', 'expired', 'revoked')),
  connected_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  error_message TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agent_invitations_ws ON agent_invitations(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_invitations_code ON agent_invitations(code_hash);

INSERT INTO schema_migrations (version)
VALUES ('006_agent_invitations')
ON CONFLICT (version) DO NOTHING;
