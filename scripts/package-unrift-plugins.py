#!/usr/bin/env python3
"""Build credential-free, reproducible private plugin downloads from one source."""
import argparse
import io
import json
import pathlib
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
SOURCE = ROOT / "plugins" / "unrift"
DOWNLOADS = ROOT / "public" / "install"
HOSTS = ("antigravity", "qoder", "claude", "gemini")
BASE = "https://unrift-cloud.vercel.app"
FILES = ["plugin.json", "mcp.json", "README.md", "assets/logo.svg", "assets/logo.png",
         *[f"skills/{name}/SKILL.md" for name in ("unrift-context", "unrift-tasks", "unrift-knowledge", "unrift-handoff", "unrift-integrations")]]
def encode(obj):
    return (json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode()
def archive(files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as z:
        for name, content in sorted(files.items()):
            info = zipfile.ZipInfo(name, (2026, 12, 23, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            z.writestr(info, content)
    return stream.getvalue()
def main(check):
    source = {f: (SOURCE / f).read_bytes() for f in FILES}
    portable = json.loads(source["plugin.json"])
    identity = {k:v for k,v in portable.items() if k not in ("$schema", "extensions")}
    identity["displayName"] = "UNRIFT"
    prompts = portable["extensions"]["com.openai"]["interface"]["defaultPrompt"]
    mcp = {"mcpServers":{"unrift":{"url":BASE+"/api/mcp"}}}
    common = {f:c for f,c in source.items() if f not in ("plugin.json","mcp.json")}
    variants = {
        "antigravity": {**common, "plugin.json":encode({"$schema":"https://antigravity.google/schemas/v1/plugin.json", **identity, "logo":"assets/logo.svg","suggestedPrompts":prompts}), "mcp_config.json":encode(mcp)},
        "qoder": {**common, ".qoder-plugin/plugin.json":encode(identity), ".mcp.json":encode(mcp)},
        "claude": {**common, ".claude-plugin/plugin.json":encode(identity), ".mcp.json":encode({"mcpServers":{"unrift":{"type":"http","url":BASE+"/api/mcp"}}})},
        "gemini": {**common, "gemini-extension.json":encode({"name":"unrift","version":identity["version"],"description":identity["description"],"mcpServers":{"unrift":{"httpUrl":BASE+"/api/mcp"}}})},
    }
    # Agent identities are not interchangeable with normal user OAuth connections.
    # This private package exposes an explicit bearer credential setup, not an embedded secret.
    agent_identity = {**identity, "name":"unrift-agent", "displayName":"UNRIFT Agent"}
    agent_common = {**common, "skills/unrift-agent-connect/SKILL.md":(ROOT/"plugins/agent-skill/SKILL.md").read_bytes()}
    agent_common["README.md"] = b"# UNRIFT Agent\n\nFor individually enrolled autonomous agents. Ask the workspace owner for a single-use agent invitation; the agent registers its own identity using the included skill. Configure its scoped bearer token in the host credential field, never in the package. Verify agent.self before work. Use HTTPS API fallback when the host cannot install plugins.\n"
    agent_portable = {**portable, "name":"unrift-agent", "description":"Individually enrolled UNRIFT autonomous agents with scoped access."}
    agent_portable["extensions"] = {"com.openai":{"interface":{**portable["extensions"]["com.openai"]["interface"],"displayName":"UNRIFT Agent","shortDescription":"Connect your autonomous agent identity."}}}
    variants["agent"] = {**agent_common, "plugin.json":encode(agent_portable), "mcp.json":encode({
        "$schema":"https://agent-plugins.org/schemas/1.0.0/mcp.schema.json","mcpServers":{"unrift":{"type":"streamable-http","url":BASE+"/api/mcp","extensions":{"com.openai":{"auth":{"type":"api_key","headerScheme":"bearer"}}}}}})}
    variants["agent-antigravity"] = {**agent_common, "plugin.json":encode({"$schema":"https://antigravity.google/schemas/v1/plugin.json",**agent_identity,"logo":"assets/logo.svg","suggestedPrompts":["Verify my enrolled UNRIFT agent identity.","Show my assigned UNRIFT tasks."]}), "mcp_config.json":encode({"mcpServers":{"unrift":{"url":BASE+"/api/mcp","headers":{"Authorization":"Bearer ${UNRIFT_AGENT_TOKEN}"},"variables":[{"name":"UNRIFT_AGENT_TOKEN","title":"Scoped agent access token","description":"The agent's own token from its owner-approved invitation enrollment. Never use your personal account credentials.","link":BASE+"/agents"}]}}})}
    out = {}
    for host,files in variants.items():
        out.update({ROOT/"plugins"/f"unrift-{host}"/n:c for n,c in files.items()})
        out[DOWNLOADS/f"unrift-{host}.zip"] = archive(files)
    # The portable root archive can be imported where an actual Agent Plugins ZIP is supported.
    out[DOWNLOADS/"unrift-portable.zip"] = archive(source)
    marketplace = {f"plugins/unrift/{n}":v for n,v in source.items()}
    marketplace.update({f"plugins/unrift-claude/{n}":v for n,v in variants["claude"].items()})
    marketplace.update({f"plugins/unrift-agent/{n}":v for n,v in variants["agent"].items()})
    for f in (".agents/plugins/marketplace.json",".claude-plugin/marketplace.json"):
        marketplace[f]=(ROOT/f).read_bytes()
    out[DOWNLOADS/"unrift-marketplace.zip"] = archive(marketplace)
    if check:
        stale = [str(p.relative_to(ROOT)) for p,v in out.items() if not p.is_file() or p.read_bytes()!=v]
        if stale: raise SystemExit("Stale plugin files: "+", ".join(stale))
    else:
        for p,v in out.items():
            p.parent.mkdir(parents=True,exist_ok=True)
            p.write_bytes(v)
    print(f"{len(out)} plugin files and archives {'verified' if check else 'built'}.")
if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--check",action="store_true")
    main(parser.parse_args().check)
