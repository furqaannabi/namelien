/** The dashboard's one status mark: a filled blue square when Namelien holds the route. */
export function LockMark({ locked }: { locked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2 mr-2.5 align-[2px] ${locked ? "bg-nl-accent-fill" : "border border-nl-muted"}`}
    />
  );
}
