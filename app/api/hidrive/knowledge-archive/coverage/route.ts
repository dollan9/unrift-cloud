import {getCurrentSession} from "@/lib/auth/current";
import {json} from "@/lib/api/respond";
import {pgQuery} from "@/lib/storage/pg";
import {KINDS} from "@/lib/knowledge-archive/contract";
export const dynamic="force-dynamic", runtime="nodejs";
// No tokens, source values, identifiers or private archive names are returned. This
// is an explicit owner diagnostic, not part of the ordinary status polling loop.
export async function GET(){
  if(!await getCurrentSession())return json({error:"Owner session required."},401);
  try{
    const r=await pgQuery(`WITH coverage AS (
      SELECT CASE WHEN e.entity_type=ANY($2::text[]) THEN e.entity_type ELSE 'excluded types' END AS kind,
        CASE WHEN e.deleted THEN 'tombstone'
          WHEN NOT(e.entity_type=ANY($2::text[])) THEN 'outside_recovery_scope'
          WHEN e.entity_type<>'project' AND e.project_id IS NOT NULL AND p.entity_id IS NULL THEN 'missing_project'
          WHEN e.entity_type<>'project' AND e.project_id IS NOT NULL AND (p.deleted OR pr.version=p.version) THEN 'excluded_project'
          WHEN rv.version=e.version THEN rv.reason
          WHEN v.version=e.version AND v.projection_version=2 THEN 'verified_v2'
          WHEN m.version=e.version AND m.projection_version=2 THEN 'awaiting_receipt'
          ELSE 'awaiting_v2_projection' END AS status,
        pg_column_size(e.payload)::bigint AS indexed_bytes
      FROM workspace_entities e
      LEFT JOIN workspace_entities p ON p.workspace_id=e.workspace_id AND p.entity_type='project' AND p.entity_id=e.project_id
      LEFT JOIN knowledge_archive_review pr ON pr.workspace_id=e.workspace_id AND pr.kind='project' AND pr.entity_id=e.project_id
      LEFT JOIN knowledge_archive_review rv ON rv.workspace_id=e.workspace_id AND rv.kind=e.entity_type AND rv.entity_id=e.entity_id
      LEFT JOIN knowledge_archive_members m ON m.workspace_id=e.workspace_id AND m.kind=e.entity_type AND m.entity_id=e.entity_id
      LEFT JOIN knowledge_archive_published v ON v.workspace_id=e.workspace_id AND v.kind=e.entity_type AND v.entity_id=e.entity_id
      WHERE e.workspace_id=$1)
      SELECT kind,status,count(*)::int records,sum(indexed_bytes)::text AS indexed_bytes FROM coverage GROUP BY kind,status ORDER BY kind,status`,["ws_default",KINDS]);
    return json({scope:"Eligible canonical workspace recovery",unit:"unique current records",bytes:"PostgreSQL stored JSONB bytes; not HiDrive usage",byKind:r.rows.map(x=>({kind:x.kind,status:x.status,records:x.records,indexedBytes:Number(x.indexed_bytes)}))});
  }catch{return json({error:"Recovery coverage unavailable."},503);}
}
