/** The app's one spinner: a faint full ring with a rounded arc turning on it
 *  (see .hgv-spinner in globals.css). It takes the colour of the text around
 *  it, so it works on any button or background. Size it with `size` or with
 *  classes ("h-4 w-4"). For content that is loading, prefer a skeleton. */
export default function Spinner({ size = 16, className = "" }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth={size >= 22 ? 2.5 : 3} className={`hgv-spinner shrink-0 ${className}`}>
      <circle cx="12" cy="12" r="9.5" opacity="0.22" />
      <circle cx="12" cy="12" r="9.5" pathLength="100" strokeDasharray="28 72" strokeLinecap="round" />
    </svg>
  );
}
