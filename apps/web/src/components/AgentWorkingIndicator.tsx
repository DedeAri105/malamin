export function ThreeDotsWave({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center gap-1 ${className}`}
    >
      <span className="agent-dot-1 h-1.5 w-1.5 rounded-full bg-primary" />
      <span className="agent-dot-2 h-1.5 w-1.5 rounded-full bg-primary" />
      <span className="agent-dot-3 h-1.5 w-1.5 rounded-full bg-primary" />
    </span>
  );
}
