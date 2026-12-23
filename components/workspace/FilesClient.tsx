"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { ArtifactLocation, ArtifactRecord, Project } from "@/lib/workspace/types";

export function FilesClient({
  initialArtifacts,
  projects,
}: {
  initialArtifacts: ArtifactRecord[];
  projects: Project[];
}) {
  const notify = useToast();
  const [artifacts, setArtifacts] = useState(initialArtifacts);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [name, setName] = useState("");
  const [location, setLocation] = useState<ArtifactLocation>("git");
  const [pathOrUrl, setPathOrUrl] = useState("");
  const [branch, setBranch] = useState("");

  async function register(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId || !name.trim() || !pathOrUrl.trim()) return;
    const res = await fetch("/api/workspace/artifacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, name: name.trim(), location, pathOrUrl: pathOrUrl.trim(), branch: branch || null }),
    });
    if (res.ok) {
      const { artifact } = (await res.json()) as { artifact: ArtifactRecord };
      setArtifacts((prev) => [artifact, ...prev]);
      setName("");
      setPathOrUrl("");
      setBranch("");
      notify({ kind: "success", title: "Artifact registered" });
    }
  }

  return (
    <div>
      {projects.length > 0 ? (
        <form onSubmit={register} className="ws-card" style={{ marginBottom: 14 }}>
          <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Register artifact or repository reference</h3>
          <div className="ws-grid-4">
            <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
            <select className="input" value={location} onChange={(e) => setLocation(e.target.value as ArtifactLocation)}>
              <option value="cloud">cloud (remote)</option>
              <option value="local">local (filesystem only)</option>
              <option value="git">git (repository)</option>
              <option value="external">external (URL)</option>
            </select>
            <input className="input" placeholder="Path or URL" value={pathOrUrl} onChange={(e) => setPathOrUrl(e.target.value)} required />
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input className="input" placeholder="Branch (optional)" value={branch} onChange={(e) => setBranch(e.target.value)} style={{ width: 200 }} />
            <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Register</button>
          </div>
        </form>
      ) : null}

      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead><tr><th>Name</th><th>Location</th><th>Path / URL</th><th>Branch</th><th>Checksum</th></tr></thead>
          <tbody>
            {artifacts.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>No artifacts registered yet.</td></tr>
            ) : (
              artifacts.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 500 }}>{a.name}</td>
                  <td><span className={a.location === "local" ? "pill pill-warning" : "pill"}>{a.location}</span></td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{a.pathOrUrl}</td>
                  <td className="mono">{a.branch ?? "—"}</td>
                  <td className="mono">{a.checksum ? a.checksum.slice(0, 12) : "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
