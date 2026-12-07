import { redirect } from "next/navigation";
import { getAdapter } from "@/lib/adapter";
import { getAuthConfig } from "@/lib/auth/config";
import { getCurrentSession } from "@/lib/auth/current";
import { AppShell } from "@/components/shell/AppShell";

export const dynamic = "force-dynamic";

export default async function PanelLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  const [health, config] = [await getAdapter().health(), getAuthConfig()];
  return (
    <AppShell
      health={health}
      account={{
        name: config?.accountName ?? "Owner",
        email: config?.accountEmail ?? "",
      }}
      version="1.0.0"
    >
      {children}
    </AppShell>
  );
}
