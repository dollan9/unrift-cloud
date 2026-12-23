-- Private operational metadata; never included in workspace snapshots, gateway or agent catalog.
CREATE TABLE knowledge_archive_state(
 workspace_id text PRIMARY KEY REFERENCES workspaces(id), archive_id text NOT NULL,
 enabled boolean NOT NULL DEFAULT false, account_ref text NOT NULL, remote_dir text NOT NULL,
 encrypted_grant text, cursor_seq bigint NOT NULL DEFAULT 0, queued_index bigint NOT NULL DEFAULT 0,
 queued_hash text, verified_index bigint NOT NULL DEFAULT 0, verified_hash text,
 baseline_queued boolean NOT NULL DEFAULT false, baseline_kind integer NOT NULL DEFAULT 0,baseline_after text NOT NULL DEFAULT '',baseline_start bigint,baseline_index bigint, verified_records bigint NOT NULL DEFAULT 0, grant_epoch bigint NOT NULL DEFAULT 0, lease_id text, lease_until timestamptz,
 verified_at timestamptz, last_error text, withheld_count bigint NOT NULL DEFAULT 0
);
CREATE TABLE knowledge_archive_outbox(
 workspace_id text NOT NULL REFERENCES knowledge_archive_state(workspace_id), idx bigint NOT NULL,
 record_count integer NOT NULL, digest text NOT NULL, body text NOT NULL, verified_at timestamptz, PRIMARY KEY(workspace_id,idx)
);
CREATE TABLE knowledge_archive_members(
 workspace_id text NOT NULL REFERENCES knowledge_archive_state(workspace_id), kind text NOT NULL, entity_id text NOT NULL,
 project_id text,version int NOT NULL,digest text NOT NULL,PRIMARY KEY(workspace_id,kind,entity_id)
);
CREATE INDEX knowledge_archive_members_project ON knowledge_archive_members(workspace_id,project_id);

CREATE TABLE knowledge_archive_rescan(
 workspace_id text NOT NULL REFERENCES knowledge_archive_state(workspace_id), project_id text NOT NULL,
 after_kind text NOT NULL DEFAULT '', after_id text NOT NULL DEFAULT '', PRIMARY KEY(workspace_id,project_id)
);
ALTER TABLE knowledge_archive_rescan ENABLE ROW LEVEL SECURITY;
-- These are server-only tables even if the host enables automatic public API grants.
ALTER TABLE knowledge_archive_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_archive_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_archive_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON knowledge_archive_state,knowledge_archive_outbox,knowledge_archive_members,knowledge_archive_rescan FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   EXECUTE format('REVOKE ALL ON knowledge_archive_state,knowledge_archive_outbox,knowledge_archive_members,knowledge_archive_rescan FROM %I',r);
  END IF;
 END LOOP;
END $$;
