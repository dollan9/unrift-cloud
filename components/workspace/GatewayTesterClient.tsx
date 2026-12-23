"use client";

import { useState } from "react";
import type { GatewayCapability } from "@/lib/workspace/gateway";

export function GatewayTesterClient({ capabilities }: { capabilities: GatewayCapability[] }) {
  const [op, setOp] = useState("diagnostics");
  const [args, setArgs] = useState("{}");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);

  async function run() {
    setRunning(true);
    try {
      const res = await fetch("/api/workspace/gateway", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, args: JSON.parse(args || "{}") }),
      });
      setOutput(JSON.stringify(await res.json(), null, 2));
    } catch (err) {
      setOutput(err instanceof Error ? err.message : "Execution error");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="ws-grid">
      <div className="ws-card">
        <h3 className="ws-card-title" style={{ marginBottom: 10 }}>Unified Gateway Executor (<code>unrift-gateway/1</code>)</h3>
        <div className="ws-grid-2" style={{ marginBottom: 8 }}>
          <select className="input mono" value={op} onChange={(e) => setOp(e.target.value)}>
            {capabilities.map((c) => <option key={c.op} value={c.op}>{c.op}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void run()} disabled={running}>
            {running ? "Running…" : "Execute operation"}
          </button>
        </div>
        <textarea className="input mono" rows={3} value={args} onChange={(e) => setArgs(e.target.value)} />
        {output ? (
          <pre className="mono" style={{ marginTop: 10, fontSize: 11.5, background: "var(--bg-subtle)", padding: 12, borderRadius: "var(--radius-md)", border: "1px solid var(--border)", overflowX: "auto", maxHeight: 300 }}>
            {output}
          </pre>
        ) : null}
      </div>

      <div className="ws-table-wrap">
        <table className="ws-table">
          <thead><tr><th>Operation</th><th>Category</th><th>Scope</th><th>Summary</th></tr></thead>
          <tbody>
            {capabilities.map((c) => (
              <tr key={c.op}>
                <td className="mono">{c.op}</td>
                <td><span className="pill">{c.category}</span></td>
                <td className="mono" style={{ fontSize: 11 }}>{c.scope}</td>
                <td>{c.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
