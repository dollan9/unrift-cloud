import type { Metadata } from "next";
import { PluginsLibraryClient } from "@/components/library/PluginsLibraryClient";
import { listPlugins } from "@/lib/library/store";

export const metadata: Metadata = { title: "Plugins" };
export const dynamic = "force-dynamic";

export default async function PluginsPage() {
  const plugins = await listPlugins().catch(() => []);
  return (
    <div className="page-body">
      <PluginsLibraryClient initialPlugins={plugins} />
    </div>
  );
}
