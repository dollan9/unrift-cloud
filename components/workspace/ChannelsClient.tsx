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

  useEffect(() => {
    if (!activeId) return;
    void fetch(`/api/workspace/channels?channelId=${encodeURIComponent(activeId)}`)
      .then((r) => r.json())
      .then((d: { messages?: ChannelMessage[] }) => setMessages(d.messages ?? []));
  }, [activeId]);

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
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channelId: activeId, body: body.trim(), kind, clientEventId: crypto.randomUUID() }),
    });
    if (res.ok) {
      const { message } = (await res.json()) as { message: ChannelMessage };
      setMessages((prev) => [...prev, message]);
      setBody("");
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

  async function togglePin(msg: ChannelMessage) {
    const res = await fetch("/api/workspace/channels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "toggle_flag", messageId: msg.id, field: "pinned" }),
    });
    if (res.ok) {
      const { message } = (await res.json()) as { message: ChannelMessage };
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? message : m)));
    }
  }

  return (
    <div className="ws-split">
      <aside className="ws-split-side">
        <form onSubmit={createChannel} style={{ display: "flex", gap: 4, marginBottom: 8 }}>
          <input className="input" placeholder="New channel…" value={newChannelName} onChange={(e) => setNewChannelName(e.target.value)} style={{ height: 28, fontSize: 12, flex: 1 }} />
          <button type="submit" className="btn btn-secondary btn-sm" aria-label="Create channel"><Icon name="plus" size={12} /></button>
        </form>
        {channels.map((ch) => (
          <button key={ch.id} type="button" className="cmd-item" data-active={ch.id === activeId} onClick={() => setActiveId(ch.id)}>
            <Icon name="hash" size={13} />
            <span style={{ flex: 1 }}>{ch.name}</span>
          </button>
        ))}
      </aside>
      <div className="ws-split-main" style={{ justifyContent: "space-between", gap: 12 }}>
        <div style={{ flex: 1, overflowY: "auto" }}>
          {messages.length === 0 ? (
            <div className="ws-empty" style={{ marginTop: 24 }}>
              <Icon name="channels" size={22} />
              <h3>No messages in this channel yet</h3>
              <p>Post progress reports, handoffs, research notes, blockers, or approval requests — then promote any message to a task, decision, memory, or lesson.</p>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className="ws-msg">
                <div className="ws-msg-meta">
                  <span className="ws-msg-author">{m.authorName}</span>
                  <span className="pill">{m.kind}</span>
                  {m.pinned ? <span className="pill pill-accent">pinned</span> : null}
                  {m.promotedTo ? <span className="pill pill-success">→ {m.promotedTo.entityType}</span> : null}
                </div>
                <div className="ws-msg-body">{m.body}</div>
                <div className="ws-msg-actions">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void togglePin(m)}>Pin</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "task")}>→ Task</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "decision")}>→ Decision</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "memory")}>→ Memory</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void promote(m, "lesson")}>→ Lesson</button>
                </div>
              </div>
            ))
          )}
        </div>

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
          <input className="input" placeholder="Send a message or structured AI update…" value={body} onChange={(e) => setBody(e.target.value)} style={{ flex: 1 }} />
          <button type="submit" className="btn btn-primary btn-sm">Send</button>
        </form>
      </div>
    </div>
  );
}
