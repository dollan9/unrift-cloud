export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <span className="logo-mark" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M10.9 3.6v5.3l2.6 2.7v8.8"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13.5 11.6h-2.4"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

export function Wordmark({ suffix = true }: { suffix?: boolean }) {
  return (
    <span className="brand-text">
      <span className="brand-name">Unrift</span>
      {suffix ? <span className="brand-suffix">Cloud</span> : null}
    </span>
  );
}
