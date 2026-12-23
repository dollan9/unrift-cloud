-- No provider requests, background grants, transfers or consent changes on upgrade.
ALTER TABLE knowledge_archive_state
  ADD COLUMN recovery_optin boolean NOT NULL DEFAULT false,
  ADD COLUMN recovery_scan_kind integer NOT NULL DEFAULT 0,
  ADD COLUMN recovery_scan_after text NOT NULL DEFAULT '',
  ADD COLUMN recovery_seal bigint;
ALTER TABLE knowledge_archive_members ADD COLUMN projection_version integer NOT NULL DEFAULT 1;
CREATE TABLE knowledge_archive_review (
  workspace_id text NOT NULL REFERENCES knowledge_archive_state(workspace_id),
  kind text NOT NULL, entity_id text NOT NULL, version integer NOT NULL, reason text NOT NULL,
  PRIMARY KEY(workspace_id,kind,entity_id)
);
CREATE TABLE knowledge_archive_published (
  workspace_id text NOT NULL REFERENCES knowledge_archive_state(workspace_id),
  kind text NOT NULL, entity_id text NOT NULL, project_id text, version integer NOT NULL, projection_version integer NOT NULL,
  PRIMARY KEY(workspace_id,kind,entity_id)
);
CREATE TABLE knowledge_archive_parent_queue (
  workspace_id text NOT NULL REFERENCES knowledge_archive_state(workspace_id),
  parent_kind text NOT NULL, parent_id text NOT NULL, after_kind text NOT NULL DEFAULT '', after_id text NOT NULL DEFAULT '',
  PRIMARY KEY(workspace_id,parent_kind,parent_id)
);
ALTER TABLE knowledge_archive_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_archive_published ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_archive_parent_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_mutation_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON knowledge_archive_review,knowledge_archive_published,knowledge_archive_parent_queue,sync_mutation_receipts FROM PUBLIC;
DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
    EXECUTE format('REVOKE ALL ON knowledge_archive_review,knowledge_archive_published,knowledge_archive_parent_queue,sync_mutation_receipts FROM %I',r);
  END IF; END LOOP; END $$;
