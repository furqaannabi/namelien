import { Geist, Geist_Mono } from "next/font/google";

// Namelien's own pages (landing and dashboard) use Geist, apart from the template's font.
export const namelienSans = Geist({ subsets: ["latin"] });
// Tailwind's `font-mono` reads --font-mono, so mono text inside uses Geist Mono.
export const namelienMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });
