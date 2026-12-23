-- A committed mutation's disposition does not change just because its entity later changes.
-- Store no record bodies here; preserve all original conflict snapshots.
CREATE TABLE sync_mutation_receipts (
  workspace_id text NOT NULL REFERENCES workspaces(id), device_id text NOT NULL,
  mutation_id text NOT NULL, request_digest text NOT NULL, server_version integer NOT NULL,
  conflict_id text REFERENCES sync_conflicts(id),
  PRIMARY KEY(workspace_id,device_id,mutation_id)
);
ALTER TABLE sync_conflicts ADD COLUMN duplicate_of text REFERENCES sync_conflicts(id);
-- Old clients had no persistent rejection receipt. Only group exact unresolved snapshots.
-- Differences in payloads (including lossless non-JSONB sidecars) always stay separate.
WITH groups AS (
  SELECT id, first_value(id) OVER (
    PARTITION BY workspace_id,device_id,entity_type,entity_id,base_version,server_version,
      client_payload,server_payload,client_payload_exact::text,server_payload_exact::text
    ORDER BY created_at,id) AS original
  FROM sync_conflicts WHERE NOT resolved
)
UPDATE sync_conflicts c SET duplicate_of=g.original
FROM groups g WHERE c.id=g.id AND g.original<>g.id;
CREATE INDEX sync_mutation_receipts_conflict ON sync_mutation_receipts(conflict_id) WHERE conflict_id IS NOT NULL;
