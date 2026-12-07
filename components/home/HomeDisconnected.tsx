import Link from "next/link";
import { CopyButton } from "@/components/ui/CopyButton";
import { Icon } from "@/components/ui/Icon";

const ENV_TEMPLATE = "UNRIFT_ADAPTER=http\nUNRIFT_BASE_URL=\nUNRIFT_API_TOKEN=";

export function HomeDisconnected() {
  return (
    <div className="empty-state">
      <span className="empty-glyph">
        <Icon name="plug" size={18} />
      </span>
      <h2>Unrift isn&rsquo;t connected</h2>
      <p className="empty-lead">Connect an adapter to see today&rsquo;s work.</p>
      <div className="empty-actions">
        <Link href="/settings#connection" className="btn btn-primary">
          Connect Unrift
        </Link>
        <details className="details">
          <summary>Setup</summary>
          <div className="details-body">
            <p>Set these in Vercel, then redeploy.</p>
            <div className="env-block">
              <div className="env-block-head">
                <span>Environment</span>
                <CopyButton
                  value={ENV_TEMPLATE}
                  label="Copy environment template"
                  size={13}
                  title="Copy"
                />
              </div>
              <div className="env-lines">{ENV_TEMPLATE}</div>
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
