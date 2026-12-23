"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type { Channel, ChannelMessage, MessageKind, Project } from "@/lib/workspace/types";

export function ChannelsClient({
  initialChannels,
  initialMessages,
  projects,
}: {
  initialChannels: Channel[];
  initialMessages: ChannelMessage[];
  projects: Project[];
}) {
  const notify = useToast();
  const [channels, setChannels] = useState(initialChannels);
  const [activeId, setActiveId] = useState(initialChannels[0]?.id ?? "");
  const [messages, setMessages] = useState(initialMessages);
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<MessageKind>("message");
  const [newChannelName, setNewChannelName] = useState("");
  const [search, setSearch] = useState("");
  const [savedOnly, setSavedOnly] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [threadReply, setThreadReply] = useState("");
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");

  useEffect(() => {
    if (!activeId) return;
    const qs = new URLSearchParams({ channelId: activeId });
    if (savedOnly) qs.set("savedOnly", "1");
    if (search.trim()) qs.set("q", search.trim());
    void fetch(`/api/workspace/channels?${qs.toString()}`)
      .then((r) => r.json())
      .then((d: { messages?: ChannelMessage[] }) => setMessages(d.messages ?? []));
  }, [activeId, savedOnly, search]);

  async function createChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create_channel", name: newChannelName.trim() }),
    });
    if (res.ok) {
      const { channel } = (await res.json()) as { channel: Channel };
      setChannels((prev) => [...prev, channel]);
      setActiveId(channel.id);
      setNewChannelName("");
    }
  }

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim() || !activeId) return;
    let rawBody = body.trim();
    let effectiveKind = kind;
    let autoPromote: "task" | "decision" | null = null;

    if (rawBody.startsWith("/blocker ")) {
      effectiveKind = "blocker";
      rawBody = rawBody.slice(9).trim();
    } else if (rawBody.startsWith("/task ")) {
      effectiveKind = "progress";
      rawBody = rawBody.slice(6).trim();
      autoPromote = "task";
    } else if (rawBody.startsWith("/decision ")) {
      effectiveKind = "knowledge";
      rawBody = rawBody.slice(10).trim();
      autoPromote = "decision";
    }

    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelId: activeId, body: rawBody, kind: effectiveKind, clientEventId: crypto.randomUUID() }),
    });
    if (res.ok) {
      const { message } = (await res.json()) as { message: ChannelMessage };
      setMessages((prev) => [...prev, message]);
      setBody("");
      if (autoPromote) {
        await promote(message, autoPromote);
      }
    }
  }

  async function sendThreadReply(e: React.FormEvent) {
    e.preventDefault();
    if (!threadReply.trim() || !activeId || !activeThreadId) return;
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channelId: activeId,
        body: threadReply.trim(),
        kind: "message",
        threadRootId: activeThreadId,
        clientEventId: crypto.randomUUID(),
      }),
    });
    if (res.ok) {
      const { message } = (await res.json()) as { message: ChannelMessage };
      setMessages((prev) => [...prev, message]);
      setThreadReply("");
    }
  }

  async function saveEdit(msg: ChannelMessage) {
    if (!editBody.trim()) return;
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "edit_message", messageId: msg.id, body: editBody.trim() }),
    });
    if (res.ok) {
      const { message } = (await res.json()) as { message: ChannelMessage };
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? message : m)));
      setEditingMsgId(null);
      notify({ kind: "success", title: "Message updated" });
    }
  }

  async function deleteMessage(msg: ChannelMessage) {
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_message", messageId: msg.id }),
    });
    if (res.ok) {
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      if (activeThreadId === msg.id) setActiveThreadId(null);
      notify({ kind: "success", title: "Message deleted" });
    }
  }

  async function promote(msg: ChannelMessage, target: "task" | "decision" | "memory" | "lesson" | "knowledge") {
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "promote",
        messageId: msg.id,
        target,
        projectId: msg.linkedProjectId ?? projects[0]?.id ?? null,
      }),
    });
    const data = (await res.json()) as { message?: ChannelMessage; error?: string };
    if (!res.ok) {
      notify({ kind: "error", title: "Promote failed", message: data.error });
      return;
    }
    if (data.message) {
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? data.message! : m)));
    }
    notify({ kind: "success", title: `Promoted to ${target}` });
  }

  async function toggleFlag(msg: ChannelMessage, field: "pinned" | "saved") {
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle_flag", messageId: msg.id, field }),
    });
    if (res.ok) {
      const { message } = (await res.json()) as { message: ChannelMessage };
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? message : m)));
    }
  }

  const rootMessages = messages.filter((m) => !m.threadRootId);
  const repliesFor = (rootId: string) => messages.filter((m) => m.threadRootId === rootId);
  const activeThreadRoot = activeThreadId ? messages.find((m) => m.id === activeThreadId) ?? null : null;

  return (
    <div className="ws-split">
      <aside className="ws-split-side">
        <form onSubmit={createChannel} style={{ display: "flex", gap: 4, marginBottom: 8 }}>
          <input className="input" placeholder="New channel…" value={newChannelName} onChange={(e) => setNewChannelName(e.target.value)} style={{ height: 28, fontSize: 12, flex: 1 }} />
          <button type="submit" className="btn btn-secondary btn-sm" aria-label="Create channel"><Icon name="plus" size={12} /></button>
        </form>
        {channels.map((ch) => (
          <button
            key={ch.id}
            type="button"
            className="cmd-item"
            data-active={ch.id === activeId}
            onClick={() => {
              setActiveId(ch.id);
              setActiveThreadId(null);
            }}
          >
            <Icon name="hash" size={13} />
            <span style={{ flex: 1 }}>{ch.name}</span>
          </button>
        ))}
      </aside>
      <div className="ws-split-main" style={{ justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", gap: 6, borderBottom: "1px solid var(--border)", paddingBottom: 8 }}>
          <input className="input" placeholder="Search messages in channel…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ height: 28, fontSize: 12, flex: 1 }} />
          <button type="button" className="btn btn-secondary btn-sm" data-active={savedOnly} onClick={() => setSavedOnly((v) => !v)}>
            {savedOnly ? "Showing saved" : "Saved filter"}
          </button>
        </div>

        <div style={{ flex: 1, overflowY: "auto" }}>
          {rootMessages.length === 0 ? (
            <div className="ws-empty" style={{ marginTop: 24 }}>
              <Icon name="channels" size={22} />
              <h3>No messages in this channel yet</h3>
              <p>Post updates or use slash commands (/task, /decision, /blocker) — reply in threads or promote any message to a permanent record.</p>
            </div>
          ) : (
            rootMessages.map((m) => {
              const replies = repliesFor(m.id);
              return (
                <div key={m.id} className="ws-msg">
                  <div className="ws-msg-meta">
                    <span className="ws-msg-author">{m.authorName}</span>
                    <span className="pill">{m.kind}</span>
                    {m.pinned ? <span className="pill pill-accent">pinned</span> : null}
                    {m.saved ? <span className="pill">saved</span> : null}
                    {m.editedAt ? <span style={{ fontSize: 10.5, color: "var(--text-faint)" }}>(edited)</span> : null}
                    {m.promotedTo ? <span className="pill pill-success">→ {m.promotedTo.entityType}</span> : null}
                  </div>
                  {editingMsgId === m.id ? (
                    <div style={{ display: "flex", gap: 6, margin: "6px 0" }}>
                      <input className="input" value={editBody} onChange={(e) => setEditBody(e.target.value)} style={{ flex: 1 }} />
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveEdit(m)}>Save</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingMsgId(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div className="ws-msg-body">{m.body}</div>
                  )}
                  <div className="ws-msg-actions" style={{ flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveThreadId(activeThreadId === m.id ? null : m.id)}>
                      Thread ({replies.length})
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void toggleFlag(m, "pinned")}>{m.pinned ? "Unpin" : "Pin"}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void toggleFlag(m, "saved")}>{m.saved ? "Unsave" : "Save"}</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setEditingMsgId(m.id); setEditBody(m.body); }}>Edit</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void deleteMessage(m)}>Del</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "task")}>→ Task</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "decision")}>→ Decision</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "memory")}>→ Memory</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "lesson")}>→ Lesson</button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {activeThreadRoot ? (
          <div className="ws-card" style={{ marginTop: 4 }}>
            <div className="ws-card-head">
              <strong style={{ fontSize: 12 }}>Thread on {activeThreadRoot.authorName}&apos;s message</strong>
              <button type="button" className="icon-button" onClick={() => setActiveThreadId(null)} aria-label="Close thread"><Icon name="close" size={13} /></button>
            </div>
            <div style={{ maxHeight: 160, overflowY: "auto", marginBottom: 8 }}>
              {repliesFor(activeThreadRoot.id).map((r) => (
                <div key={r.id} className="health-row" style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
                  <strong style={{ fontSize: 11 }}>{r.authorName}</strong>
                  <span style={{ fontSize: 12.5 }}>{r.body}</span>
                </div>
              ))}
            </div>
            <form onSubmit={sendThreadReply} style={{ display: "flex", gap: 6 }}>
              <input className="input" placeholder="Reply in thread…" value={threadReply} onChange={(e) => setThreadReply(e.target.value)} style={{ flex: 1 }} />
              <button type="submit" className="btn btn-primary btn-sm">Reply</button>
            </form>
          </div>
        ) : null}

        <form onSubmit={sendMessage} style={{ display: "flex", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as MessageKind)} style={{ width: 130 }}>
            <option value="message">message</option>
            <option value="progress">progress</option>
            <option value="research">research</option>
            <option value="completion">completion</option>
            <option value="blocker">blocker</option>
            <option value="error">error</option>
            <option value="review">review</option>
            <option value="approval">approval</option>
            <option value="handoff">handoff</option>
            <option value="knowledge">knowledge</option>
          </select>
          <input className="input" placeholder="Message or /task, /decision, /blocker…" value={body} onChange={(e) => setBody(e.target.value)} style={{ flex: 1 }} />
          <button type="submit" className="btn btn-primary btn-sm">Send</button>
        </form>
      </div>
    </div>
  );
}
