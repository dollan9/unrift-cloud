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
  const [uploading, setUploading] = useState(false);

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

  async function uploadPrivateFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !projectId) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("projectId", projectId);
      form.append("kind", "upload");
      const res = await fetch("/api/workspace/artifacts/upload", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { artifact?: ArtifactRecord; error?: string };
      if (!res.ok || !data.artifact) {
        notify({ kind: "error", title: "Upload failed", message: data.error || `HTTP ${res.status}` });
        return;
      }
      setArtifacts((prev) => [data.artifact!, ...prev]);
      notify({ kind: "success", title: `Uploaded ${data.artifact.name} to private storage` });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  return (
    <div>
      {projects.length > 0 ? (
        <div className="ws-grid-2" style={{ marginBottom: 14 }}>
          <form onSubmit={register} className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Register repository or local reference</h3>
            <div className="ws-grid-2" style={{ marginBottom: 8 }}>
              <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="ws-grid-2" style={{ marginBottom: 8 }}>
              <select className="input" value={location} onChange={(e) => setLocation(e.target.value as ArtifactLocation)}>
                <option value="git">git (repository)</option>
                <option value="local">local (device filesystem only)</option>
                <option value="cloud">cloud (remote)</option>
                <option value="external">external (URL)</option>
              </select>
              <input className="input" placeholder="Path or URL" value={pathOrUrl} onChange={(e) => setPathOrUrl(e.target.value)} required />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="input" placeholder="Branch (optional)" value={branch} onChange={(e) => setBranch(e.target.value)} style={{ flex: 1 }} />
              <button type="submit" className="btn btn-primary btn-sm"><Icon name="plus" size={13} /> Register</button>
            </div>
          </form>

          <div className="ws-card">
            <h3 className="ws-card-title" style={{ marginBottom: 6 }}>Upload private Cloud artifact</h3>
            <p style={{ fontSize: 12, color: "var(--text-faint)", margin: "0 0 10px" }}>
              Stores bytes in private Vercel Blob with SHA-256 verification and authenticated project-scoped downloads. Local filesystem files are never silently exposed.
            </p>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)} style={{ flex: 1 }}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <label className="btn btn-primary btn-sm" style={{ cursor: uploading ? "wait" : "pointer" }}>
                {uploading ? "Uploading…" : "Choose file"}
                <input type="file" onChange={(e) => void uploadPrivateFile(e)} disabled={uploading} style={{ display: "none" }} />
              </label>
            </div>
          </div>
        </div>
      ) : null}

      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead><tr><th>Name</th><th>Location</th><th>Path / URL</th><th>Branch</th><th>Checksum</th><th>Action</th></tr></thead>
          <tbody>
            {artifacts.length === 0 ? (
              <tr><td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--text-faint)" }}>No artifacts registered yet.</td></tr>
            ) : (
              artifacts.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 500 }}>{a.name}</td>
                  <td>
                    <span className={a.location === "cloud" ? "pill pill-success" : a.location === "local" ? "pill pill-warning" : "pill"}>
                      {a.location}
                    </span>
                  </td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{a.pathOrUrl}</td>
                  <td className="mono">{a.branch ?? "—"}</td>
                  <td className="mono">{a.checksum ? a.checksum.slice(0, 12) : "—"}</td>
                  <td>
                    {a.location === "cloud" && a.pathOrUrl.startsWith("/api/workspace/artifacts/") ? (
                      <a href={a.pathOrUrl} className="btn btn-secondary btn-sm">Download</a>
                    ) : (
                      <span style={{ fontSize: 11, color: "var(--text-faint)" }}>{a.location === "local" ? "Local only" : "Ref"}</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
