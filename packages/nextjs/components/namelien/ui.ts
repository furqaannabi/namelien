// Shared control styles for Namelien's own pages, in the light/dark palette (bg-nl-*, text-nl-*).
const BASE =
  "inline-flex items-center justify-center gap-2 min-h-11 px-5 text-[15px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";

export const BUTTON_PRIMARY = `${BASE} bg-nl-accent-fill text-white hover:bg-nl-accent-hover`;
export const BUTTON_SECONDARY = `${BASE} border border-nl-rule bg-nl-bg text-nl-ink hover:border-nl-rule-strong`;
export const INPUT =
  "w-full min-h-11 px-3 bg-nl-bg border border-nl-rule text-nl-ink text-[15px] placeholder:text-nl-faint focus:outline-2 focus:outline-nl-accent focus:-outline-offset-1";
export const LABEL = "text-[14px] font-medium text-nl-ink";
export const HINT = "text-[13px] leading-relaxed text-nl-muted";
