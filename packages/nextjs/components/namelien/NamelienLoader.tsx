/**
 * Namelien's loading state: a light page with three squares filling in turn,
 * while a page reads ENS on Sepolia and the Hedera mirror node.
 */
export function NamelienLoader({ label = "Reading namelien.eth" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center justify-center gap-5 py-40">
      <div aria-hidden="true" className="flex gap-2">
        {[0, 1, 2].map(i => (
          <span
            key={i}
            className="size-2.5 bg-nl-accent-fill motion-safe:animate-[namelien-step_1.2s_ease-in-out_infinite]"
            style={{ animationDelay: `${i * 0.2}s` }}
          />
        ))}
      </div>
      <span className="font-mono text-[13px] text-nl-muted">{label}…</span>
    </div>
  );
}
