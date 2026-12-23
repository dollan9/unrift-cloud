export default function PanelLoading() {
  return (
    <div style={{ padding: "22px 24px", maxWidth: 1320 }}>
      <div className="ws-skel" style={{ width: 180, height: 24, marginBottom: 8 }} />
      <div className="ws-skel" style={{ width: 320, height: 14, marginBottom: 20 }} />
      <div className="ws-grid-4" style={{ marginBottom: 14 }}>
        <div className="ws-skel" style={{ height: 86, borderRadius: 8 }} />
        <div className="ws-skel" style={{ height: 86, borderRadius: 8 }} />
        <div className="ws-skel" style={{ height: 86, borderRadius: 8 }} />
        <div className="ws-skel" style={{ height: 86, borderRadius: 8 }} />
      </div>
      <div className="ws-grid-2">
        <div className="ws-skel" style={{ height: 220, borderRadius: 8 }} />
        <div className="ws-skel" style={{ height: 220, borderRadius: 8 }} />
      </div>
    </div>
  );
}
