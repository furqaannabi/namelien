"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HashPackButton } from "~~/components/namelien/HashPackButton";
import { NamelienLogo } from "~~/components/namelien/Marks";
import { ThemeToggle } from "~~/components/namelien/ThemeToggle";

export function FilesNav() {
  const pathname = usePathname();
  const onUpload = pathname === "/files/upload";
  const active = "font-medium border-b-2 border-nl-ink pb-1";
  const idle = "text-nl-muted pb-1 hover:text-nl-ink";
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 py-7 border-b border-nl-rule">
      <nav aria-label="Marketplace" className="flex flex-wrap items-center gap-8 text-[15px]">
        <NamelienLogo />
        <Link href="/files" aria-current={onUpload ? undefined : "page"} className={onUpload ? idle : active}>
          Marketplace
        </Link>
        <Link href="/files/upload" aria-current={onUpload ? "page" : undefined} className={onUpload ? active : idle}>
          Sell a file
        </Link>
        <Link href="/dashboard" className={idle}>
          Dashboard
        </Link>
      </nav>
      <div className="flex items-center gap-3">
        <HashPackButton />
        <ThemeToggle />
      </div>
    </header>
  );
}
