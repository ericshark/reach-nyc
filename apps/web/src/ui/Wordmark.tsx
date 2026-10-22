import { Link } from "react-router-dom";

export function Wordmark() {
  return (
    <Link to="/" className="wordmark" aria-label="Reach home">
      <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="9" fill="var(--accent)" />
        <circle cx="16" cy="16" r="10.5" fill="none" stroke="var(--accent-ink)" strokeOpacity="0.45" strokeWidth="2" />
        <circle cx="16" cy="16" r="6" fill="none" stroke="var(--accent-ink)" strokeOpacity="0.75" strokeWidth="2" />
        <circle cx="16" cy="16" r="2.4" fill="var(--accent-ink)" />
      </svg>
      Reach
    </Link>
  );
}
