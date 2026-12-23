#!/usr/bin/env node
// Offline disaster recovery helper; uses repository development dependencies to load the actual canonical codec/store.
import {createServer} from "vite";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {replay} from "./restore-knowledge-archive.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),".."),[dir,idx,hash]=process.argv.slice(2);
let vite;
try {
 if(!dir||!idx||!hash)throw Error("Usage: DATABASE_URL=<fresh local unrift_archive_restore_*> node scripts/restore-knowledge-staging.mjs FOLDER VERIFIED_INDEX VERIFIED_SHA256");
 const recovered=await replay(dir,Number(idx),hash);process.chdir(root);
 vite=await createServer({root,configFile:false,resolve:{alias:{"@":root}},server:{middlewareMode:true,hmr:false,watch:null},appType:"custom",logLevel:"silent"});
 const {restoreIntoEmptyStaging}=await vite.ssrLoadModule("/lib/knowledge-archive/restore.ts");
 const {closePgPoolForTests}=await vite.ssrLoadModule("/lib/storage/pg.ts");
 try{const r=await restoreIntoEmptyStaging(recovered);console.log("Restored",r.restored,"verified approved workspace records to empty local staging.");}finally{await closePgPoolForTests();}
} catch(e){console.error("Staging restore failed:",e.message);process.exitCode=1;}finally{await vite?.close();}
