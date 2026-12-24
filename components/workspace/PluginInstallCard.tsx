"use client";
import { useState } from "react";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";
import { UNRIFT_PLUGIN_INSTALLS, type PluginHostId } from "@/lib/connections/plugin-catalog";
import { LogoMark } from "@/components/shell/Logo";

export function PluginInstallCard({baseUrl, initialHost = "antigravity", compact = false}: {baseUrl:string; initialHost?:PluginHostId; compact?:boolean}) {
  const [host,setHost] = useState<PluginHostId | "web" | "agent">(initialHost);
  const info = host === "agent" || host === "web" ? null : UNRIFT_PLUGIN_INSTALLS[host];
  const endpoint = `${baseUrl}/api/mcp`;
  return (
    <section className="ws-card" id={compact ? undefined : "install-unrift"}>
      <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:12}}>
        <LogoMark size={42}/>
        <div style={{flex:1,minWidth:0}}>
          <h3 style={{fontSize:17,margin:0}}>UNRIFT</h3>
          <div className="hint" style={{marginTop:4}}>Your AI tools. One shared memory.</div>
        </div>
        {info && <a className="btn btn-primary" href={`/install/${info.archive}`} download><Icon name="download" size={14}/> Download plugin</a>}
      </div>
      {!compact && <div style={{display:"grid",gap:7,marginBottom:14,padding:"12px 14px",border:"1px solid var(--border)",borderRadius:10}}>
        {["Resume my project from the latest handoff","Find project rules and verified knowledge","Show my open tasks and prepare a checkpoint"].map(prompt => <div key={prompt} style={{display:"flex",alignItems:"center",gap:9,fontSize:13}}><Icon name="sparkles" size={14}/>{prompt}</div>)}
      </div>}
      <div className="ws-tabs" style={{flexWrap:"wrap",marginBottom:12}}>
        {(Object.entries(UNRIFT_PLUGIN_INSTALLS) as [PluginHostId,(typeof UNRIFT_PLUGIN_INSTALLS)[PluginHostId]][]).map(([id,item]) =>
          <button key={id} type="button" className="ws-tab" data-active={host === id} onClick={()=>setHost(id)}>{item.title}</button>)}
        <button type="button" className="ws-tab" data-active={host === "web"} onClick={()=>setHost("web")}>Web AI</button>
        <button type="button" className="ws-tab" data-active={host === "agent"} onClick={()=>setHost("agent")}>Agent AI</button>
      </div>
      {info ? <>
        <p style={{fontSize:12.5,lineHeight:1.55,margin:"0 0 8px"}}>{info.instructions}</p>
        {"command" in info && <details><summary>Install command</summary><div className="env-block"><div className="env-block-head"><span>Install command</span><CopyButton value={info.command} label="Install command"/></div><pre className="env-lines" style={{margin:0,overflowX:"auto"}}>{info.command}</pre></div></details>}
        <p className="hint" style={{margin:"8px 0 0"}}>Private package · OAuth sign-in required · No credentials bundled</p>
      </> : host === "web" ? <>
        <p style={{fontSize:12.5,margin:"0 0 8px"}}>Add a custom Remote MCP connector in a web host that supports it, paste the URL below, and authorize UNRIFT. Hosts without custom MCP support cannot install it directly.</p>
        <details><summary>MCP URL</summary><div className="ws-toolbar"><code>{endpoint}</code><CopyButton value={endpoint} label="MCP URL"/></div></details>
        <a href="/install/unrift-portable.zip" download className="btn btn-secondary btn-sm">Download portable plugin for compatible importers</a>
      </> : <>
        <p style={{fontSize:12.5,margin:"0 0 8px"}}>Install the native plugin in compatible agent hosts. Use a single-use invitation to register an autonomous agent identity independently of OAuth.</p>
        <div className="ws-toolbar"><a href="/agents" className="btn btn-primary btn-sm">Connect an agent</a><a href="/install/unrift-agent.zip" download className="btn btn-secondary btn-sm">Download agent plugin</a><a href="/install/unrift-agent-antigravity.zip" download className="btn btn-secondary btn-sm">Antigravity Agent plugin</a></div>
        <p className="hint">The agent plugin uses the agent’s own scoped bearer credential; API/MCP enrollment remains available where a host cannot install plugins.</p>
      </>}
      {!compact && <div style={{borderTop:"1px solid var(--border)",marginTop:14,paddingTop:12}}>
        <strong style={{fontSize:12.5}}>Included skills</strong>
        <div style={{display:"grid",gap:7,marginTop:8}}>
          {[["unrift-context","Discover and resume projects"],["unrift-tasks","Manage tasks and verification"],["unrift-knowledge","Search and contribute intelligence"],["unrift-handoff","Preserve continuity across agents"],["unrift-integrations","Use authorized connected apps"]].map(([name,label])=><div key={name} style={{display:"flex",gap:10,fontSize:12.5}}><code>/{name}</code><span className="hint">{label}</span></div>)}
        </div>
      </div>}
    </section>
  );
}
