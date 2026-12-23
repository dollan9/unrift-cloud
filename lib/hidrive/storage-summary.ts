/** Public owner-only projection; never contains account IDs, paths, or credentials. */
export interface HiDriveStorageSummary {
  archive: {
    status: "unknown" | "off" | "preparing" | "syncing" | "up_to_date" | "retry";
    verifiedRecords: number | null;
    verifiedBytes: number | null;
    verifiedAt: string | null;
  };
  quota: {
    totalBytes: number;
    usedBytes: number | null;
    availableBytes: number | null;
    scope: "package";
    source: "root_zone" | "tariff_features";
    checkedAt: string;
  } | null;
  connection: "connected" | "not_connected" | "unknown";
}

export const archiveLabels: Record<HiDriveStorageSummary["archive"]["status"], string> = {
  unknown: "Status unavailable",
  off: "Archive off",
  preparing: "Preparing first verified copy",
  syncing: "Syncing changes",
  up_to_date: "Up to date",
  retry: "Pending retry",
};

/** Use explicit binary units for package capacity; never label TiB as decimal TB. */
export function formatProviderBytes(bytes: number): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const exponent = bytes === 0 ? 0 : Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${Number((bytes / 1024 ** exponent).toFixed(exponent === 0 ? 0 : 2))} ${units[exponent]}`;
}
