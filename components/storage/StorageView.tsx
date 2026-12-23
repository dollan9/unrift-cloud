"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { Icon } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import type {
  Backup,
  BackupPage,
  BackupSort,
  DirectoryEntry,
  DirectoryListing,
  DirectorySort,
  IntegrityReport,
  Job,
  RestorePreview,
  RestoreResult,
  SortDirection,
  StorageSummary,
} from "@/lib/adapter/types";
import { formatBytes, formatNumber, shortChecksum } from "@/lib/format/bytes";
import { formatDateTime, formatFullDateTime } from "@/lib/format/time";
import { ApiError, apiGet, apiPost } from "@/lib/client/api";
import { useUnriftEvents } from "@/lib/client/use-events";

const PAGE_SIZE = 12;

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollJob<T>(
  id: string,
  onUpdate: (job: Job<T>) => void,
): Promise<Job<T>> {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    const { job } = await apiGet<{ job: Job<T> }>(
      `/api/storage/jobs/${encodeURIComponent(id)}`,
    );
    onUpdate(job);
    if (job.status === "completed" || job.status === "failed") return job;
    await delay(900);
  }
  throw new ApiError("The job did not finish in time", 504, "JOB_TIMEOUT");
}

function Explorer({ timezone }: { timezone: string }) {
  const [path, setPath] = useState("/");
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [sort, setSort] = useState<{ key: DirectorySort; direction: SortDirection }>({
    key: "name",
    direction: "asc",
  });

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ path, limit: String(PAGE_SIZE) });
    if (search) params.set("search", search);
    params.set("sort", sort.key);
    params.set("direction", sort.direction);
    const cursor = cursors[page];
    if (cursor) params.set("cursor", cursor);
    setLoading(true);
    setError(null);
    apiGet<{ listing: DirectoryListing }>(
      `/api/storage/list?${params.toString()}`,
      controller.signal,
    )
      .then((data) => setListing(data.listing))
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          window.location.assign("/login");
          return;
        }
        setError(cause instanceof Error ? cause.message : "The folder could not be loaded");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, search, page, cursors, reload, sort]);

  const openPath = useCallback((next: string) => {
    setPath(next || "/");
    setCursors([null]);
    setPage(0);
    setSearch("");
    setDraft("");
  }, []);

  const applySearch = useCallback(
    (value: string) => {
      setSearch(value.trim());
      setCursors([null]);
      setPage(0);
    },
    [],
  );

  const toggleSort = useCallback((key: DirectorySort) => {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key, direction: key === "name" ? "asc" : "desc" },
    );
    setCursors([null]);
    setPage(0);
  }, []);

  const sortProps = (key: DirectorySort) => ({
    "aria-sort":
      sort.key === key
        ? sort.direction === "asc"
          ? ("ascending" as const)
          : ("descending" as const)
        : ("none" as const),
  });

  const sortIcon = (key: DirectorySort) =>
    sort.key === key ? (sort.direction === "asc" ? "arrow-up" : "arrow-down") : "sort";

  const entries: DirectoryEntry[] = listing?.entries ?? [];
  const start = listing && listing.total > 0 ? page * PAGE_SIZE + 1 : 0;
  const end = listing ? page * PAGE_SIZE + entries.length : 0;

  return (
    <section className="section">
      <div className="section-head">
        <h2>Explorer</h2>
        <span className="section-meta">
          {listing ? `${formatNumber(listing.total)} objects` : null}
        </span>
      </div>

      <div className="explorer-toolbar">
        <nav className="breadcrumbs" aria-label="Breadcrumbs">
          {(listing?.breadcrumbs ?? [{ name: "Home", path: "/" }]).map((crumb, index, all) => (
            <span key={crumb.path} style={{ display: "contents" }}>
              {index > 0 ? <span className="sep">/</span> : null}
              <button
                type="button"
                className={index === all.length - 1 ? "current" : undefined}
                onClick={() => openPath(crumb.path)}
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </nav>
        <form
          className="explorer-search"
          onSubmit={(event) => {
            event.preventDefault();
            applySearch(draft);
          }}
        >
          <Icon name="search" size={12} />
          <input
            className="input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search this folder"
            aria-label="Search this folder"
          />
        </form>
        <button
          type="button"
          className="icon-button"
          onClick={() => setReload((value) => value + 1)}
          aria-label="Refresh folder"
          title="Refresh folder"
        >
          <Icon name="refresh" size={14} />
        </button>
      </div>

      {error ? (
        <div className="card-body">
          <div className="callout">
            <div className="callout-icon">
              <Icon name="alert" size={15} />
            </div>
            <div className="callout-main">
              <div className="callout-title">Folder unavailable</div>
              <div className="callout-text">{error}</div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setReload((value) => value + 1)}
            >
              Retry
            </button>
          </div>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table explorer-table">
            <thead>
              <tr>
                <th {...sortProps("name")}>
                  <button type="button" className="sort" onClick={() => toggleSort("name")}>
                    Name
                    <Icon name={sortIcon("name")} size={11} className="sort-indicator" />
                  </button>
                </th>
                <th className="cell-right" {...sortProps("size")}>
                  <button type="button" className="sort" onClick={() => toggleSort("size")}>
                    Size
                    <Icon name={sortIcon("size")} size={11} className="sort-indicator" />
                  </button>
                </th>
                <th {...sortProps("modified")}>
                  <button type="button" className="sort" onClick={() => toggleSort("modified")}>
                    Modified
                    <Icon name={sortIcon("modified")} size={11} className="sort-indicator" />
                  </button>
                </th>
                <th aria-label="Download" />
              </tr>
            </thead>
            <tbody>
              {loading && !entries.length ? (
                <tr>
                  <td colSpan={4}>
                    <div className="table-empty">
                      <span className="spinner" />
                      Loading folder…
                    </div>
                  </td>
                </tr>
              ) : null}

              {!loading && !entries.length ? (
                <tr>
                  <td colSpan={4}>
                    <div className="table-empty">
                      {search
                        ? `No objects match “${search}” in this folder.`
                        : "This folder is empty."}
                    </div>
                  </td>
                </tr>
              ) : null}

              {entries.map((entry) => {
                const directory = entry.type === "directory";
                const name = (
                  <>
                    <span className="entry-icon">
                      <Icon name={directory ? "folder" : "file"} size={14} />
                    </span>
                    <span className="entry-label">{entry.name}</span>
                    {!directory && !entry.verified ? (
                      <span className="entry-flag" title="Unverified">
                        <span className="dot dot-warning" />
                      </span>
                    ) : null}
                  </>
                );
                return (
                  <tr className={`entry-row ${directory ? "directory" : ""}`} key={entry.path}>
                    <td>
                      {directory ? (
                        <button
                          type="button"
                          className="entry-name"
                          onClick={() => openPath(entry.path)}
                          title={`Open ${entry.name}`}
                        >
                          {name}
                        </button>
                      ) : (
                        <div className="entry-name">{name}</div>
                      )}
                    </td>
                    <td className="cell-right tabular" data-label="Size">
                      {entry.bytes === null ? "—" : formatBytes(entry.bytes, 1)}
                    </td>
                    <td className="cell-nowrap" data-label="Modified">
                      {formatDateTime(entry.modifiedAt, timezone)}
                    </td>
                    <td className="cell-actions">
                      {directory ? (
                        <button
                          type="button"
                          className="download-link"
                          onClick={() => openPath(entry.path)}
                          aria-label={`Open ${entry.name}`}
                          title="Open folder"
                        >
                          <Icon name="chevron-right" size={14} />
                        </button>
                      ) : (
                        <a
                          className="download-link"
                          href={`/api/storage/download?path=${encodeURIComponent(entry.path)}`}
                          aria-label={`Download ${entry.name}`}
                          title={
                            entry.checksum
                              ? `Download · SHA-256 ${shortChecksum(entry.checksum)}`
                              : "Download"
                          }
                        >
                          <Icon name="download" size={14} />
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="pagination">
        <span>
          {listing && listing.total > 0
            ? `Showing ${start}–${end} of ${formatNumber(listing.total)}`
            : "No objects"}
          {search ? ` · filtered by “${search}”` : ""}
        </span>
        <div className="pagination-actions">
          <button
            type="button"
            onClick={() => setPage((value) => Math.max(0, value - 1))}
            disabled={page === 0 || loading}
            aria-label="Previous page"
          >
            <Icon name="chevron-left" size={14} />
          </button>
          <span className="tabular" style={{ minWidth: 28, textAlign: "center" }}>
            {page + 1}
          </span>
          <button
            type="button"
            onClick={() => {
              if (!listing?.nextCursor) return;
              setCursors((current) => {
                const next = [...current];
                next[page + 1] = listing.nextCursor;
                return next;
              });
              setPage((value) => value + 1);
            }}
            disabled={!listing?.nextCursor || loading}
            aria-label="Next page"
          >
            <Icon name="chevron-right" size={14} />
          </button>
        </div>
      </div>
    </section>
  );
}

function IntegrityAction({ notify }: { notify: (message: string) => void }) {
  const [job, setJob] = useState<Job<IntegrityReport> | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setStarting(true);
    setError(null);
    try {
      const { job: created } = await apiPost<{ job: Job<IntegrityReport> }>(
        "/api/storage/integrity",
      );
      setJob(created);
      const finished = await pollJob<IntegrityReport>(created.id, setJob);
      if (finished.status === "completed") {
        notify("Integrity check completed");
      } else {
        setError(finished.error ?? "The integrity check failed");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The check could not be started");
    } finally {
      setStarting(false);
    }
  }

  const running = starting || job?.status === "running" || job?.status === "queued";
  const report = job?.status === "completed" ? job.result : null;

  return (
    <div className="integrity-line">
      <button type="button" className="btn btn-ghost btn-sm" onClick={run} disabled={running}>
        {running ? <span className="spinner" /> : <Icon name="shield" size={13} />}
        {running ? "Checking\u2026" : "Run integrity check"}
      </button>
      {running && job ? <span className="integrity-progress tabular">{job.progress}%</span> : null}
      {report ? (
        <span
          className={`badge ${report.mismatches === 0 ? "badge-success" : "badge-warning"}`}
        >
          {report.mismatches === 0 ? "Clean" : `${report.mismatches} mismatches`}
        </span>
      ) : null}
      {report && report.findings.length ? (
        <details className="details">
          <summary>Details</summary>
          <div className="details-body">
            <ul className="finding-list">
              {report.findings.slice(0, 8).map((finding) => (
                <li key={`${finding.path}-${finding.issue}`}>
                  <span className="mono">{finding.path}</span>
                  <span>{finding.issue}</span>
                </li>
              ))}
            </ul>
          </div>
        </details>
      ) : null}
      {job?.status === "failed" ? (
        <span className="form-error">{job.error ?? "The check failed"}</span>
      ) : null}
      {error ? <span className="form-error">{error}</span> : null}
    </div>
  );
}

function RestoreDialog({
  backup,
  onClose,
  onCompleted,
  timezone,
}: {
  backup: Backup | null;
  onClose: () => void;
  onCompleted: () => void;
  timezone: string;
}) {
  const notify = useToast();
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [job, setJob] = useState<Job<RestoreResult> | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    if (!backup) {
      setPreview(null);
      setPreviewError(null);
      setJob(null);
      setError(null);
      setAck(false);
      idempotencyKey.current = null;
      return;
    }
    let cancelled = false;
    setPreview(null);
    setPreviewError(null);
    setError(null);
    setJob(null);
    setAck(false);
    setPreviewLoading(true);
    idempotencyKey.current = crypto.randomUUID();
    apiPost<{ preview: RestorePreview }>("/api/storage/restore/preview", {
      backupId: backup.id,
    })
      .then((data) => {
        if (!cancelled) setPreview(data.preview);
      })
      .catch((cause) => {
        if (!cancelled) {
          setPreviewError(cause instanceof Error ? cause.message : "Preview failed");
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [backup]);

  async function startRestore() {
    if (!backup || !preview || !idempotencyKey.current) return;
    setStarting(true);
    setError(null);
    try {
      const { job: created } = await apiPost<{ job: Job<RestoreResult> }>(
        "/api/storage/restore",
        { backupId: backup.id },
        { "Idempotency-Key": idempotencyKey.current },
      );
      setJob(created);
      const finished = await pollJob<RestoreResult>(created.id, setJob);
      if (finished.status === "completed") {
        notify({
          kind: "success",
          title: "Restore completed",
          message: `${formatNumber(finished.result?.restoredFiles ?? 0)} objects restored from ${backup.id}.`,
        });
        onCompleted();
      } else {
        setError(finished.error ?? "The restore failed");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The restore could not be started");
    } finally {
      setStarting(false);
    }
  }

  const busy = starting || job?.status === "running" || job?.status === "queued";
  const completed = job?.status === "completed";
  const conflicts = preview?.conflicts ?? [];

  return (
    <Dialog
      open={Boolean(backup)}
      onClose={onClose}
      title="Restore from backup"
      description={
        backup
          ? `${backup.id} · ${formatFullDateTime(backup.createdAt, timezone)}`
          : undefined
      }
      busy={busy}
      width={620}
      footer={
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>
            {completed ? "Close" : "Cancel"}
          </button>
          {!completed ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={startRestore}
              disabled={!preview || busy || (conflicts.length > 0 && !ack)}
            >
              {busy ? <span className="spinner" /> : <Icon name="restore" size={13} />}
              {busy ? "Restoring…" : "Restore backup"}
            </button>
          ) : null}
        </>
      }
    >
      {previewLoading ? (
        <div className="section-stack">
          <div className="skeleton-line" />
          <div className="skeleton-line" style={{ width: "72%" }} />
          <div className="skeleton-line" style={{ width: "85%" }} />
        </div>
      ) : null}

      {previewError ? (
        <div className="callout">
          <div className="callout-icon">
            <Icon name="alert" size={15} />
          </div>
          <div className="callout-main">
            <div className="callout-title">Preview unavailable</div>
            <div className="callout-text">{previewError}</div>
          </div>
        </div>
      ) : null}

      {preview ? (
        <>
          <div className="kv">
            <div className="kv-row">
              <span className="kv-key">Snapshot</span>
              <span className="kv-value mono">{preview.backupId}</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Created</span>
              <span className="kv-value">{formatFullDateTime(preview.createdAt, timezone)}</span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Contents</span>
              <span className="kv-value">
                {formatNumber(preview.fileCount)} objects · {formatBytes(preview.bytes, 1)}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-key">Conflicts</span>
              <span className="kv-value">{conflicts.length}</span>
            </div>
          </div>

          {conflicts.length > 0 ? (
            <div className="callout" style={{ marginTop: 14 }}>
              <div className="callout-icon">
                <Icon name="alert" size={15} />
              </div>
              <div className="callout-main">
                <div className="callout-title">
                  {conflicts.length} path{conflicts.length === 1 ? "" : "s"} already exist
                </div>
                <div className="callout-text">
                  Restoring replaces these paths with the snapshot version. The operation is
                  idempotent for this attempt and reports the final file count.
                </div>
                <div className="pill-row" style={{ marginTop: 6 }}>
                  {conflicts.slice(0, 6).map((path) => (
                    <span className="badge badge-mono" key={path}>
                      {path}
                    </span>
                  ))}
                  {conflicts.length > 6 ? (
                    <span className="badge">+{conflicts.length - 6}</span>
                  ) : null}
                </div>
                <label className="field" style={{ marginTop: 10 }}>
                  <span className="status-line">
                    <input
                      type="checkbox"
                      checked={ack}
                      onChange={(event) => setAck(event.target.checked)}
                      disabled={busy}
                    />
                    <span className="text-small">I understand these paths will be replaced.</span>
                  </span>
                </label>
              </div>
            </div>
          ) : null}

          <div className="section-label" style={{ marginTop: 16 }}>
            Sample of contents
          </div>
          <div className="row-list">
            {preview.sample.slice(0, 8).map((item) => (
              <div className="row-item" key={item.path}>
                <div className="row-icon">
                  <Icon name="file" size={12} />
                </div>
                <div className="row-main">
                  <div className="row-title mono" style={{ fontSize: 11.5 }}>
                    {item.path}
                  </div>
                </div>
                <div className="row-side">
                  <span className="row-time">{formatBytes(item.bytes, 1)}</span>
                </div>
              </div>
            ))}
          </div>

          {job ? (
            <div style={{ marginTop: 16 }}>
              <div className="progress-line">
                <div className="meter">
                  <div
                    className={`meter-fill ${job.status === "failed" ? "danger" : ""}`}
                    style={{ width: `${Math.max(2, job.progress)}%` }}
                  />
                </div>
                <span className="progress-label tabular">{job.progress}%</span>
              </div>
              <p className="meta" style={{ marginTop: 8 }}>
                {completed && job.result
                  ? `Restored ${formatNumber(job.result.restoredFiles)} objects (${formatBytes(job.result.bytes, 1)}). ${job.result.verified ? "Checksums verified." : "Verification pending."}`
                  : job.status === "failed"
                    ? job.error ?? "Restore failed"
                    : "Writing objects and verifying checksums…"}
              </p>
            </div>
          ) : null}
        </>
      ) : null}

      {error ? (
        <p className="form-error" role="alert" style={{ marginTop: 12 }}>
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}

export function StorageView({
  summary,
  timezone,
  alertThresholdPct,
}: {
  summary: StorageSummary;
  timezone: string;
  alertThresholdPct: number | null;
}) {
  const notify = useToast();
  const [backups, setBackups] = useState<Backup[]>([]);
  const [backupTotal, setBackupTotal] = useState<number | null>(null);
  const [backupCursor, setBackupCursor] = useState<string | null>(null);
  const [backupNextCursor, setBackupNextCursor] = useState<string | null>(null);
  const [backupsLoading, setBackupsLoading] = useState(true);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [backupReload, setBackupReload] = useState(0);
  const [backupSort, setBackupSort] = useState<{ key: BackupSort; direction: SortDirection }>({
    key: "created",
    direction: "desc",
  });
  const [selected, setSelected] = useState<Backup | null>(null);

  const stream = useUnriftEvents((event) => {
    if (event.type === "backup.completed" || event.type === "restore.completed") {
      setBackups([]);
      setBackupCursor(null);
      setBackupNextCursor(null);
      setBackupReload((value) => value + 1);
    }
  });

  useEffect(() => {
    const controller = new AbortController();
    setBackupsLoading(true);
    setBackupsError(null);
    const params = new URLSearchParams({ limit: "10" });
    if (backupCursor) params.set("cursor", backupCursor);
    params.set("sort", backupSort.key);
    params.set("direction", backupSort.direction);
    apiGet<{ backups: BackupPage }>(
      `/api/storage/backups?${params.toString()}`,
      controller.signal,
    )
      .then((data) => {
        setBackups((current) =>
          backupCursor ? [...current, ...data.backups.items] : data.backups.items,
        );
        setBackupTotal(data.backups.total);
        setBackupNextCursor(data.backups.nextCursor);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setBackupsError(cause instanceof Error ? cause.message : "Backups unavailable");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setBackupsLoading(false);
      });
    return () => controller.abort();
  }, [backupCursor, backupReload, backupSort]);

  const usedPct =
    summary.totalBytes > 0
      ? Math.min(100, Math.max(0, Math.round((summary.usedBytes / summary.totalBytes) * 100)))
      : 0;
  const totalObjects = summary.categories.reduce((sum, category) => sum + category.fileCount, 0);

  const reloadBackups = useCallback(() => {
    setBackups([]);
    setBackupCursor(null);
    setBackupNextCursor(null);
    setBackupReload((value) => value + 1);
  }, []);

  const toggleBackupSort = useCallback((key: BackupSort) => {
    setBackupSort((current) =>
      current.key === key
        ? { key, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key, direction: key === "created" ? "desc" : "asc" },
    );
    setBackups([]);
    setBackupCursor(null);
    setBackupNextCursor(null);
  }, []);

  const backupSortProps = (key: BackupSort) => ({
    "aria-sort":
      backupSort.key === key
        ? backupSort.direction === "asc"
          ? ("ascending" as const)
          : ("descending" as const)
        : ("none" as const),
  });

  const backupSortIcon = (key: BackupSort) =>
    backupSort.key === key
      ? backupSort.direction === "asc"
        ? "arrow-up"
        : "arrow-down"
      : "sort";

  return (
    <>
      <section className="storage-overview">
        <div className="storage-capacity">
          <div className="storage-capacity-top">
            <span className="metric-label">Legacy adapter used</span>
            <span className="storage-capacity-meta">
              {usedPct}% · {formatBytes(summary.freeBytes, 1)} free
            </span>
          </div>
          <div className="storage-capacity-value">
            <strong className="tabular">{formatBytes(summary.usedBytes, 1)}</strong>
            <span>of {formatBytes(summary.totalBytes, 1)}</span>
          </div>
          <div className="meter">
            <div
              className={`meter-fill ${
                alertThresholdPct !== null && usedPct > alertThresholdPct ? "warning" : ""
              }`}
              style={{ width: `${usedPct}%` }}
            />
          </div>
        </div>
        <div className="storage-side">
          <div className="storage-fact">
            <span>Objects</span>
            <strong className="tabular">{formatNumber(totalObjects)}</strong>
          </div>
          <IntegrityAction notify={(message) => notify({ kind: "success", title: message })} />
        </div>
      </section>

      <Explorer timezone={timezone} />

      <section className="section" id="backups">
        <div className="section-head">
          <h2>Backups</h2>
          <span className="section-meta">
            {backupTotal !== null ? `${backupTotal} total` : null}
          </span>
          <button
            type="button"
            className="icon-button"
            onClick={reloadBackups}
            aria-label="Refresh backups"
            title="Refresh backups"
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>

        {backupsError ? (
          <div className="inline-error">
            <Icon name="alert" size={14} />
            {backupsError}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table backups-table">
              <thead>
                <tr>
                  <th {...backupSortProps("created")}>
                    <button type="button" className="sort" onClick={() => toggleBackupSort("created")}>
                      Created
                      <Icon name={backupSortIcon("created")} size={11} className="sort-indicator" />
                    </button>
                  </th>
                  <th className="cell-right" {...backupSortProps("size")}>
                    <button type="button" className="sort" onClick={() => toggleBackupSort("size")}>
                      Size
                      <Icon name={backupSortIcon("size")} size={11} className="sort-indicator" />
                    </button>
                  </th>
                  <th className="cell-right" {...backupSortProps("files")}>
                    <button type="button" className="sort" onClick={() => toggleBackupSort("files")}>
                      Files
                      <Icon name={backupSortIcon("files")} size={11} className="sort-indicator" />
                    </button>
                  </th>
                  <th {...backupSortProps("status")}>
                    <button type="button" className="sort" onClick={() => toggleBackupSort("status")}>
                      Status
                      <Icon name={backupSortIcon("status")} size={11} className="sort-indicator" />
                    </button>
                  </th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {backups.map((backup) => (
                  <tr key={backup.id}>
                    <td className="cell-nowrap cell-strong">
                      {formatDateTime(backup.createdAt, timezone)}
                    </td>
                    <td className="cell-right tabular" data-label="Size">
                      {formatBytes(backup.bytes, 1)}
                    </td>
                    <td className="cell-right tabular" data-label="Files">
                      {formatNumber(backup.fileCount)}
                    </td>
                    <td data-label="Status">
                      <span className="status-cell">
                        <span className="status-line">
                          <span
                            className={`dot ${
                              backup.status === "completed"
                                ? "dot-success"
                                : backup.status === "running"
                                  ? "dot-warning"
                                  : "dot-danger"
                            }`}
                          />
                          {backup.status.charAt(0).toUpperCase() + backup.status.slice(1)}
                        </span>
                        <span
                          className={`integrity-mark ${backup.integrity}`}
                          title={`Integrity ${backup.integrity}`}
                        >
                          <Icon
                            name={
                              backup.integrity === "verified"
                                ? "check"
                                : backup.integrity === "unverified"
                                  ? "alert"
                                  : "clock"
                            }
                            size={12}
                          />
                        </span>
                      </span>
                    </td>
                    <td className="cell-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setSelected(backup)}
                        disabled={backup.status !== "completed"}
                      >
                        <Icon name="restore" size={12} />
                        Preview
                      </button>
                    </td>
                  </tr>
                ))}

                {!backups.length && backupsLoading ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="table-empty">
                        <span className="spinner" />
                        Loading backups…
                      </div>
                    </td>
                  </tr>
                ) : null}

                {!backups.length && !backupsLoading ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="table-empty">No backups recorded.</div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}

        <div className="pagination">
          <span>
            Showing {backups.length} of {backupTotal ?? backups.length}
          </span>
          <div className="pagination-actions">
            {backupCursor ? (
              <button
                type="button"
                onClick={reloadBackups}
                disabled={backupsLoading}
                aria-label="Back to newest"
                title="Back to newest"
              >
                <Icon name="chevron-left" size={14} />
              </button>
            ) : null}
            {backupNextCursor ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setBackupCursor(backupNextCursor)}
                disabled={backupsLoading}
              >
                Load older
                <Icon name="chevron-down" size={12} />
              </button>
            ) : null}
          </div>
        </div>
      </section>

      <RestoreDialog
        backup={selected}
        timezone={timezone}
        onClose={() => setSelected(null)}
        onCompleted={reloadBackups}
      />
    </>
  );
}
