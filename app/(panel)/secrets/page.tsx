import { redirect } from "next/navigation";
import { SecretsClient } from "@/components/secrets/SecretsClient";
import { PageHeader } from "@/components/ui/PageHeader";
import { getCurrentSession } from "@/lib/auth/current";
import { listSecrets, type SecretMetadata } from "@/lib/secrets/store";

export const dynamic = "force-dynamic";

export default async function SecretsPage() {
  // Owner session only — agent browser sessions never see the vault.
  if (!(await getCurrentSession())) redirect("/");

  let secrets: SecretMetadata[] = [];
  let loadError: string | null = null;
  try {
    secrets = await listSecrets();
  } catch {
    loadError =
      "Could not read keys from the database. Check that DATABASE_URL is set and try again.";
  }

  return (
    <>
      <PageHeader
        title="Keys"
        subtitle="Encrypted API keys and tokens. Only you can reveal them."
      />
      <div className="page-body">
        {loadError ? (
          <div className="ws-banner ws-banner-danger" role="alert" style={{ marginBottom: 12 }}>
            {loadError}
          </div>
        ) : null}
        <SecretsClient initialSecrets={secrets} />
      </div>
    </>
  );
}
