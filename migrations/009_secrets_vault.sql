-- Secrets Vault — owner-only storage for API keys, tokens and passwords.
-- Values are AES-256-GCM encrypted envelopes (lib/connect/crypto.ts); plaintext
-- is never stored. Rows are only reachable through session-authenticated panel
-- API routes — never via the agent gateway/MCP.

CREATE TABLE IF NOT EXISTS workspace_secrets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'api_key', -- 'api_key' | 'token' | 'password' | 'other'
  endpoint TEXT,
  notes TEXT,
  encrypted_value TEXT NOT NULL, -- AES-256-GCM envelope; NEVER returned in list responses
  expires_at TIMESTAMPTZ,
  last_revealed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workspace_secrets_ws ON workspace_secrets(workspace_id);
