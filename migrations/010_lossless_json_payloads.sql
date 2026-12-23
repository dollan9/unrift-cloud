-- JSONB and text reject NUL / unmatched UTF-16 surrogate escapes, while json can
-- store their exact ASCII JSON spelling. The less common exact copy is only set
-- for affected payloads; ordinary records, indexes, IDs and cursors stay unchanged.
ALTER TABLE workspace_entities ADD COLUMN payload_exact json;
ALTER TABLE sync_changes ADD COLUMN payload_exact json;
ALTER TABLE sync_conflicts ADD COLUMN client_payload_exact json, ADD COLUMN server_payload_exact json;
