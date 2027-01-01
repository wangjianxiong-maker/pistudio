export function ThinkingIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="7.4" />
      <path transform="rotate(-18 12 12)" d="M5.2 9.6C2.9 10.2 1.6 11 1.6 12c0 2 4.65 3.6 10.4 3.6S22.4 14 22.4 12c0-1-1.3-1.8-3.6-2.4" />
    </svg>
  );
}
