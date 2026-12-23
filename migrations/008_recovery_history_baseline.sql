-- A current row created by a historical seed/import may have no corresponding event.
-- Backfill only ordinary recoverable workspace content. No tokens, connections, local
-- files, owner configuration, or protected data sources enter this log.
SELECT id FROM workspaces ORDER BY id FOR UPDATE;
INSERT INTO sync_changes(workspace_id,entity_type,entity_id,project_id,op,version,device_id,content_hash,payload,created_at)
SELECT e.workspace_id,e.entity_type,e.entity_id,e.project_id,
       CASE WHEN e.deleted THEN 'delete' ELSE 'upsert' END,e.version,'cloud-recovery-baseline',
       e.content_hash,e.payload,e.updated_at
FROM workspace_entities e
WHERE e.entity_type IN ('project','task','document','memory','rule','skill','lesson','mistake','solution','software','domain','preference','decision','blueprint','checkpoint','handoff','channel','message','artifact','database','milestone','graph_node','graph_edge')
AND NOT EXISTS (SELECT 1 FROM sync_changes c WHERE c.workspace_id=e.workspace_id AND c.entity_type=e.entity_type AND c.entity_id=e.entity_id AND c.version>=e.version)
ORDER BY CASE e.entity_type WHEN 'project' THEN 0 WHEN 'channel' THEN 1 WHEN 'graph_node' THEN 2 WHEN 'graph_edge' THEN 4 ELSE 3 END,e.entity_type,e.entity_id;
UPDATE workspaces w SET sync_seq=GREATEST(sync_seq,(SELECT COALESCE(MAX(seq),0) FROM sync_changes c WHERE c.workspace_id=w.id));
