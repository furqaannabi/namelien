"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { MoonIcon, SunIcon } from "@heroicons/react/24/outline";

/** Switches Namelien's pages between light and dark. Light by default; the choice is remembered. */
export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const dark = mounted && resolvedTheme === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className="inline-grid place-items-center w-9 h-9 border border-nl-rule text-nl-muted hover:text-nl-ink hover:border-nl-rule-strong"
    >
      {/* Before mount the theme is unknown; keep the space without guessing. */}
      {mounted && (dark ? <SunIcon className="w-[18px] h-[18px]" /> : <MoonIcon className="w-[18px] h-[18px]" />)}
    </button>
  );
}
