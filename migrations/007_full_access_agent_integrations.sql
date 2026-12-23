-- Full Access is an owner-selected operational profile. Existing agents granted
-- that profile should have parity with newly enrolled Full Access agents.
-- Require both persisted grants to agree; never revive a revoked identity,
-- enable a suspended connection, alter token material, or widen a project grant.
UPDATE agents AS a
SET scopes = a.scopes || '["integrations:execute"]'::jsonb,
    updated_at = NOW()
FROM connections AS c
WHERE a.connection_id = c.id
  AND a.workspace_id = c.workspace_id
  AND a.assistant_id = c.assistant_id
  AND a.permission_profile = 'full_workspace'
  AND c.profile = 'full_workspace'
  AND c.category = 'agent'
  AND a.auth_state IN ('authorized', 'suspended')
  AND a.revoked_at IS NULL
  AND c.status <> 'revoked'
  AND c.revoked_at IS NULL
  AND NOT (a.scopes ? 'integrations:execute');

UPDATE connections AS c
SET scopes = c.scopes || '["integrations:execute"]'::jsonb,
    updated_at = NOW()
FROM agents AS a
WHERE a.connection_id = c.id
  AND a.workspace_id = c.workspace_id
  AND a.assistant_id = c.assistant_id
  AND a.permission_profile = 'full_workspace'
  AND c.profile = 'full_workspace'
  AND c.category = 'agent'
  AND a.auth_state IN ('authorized', 'suspended')
  AND a.revoked_at IS NULL
  AND c.status <> 'revoked'
  AND c.revoked_at IS NULL
  AND NOT (c.scopes ? 'integrations:execute');
