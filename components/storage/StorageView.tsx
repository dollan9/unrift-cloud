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
  StorageCategory,
  StorageSummary,
} from "@/lib/adapter/types";
import { formatBytes, formatNumber, shortChecksum } from "@/lib/format/bytes";
import {
  formatDateOnly,
  formatDateTime,
  formatFullDateTime,
  formatTime,
} from "@/lib/format/time";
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

function CategoryRow({
  category,
  totalUsed,
  timezone,
}: {
  category: StorageCategory;
  totalUsed: number;
  timezone: string;
}) {
  const pct = totalUsed > 0 ? Math.max(1, Math.round((category.bytes / totalUsed) * 100)) : 0;
  return (
    <div className="row-item">
      <div className="row-icon">
        <Icon name="folder" size={12} />
      </div>
      <div className="row-main">
        <div className="row-title">{category.name}</div>
      </div>
      <div className="row-side">
        <span className="tabular text-strong">{formatBytes(category.bytes, 1)}</span>
        <span className="row-time">
          {pct}% · {formatNumber(category.fileCount)} objects ·{" "}
          {formatDateOnly(category.lastModifiedAt, timezone)}
        </span>
      </div>
    </div>
  );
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
    <section className="card">
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">Explorer</h2>
          <p className="card-sub">
            Read-only hierarchy. Downloads are streamed and checksum-verified by the adapter.
          </p>
        </div>
      </header>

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
                <th>Status</th>
                <th aria-label="Download" />
              </tr>
            </thead>
            <tbody>
              {loading && !entries.length ? (
                <tr>
                  <td colSpan={5}>
                    <div className="table-empty">
                      <span className="spinner" />
                      Loading folder…
                    </div>
                  </td>
                </tr>
              ) : null}

              {!loading && !entries.length ? (
                <tr>
                  <td colSpan={5}>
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
                    <td data-label="Status">
                      <span className="status-line">
                        <span
                          className={`dot ${entry.verified ? "dot-success" : "dot-warning"}`}
                        />
                        <span className="meta">
                          {entry.verified ? "Verified" : "Unverified"}
                        </span>
                      </span>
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

function IntegrityPanel({ notify }: { notify: (message: string) => void }) {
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
    <section className="card" id="integrity">
      <header className="card-head">
        <div className="card-heading">
          <h2 className="card-title">Integrity</h2>
          <p className="card-sub">Checksum sweep across the archive.</p>
        </div>
        <div className="card-actions">
          {report ? (
            <span
              className={`badge ${report.mismatches === 0 ? "badge-success" : "badge-warning"}`}
            >
              {report.mismatches === 0 ? "Clean" : `${report.mismatches} mismatches`}
            </span>
          ) : null}
        </div>
      </header>
      <div className="card-body">
        {job ? (
          <>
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
              {job.status === "completed"
                ? `Scanned ${formatNumber(report?.scanned ?? 0)} objects · ${formatBytes(report?.bytesChecked ?? 0, 1)} checked`
                : job.status === "failed"
                  ? job.error ?? "The check failed"
                  : "Hashing objects — this can take a moment."}
            </p>
            {report && report.findings.length ? (
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Object</th>
                      <th>Finding</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.findings.slice(0, 8).map((finding) => (
                      <tr key={`${finding.path}-${finding.issue}`}>
                        <td className="cell-mono">{finding.path}</td>
                        <td>{finding.issue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {report && report.findings.length === 0 ? (
              <p className="meta" style={{ marginTop: 8 }}>
                Every checked object matched its recorded checksum.
              </p>
            ) : null}
          </>
        ) : (
          <p className="meta">
            Run a sweep to compare stored objects against their SHA-256 checksums. Nothing is
            written or repaired by this check.
          </p>
        )}

        {error ? (
          <p className="form-error" role="alert" style={{ marginTop: 10 }}>
            {error}
          </p>
        ) : null}
      </div>
      <div className="card-foot">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={run}
          disabled={running}
        >
          {running ? <span className="spinner" /> : <Icon name="shield" size={13} />}
          {running ? "Checking…" : "Run integrity check"}
        </button>
        {job?.startedAt ? (
          <span className="meta">Started {formatTime(job.startedAt, "Europe/Stockholm")}</span>
        ) : null}
      </div>
    </section>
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

  const usedPct = Math.round((summary.usedBytes / summary.totalBytes) * 100);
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
      <div className="storage-grid">
        <section className="card span-2">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">Capacity</h2>
              <p className="card-sub">
                Measured by the Unrift adapter at {formatDateTime(summary.updatedAt, timezone)}.
              </p>
            </div>
            <div className="card-actions">
              <span className="status-line">
                <span
                  className={`dot ${
                    stream === "live" ? "dot-success" : stream === "offline" ? "dot-muted" : "dot-warning"
                  }`}
                />
                <span className="meta status-text keep-status">
                  {stream === "live" ? "Live" : stream === "offline" ? "Offline" : "Connecting"}
                </span>
              </span>
            </div>
          </header>
          <div className="card-body">
            <div className="split-grid">
              <div className="capacity-summary">
                <div className="metric-label">Used</div>
                <div className="capacity-value tabular">{formatBytes(summary.usedBytes, 1)}</div>
                <div className="metric-meta">
                  of {formatBytes(summary.totalBytes, 1)} · {formatBytes(summary.freeBytes, 1)} free
                </div>
                <div className="meter capacity-meter">
                  <div
                    className={`meter-fill ${
                      alertThresholdPct !== null && usedPct > alertThresholdPct ? "warning" : ""
                    }`}
                    style={{ width: `${usedPct}%` }}
                  />
                </div>
                <div className="meter-legend">
                  <span>{usedPct}% of capacity</span>
                  {alertThresholdPct !== null ? (
                    <span>Alert threshold {alertThresholdPct}%</span>
                  ) : null}
                </div>

                <div className="capacity-facts">
                  <div>
                    <span>Objects</span>
                    <strong className="tabular">{formatNumber(totalObjects)}</strong>
                  </div>
                  <div>
                    <span>Categories</span>
                    <strong className="tabular">{summary.categories.length}</strong>
                  </div>
                  <div>
                    <span>Free</span>
                    <strong className="tabular">{formatBytes(summary.freeBytes, 1)}</strong>
                  </div>
                  <div>
                    <span>Alert at</span>
                    <strong className="tabular">
                      {alertThresholdPct !== null ? `${alertThresholdPct}%` : "—"}
                    </strong>
                  </div>
                </div>
              </div>
              <div>
                <div className="section-label">By category</div>
                <div className="row-list">
                  {summary.categories.map((category) => (
                    <CategoryRow
                      key={category.id}
                      category={category}
                      totalUsed={summary.usedBytes}
                      timezone={timezone}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <Explorer timezone={timezone} />

        <div className="section-stack">
          <IntegrityPanel notify={(message) => notify({ kind: "success", title: message })} />

          <section className="card">
            <header className="card-head">
              <div className="card-heading">
                <h2 className="card-title">Restore policy</h2>
                <p className="card-sub">How restores are applied.</p>
              </div>
            </header>
            <div className="card-body" style={{ paddingTop: 10 }}>
              <div className="kv">
                <div className="kv-row">
                  <span className="kv-key">Mode</span>
                  <span className="kv-value">Replace conflicts</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Idempotency</span>
                  <span className="kv-value">Per attempt</span>
                </div>
                <div className="kv-row">
                  <span className="kv-key">Verification</span>
                  <span className="kv-value">SHA-256 per object</span>
                </div>
              </div>
            </div>
            <div className="card-foot">
              <span className="meta">
                Restores run on the Unrift side; this panel only requests them.
              </span>
            </div>
          </section>
        </div>

        <section className="card span-2" id="backups">
          <header className="card-head">
            <div className="card-heading">
              <h2 className="card-title">Backups</h2>
              <p className="card-sub">
                Snapshot history with integrity state. Restores require a preview first.
              </p>
            </div>
            <div className="card-actions">
              {backupTotal !== null ? <span className="badge">{backupTotal} total</span> : null}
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
          </header>

          {backupsError ? (
            <div className="card-body">
              <div className="callout">
                <div className="callout-icon">
                  <Icon name="alert" size={15} />
                </div>
                <div className="callout-main">
                  <div className="callout-title">Backup history unavailable</div>
                  <div className="callout-text">{backupsError}</div>
                </div>
              </div>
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
                    <th>Type</th>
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
                    <th {...backupSortProps("integrity")}>
                      <button type="button" className="sort" onClick={() => toggleBackupSort("integrity")}>
                        Integrity
                        <Icon name={backupSortIcon("integrity")} size={11} className="sort-indicator" />
                      </button>
                    </th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {backups.map((backup) => (
                    <tr key={backup.id}>
                      <td className="cell-nowrap">
                        <div className="cell-strong">{formatDateTime(backup.createdAt, timezone)}</div>
                        <div className="cell-mono meta">{backup.id}</div>
                      </td>
                      <td data-label="Type">
                        <span className="badge">
                          {backup.type === "pre-restore"
                            ? "Pre-restore"
                            : backup.type.charAt(0).toUpperCase() + backup.type.slice(1)}
                        </span>
                      </td>
                      <td className="cell-right tabular" data-label="Size">{formatBytes(backup.bytes, 1)}</td>
                      <td className="cell-right tabular" data-label="Files">{formatNumber(backup.fileCount)}</td>
                      <td data-label="Status">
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
                      </td>
                      <td data-label="Integrity">
                        <span
                          className={`badge ${
                            backup.integrity === "verified"
                              ? "badge-verified"
                              : backup.integrity === "unverified"
                                ? "badge-warning"
                                : "badge"
                          }`}
                        >
                          {backup.integrity.charAt(0).toUpperCase() + backup.integrity.slice(1)}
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
                      <td colSpan={7}>
                        <div className="table-empty">
                          <span className="spinner" />
                          Loading backups…
                        </div>
                      </td>
                    </tr>
                  ) : null}

                  {!backups.length && !backupsLoading ? (
                    <tr>
                      <td colSpan={7}>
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
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  if (backupNextCursor) setBackupCursor(backupNextCursor);
                }}
                disabled={!backupNextCursor || backupsLoading}
              >
                Load older
                <Icon name="chevron-down" size={12} />
              </button>
            </div>
          </div>
        </section>
      </div>

      <RestoreDialog
        backup={selected}
        timezone={timezone}
        onClose={() => setSelected(null)}
        onCompleted={reloadBackups}
      />
    </>
  );
}
