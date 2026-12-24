"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { ORIGIN_LABELS } from "@/lib/library/metadata";
import { oneLineDescription, resolveLibraryIdentity } from "@/lib/library/identity";
import type { ArtifactOrigin, EnrichedSkill } from "@/lib/library/types";
import { LibraryItem } from "./LibraryItem";
import { LibraryKindNav, LibraryScopeTabs, LibrarySearch } from "./LibraryChrome";

const STORAGE_KEY = "unrift.skills.library";

interface StoredView {
  tab: "all" | "created";
  search: string;
  expandedId: string | null;
}

function readStored(): StoredView {
  if (typeof window === "undefined") return { tab: "all", search: "", expandedId: null };
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { tab: "all", search: "", expandedId: null };
    const parsed = JSON.parse(raw) as Partial<StoredView>;
    return {
      tab: parsed.tab === "created" ? "created" : "all",
      search: typeof parsed.search === "string" ? parsed.search : "",
      expandedId: typeof parsed.expandedId === "string" ? parsed.expandedId : null,
    };
  } catch {
    return { tab: "all", search: "", expandedId: null };
  }
}

export function SkillsLibraryClient({
  initialSkills,
}: {
  initialSkills: EnrichedSkill[];
}) {
  const notify = useToast();
  const [skills, setSkills] = useState<EnrichedSkill[]>(() => initialSkills.filter((s) => s.verification !== "superseded"));
  const [tab, setTab] = useState<"all" | "created">("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [addMenu, setAddMenu] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState("");
  const [shortDescription, setShortDescription] = useState("");
  const [category, setCategory] = useState("Development");
  const [origin, setOrigin] = useState<ArtifactOrigin>("manual");
  const [sourceUrl, setSourceUrl] = useState("");
  const [content, setContent] = useState("");

  useEffect(() => {
    const stored = readStored();
    setTab(stored.tab);
    setSearch(stored.search);
    setExpandedId(stored.expandedId);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ tab, search, expandedId }));
  }, [tab, search, expandedId, hydrated]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skills
      .filter((s) => (tab === "created" ? s.isCreated : true))
      .filter((s) => {
        if (!q) return true;
        const identity = resolveLibraryIdentity({
          title: s.title,
          category: s.meta.category,
          tags: s.tags,
          sourceUrl: s.meta.sourceUrl,
        });
        return `${s.title} ${s.meta.shortDescription} ${s.meta.category} ${s.meta.author} ${identity.category} ${identity.slug} ${s.tags.join(" ")}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [skills, tab, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, EnrichedSkill[]>();
    for (const skill of filtered) {
      const identity = resolveLibraryIdentity({
        title: skill.title,
        category: skill.meta.category,
        tags: skill.tags,
        sourceUrl: skill.meta.sourceUrl,
      });
      const key = skill.meta.category && skill.meta.category !== "General" ? skill.meta.category : identity.category;
      const list = map.get(key) ?? [];
      list.push(skill);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  async function refresh() {
    const res = await fetch("/api/library/skills", { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as { skills: EnrichedSkill[] };
      setSkills(data.skills.filter((s) => s.verification !== "superseded"));
    }
  }

  // An open library can outlive an agent's curation session. Refresh when
  // entering it or returning to the tab, without ever showing archive rows.
  useEffect(() => {
    void refresh().catch(() => {});
    const onFocus = () => { void refresh().catch(() => {}); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  async function handleFileImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setContent(text);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.(md|txt|markdown)$/i, "").replace(/[-_]+/g, " "));
    }
    setOrigin("imported");
    setAddOpen(true);
    setAddMenu(false);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!content.trim() || (!title.trim() && !content.includes("---"))) return;
    setSaving(true);
    try {
      const res = await fetch("/api/library/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          shortDescription: shortDescription.trim() || undefined,
          category: category.trim() || "General",
          origin,
          sourceUrl: sourceUrl.trim() || null,
          content,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        notify({ kind: "error", title: err.error || "Could not add skill" });
        return;
      }
      setTitle("");
      setShortDescription("");
      setSourceUrl("");
      setContent("");
      setOrigin("manual");
      setAddOpen(false);
      await refresh();
      notify({ kind: "success", title: "Skill saved to library" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="lib-page">
      <header className="lib-page-head">
        <h1 className="lib-page-title">Skills <span className="pill">{skills.length} active</span></h1>
        <div className="lib-page-tools">
          <LibrarySearch value={search} onChange={setSearch} placeholder="Search skills" label="Search skills" />
          <div className="lib-add">
            <button type="button" className="btn btn-primary" onClick={() => setAddMenu((v) => !v)} aria-expanded={addMenu}>
              Add
            </button>
            {addMenu ? (
              <div className="lib-add-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAddMenu(false);
                    setAddOpen(true);
                  }}
                >
                  Create skill
                </button>
                <label className="lib-add-file" role="menuitem">
                  Import Markdown
                  <input type="file" accept=".md,.markdown,.txt" onChange={handleFileImport} />
                </label>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <LibraryKindNav />
      <LibraryScopeTabs allLabel="All Skills" createdLabel="Created Skills" tab={tab} onTab={setTab} />

      {filtered.length === 0 ? (
        <div className="lib-empty">
          <p>{tab === "created" ? "No created skills yet." : search ? "No skills match this search." : "No skills in the library yet."}</p>
          {tab !== "created" && !search ? (
            <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
              Add skill
            </button>
          ) : null}
        </div>
      ) : (
        grouped.map(([group, items]) => (
          <section key={group} className="lib-group">
            {grouped.length > 1 ? <h2 className="lib-group-title">{group}</h2> : null}
            <div className="lib-grid" role="list">
              {items.map((skill) => {
                const identity = resolveLibraryIdentity({
                  title: skill.title,
                  category: skill.meta.category,
                  tags: skill.tags,
                  sourceUrl: skill.meta.sourceUrl,
                });
                const expanded = expandedId === skill.id;
                return (
                  <LibraryItem
                    key={skill.id}
                    id={skill.id}
                    title={skill.title}
                    description={oneLineDescription(skill.meta.shortDescription)}
                    iconSlug={identity.slug}
                    expanded={expanded}
                    onToggle={() => setExpandedId(expanded ? null : skill.id)}
                    detailHref={`/skills/${skill.id}`}
                    preview={
                      <div className="lib-preview">
                        <p>{skill.meta.shortDescription}</p>
                        <p className="lib-preview-meta">
                          {ORIGIN_LABELS[skill.meta.origin]}
                          {skill.meta.author ? ` · ${skill.meta.author}` : ""}
                          {skill.meta.enabled ? " · Enabled" : " · Disabled"}
                        </p>
                      </div>
                    }
                  />
                );
              })}
            </div>
          </section>
        ))
      )}

      {addOpen ? (
        <div className="overlay" role="dialog" aria-modal="true" aria-label="Add Skill">
          <form onSubmit={handleCreate} className="dialog" style={{ width: "min(560px, calc(100vw - 32px))" }}>
            <div className="dialog-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 className="dialog-title">Add Skill</h2>
              <button type="button" className="icon-button" onClick={() => setAddOpen(false)} aria-label="Close dialog">
                <Icon name="close" size={15} />
              </button>
            </div>

            <div className="dialog-body" style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label className="field">
                  <span className="field-label">Origin</span>
                  <select className="input" value={origin} onChange={(e) => setOrigin(e.target.value as ArtifactOrigin)}>
                    <option value="manual">Created manually</option>
                    <option value="ai_created">AI-created</option>
                    <option value="imported">Imported</option>
                    <option value="third_party">Third-party</option>
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Category</span>
                  <input className="input" value={category} onChange={(e) => setCategory(e.target.value)} />
                </label>
              </div>

              <label className="field">
                <span className="field-label">Skill name</span>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </label>

              <label className="field">
                <span className="field-label">Short description</span>
                <input className="input" value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} />
              </label>

              <label className="field">
                <span className="field-label">Source URL</span>
                <input className="input" type="url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
              </label>

              <label className="field">
                <span className="field-label">Instructions</span>
                <textarea className="input mono" rows={6} value={content} onChange={(e) => setContent(e.target.value)} required />
              </label>
            </div>

            <div className="dialog-foot" style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                {saving ? "Saving…" : "Save Skill"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
