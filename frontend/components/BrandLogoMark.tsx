interface BrandLogoMarkProps {
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Logo A — The Vault Envelope:
 * Precision folded envelope monogram forming a subtle "P" with a recessed mint ledger notch.
 */
export function BrandLogoMark({ size = 'md' }: BrandLogoMarkProps) {
  const dimensions =
    size === 'lg' ? 'w-10 h-10' : size === 'sm' ? 'w-6 h-6' : 'w-8 h-8';

  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`${dimensions} shrink-0`}
    >
      {/* Chamfered obsidian vault housing */}
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="8"
        fill="#131A22"
        stroke="#10B981"
        strokeOpacity="0.45"
        strokeWidth="1.25"
      />
      {/* Folded envelope top flap forming a clean "P" vault silhouette */}
      <path
        d="M8.5 10.25C8.5 9.2835 9.2835 8.5 10.25 8.5H20.5C22.433 8.5 24 10.067 24 12V13.75C24 15.683 22.433 17.25 20.5 17.25H13.5L8.5 13.75V10.25Z"
        fill="#10B981"
        fillOpacity="0.18"
        stroke="#34D399"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Vertical ledger stem & lower envelope body */}
      <path
        d="M8.5 13.75V22.25C8.5 22.9404 9.05964 23.5 9.75 23.5H12.75V17.25"
        stroke="#F1F5F9"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Recessed vault notch */}
      <path
        d="M16.5 21.25H23"
        stroke="#10B981"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="22.25" cy="12.875" r="1.25" fill="#A7F3D0" />
    </svg>
  );
}
