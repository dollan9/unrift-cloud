import type {PoolClient} from "pg";
import {nativeSchema,NATIVE_SCHEMA,parentNativeKind} from "@/lib/storage/native-recovery";
import {share,type Source} from "./contract";

export interface NativeParentRef {kind:string;id:string}
const WS="ws_default";
const identity=(ref:NativeParentRef)=>JSON.stringify([ref.kind,ref.id]);

/**
 * Return only schema-declared relations (plus the inherited canonical project).
 * A null result means invalid/unresolvable relations, not a parentless record.
 * Pass the canonical envelope project for rows without a direct project column.
 */
export function nativeParentRefs(kind:string,data:Record<string,unknown>,project?:string|null):NativeParentRef[]|null{
  const schema=nativeSchema(kind);
  if(!schema)return [];
  const ownProject=data.project_id??data.projectId;
  if(ownProject!==undefined&&ownProject!==null&&(typeof ownProject!=="string"||!ownProject))return null;
  const scoped=project===undefined?(ownProject??null):project;
  if(scoped!==null&&(typeof scoped!=="string"||!scoped))return null;
  if(Object.hasOwn(data,"project_id")&&data.project_id!==scoped)return null;
  if(Object.hasOwn(data,"projectId")&&data.projectId!==scoped)return null;
  const refs=new Map<string,NativeParentRef>();
  const add=(parent:NativeParentRef)=>refs.set(identity(parent),parent);
  for(const relation of schema.parents){
    const value=data[relation.column],column=schema.columns.find(c=>c.name===relation.column);
    const parentKind=parentNativeKind(relation.table);
    if(!parentKind||!column||relation.key!==(parentKind==="project"?"id":nativeSchema(parentKind)?.key))return null;
    if(value===null||value===undefined){if(column.nullable)continue;return null;}
    if(typeof value!=="string"||!value)return null;
    if(parentKind==="project"&&value!==scoped)return null;
    add({kind:parentKind,id:value});
  }
  if(scoped)add({kind:"project",id:scoped});
  return [...refs.values()];
}

/** Check the whole ancestor DAG within the caller's consistent transaction.
 * Shareability of a child cannot be established by that child's fields alone.
 * The bounds fail closed on malformed cyclic or pathologically deep chains.
 */
export async function nativeAncestorsEligible(tx:PoolClient,row:Source):Promise<boolean>{
  if(!nativeSchema(row.kind))return true;
  const seen=new Set<string>(),active=new Set<string>();
  let fetched=0;
  async function visit(current:Source,depth:number):Promise<boolean>{
    const key=identity(current);
    if(depth>64||active.has(key)||!share(current).record)return false;
    if(seen.has(key))return true;
    active.add(key);
    const refs=nativeParentRefs(current.kind,current.payload,current.project);
    if(!refs)return false;
    for(const ref of refs){
      if(++fetched>256)return false;
      const parent=(await tx.query(
        `SELECT entity_type AS kind,entity_id AS id,project_id AS project,version,deleted,COALESCE(payload_exact,payload::json) AS payload
         FROM workspace_entities WHERE workspace_id=$1 AND entity_type=$2 AND entity_id=$3`,
        [WS,ref.kind,ref.id])).rows[0] as Source|undefined;
      if(!parent||parent.kind!==ref.kind||parent.id!==ref.id||parent.deleted||
        (Object.hasOwn(parent.payload,"id")&&parent.payload.id!==parent.id)||
        (ref.kind==="project"?parent.id!==current.project:parent.project!==current.project))return false;
      if(!await visit(parent,depth+1))return false;
    }
    active.delete(key);seen.add(key);return true;
  }
  return visit(row,0);
}

export interface NativeChildKey extends NativeParentRef {project:string|null;version:number;deleted:boolean}
const CHILD_PAGE=100;
/** A key-only, deterministic page of immediate dependents. Queue each affected
 * child as its own visibility event to reach descendants without recursion in
 * the cursor query. Never interpolate caller-controlled SQL names.
 * Cursor is the previous page's last (kind,id), not a mutable row offset.
 */
export async function affectedNativeChildren(tx:PoolClient,row:NativeParentRef,after?:NativeParentRef):Promise<{rows:NativeChildKey[];next:NativeParentRef|null}>{
  const edges=Object.values(NATIVE_SCHEMA).flatMap(schema=>schema.parents
    .filter(parent=>parentNativeKind(parent.table)===row.kind)
    .map(parent=>({kind:schema.kind,column:parent.column})));
  const projectKinds=row.kind==="project"?Object.keys(NATIVE_SCHEMA):[];
  if(!edges.length&&!projectKinds.length)return {rows:[],next:null};
  // Canonical identifier fields in the searchable JSONB projection are exact text;
  // the lossless JSON sidecar remains the source of truth for eligibility above.
  // Limit to static child entity types; the canonical project column is indexed.
  const result=await tx.query(
    `WITH edges AS (SELECT * FROM jsonb_to_recordset($2::jsonb) AS a(kind text,"column" text)),
      candidates AS (
        SELECT hit.* FROM edges a CROSS JOIN LATERAL (
          SELECT e.entity_type AS kind,e.entity_id AS id,e.project_id AS project,e.version,e.deleted
          FROM workspace_entities e
          WHERE e.workspace_id=$1 AND e.entity_type=a.kind AND (e.entity_type,e.entity_id)>($3,$4)
            AND e.payload->>a."column"=$6
          ORDER BY e.entity_id LIMIT $7
        ) hit
        UNION
        (SELECT e.entity_type AS kind,e.entity_id AS id,e.project_id AS project,e.version,e.deleted
         FROM workspace_entities e
         WHERE e.workspace_id=$1 AND e.entity_type=ANY($5::text[]) AND e.project_id=$6
           AND (e.entity_type,e.entity_id)>($3,$4)
         ORDER BY e.entity_type,e.entity_id LIMIT $7)
      )
      SELECT * FROM candidates ORDER BY kind,id LIMIT $7`,[WS,JSON.stringify(edges),after?.kind??"",after?.id??"",projectKinds,row.id,CHILD_PAGE+1]);
  const rows=result.rows.slice(0,CHILD_PAGE) as NativeChildKey[];
  const last=rows.at(-1);
  return {rows,next:result.rows.length>CHILD_PAGE&&last?{kind:last.kind,id:last.id}:null};
}
