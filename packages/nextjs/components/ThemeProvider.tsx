"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { ThemeProvider as NextThemesProvider, type ThemeProviderProps } from "next-themes";

export const ThemeProvider = ({ children, ...props }: ThemeProviderProps) => {
  // Namelien's landing page and dashboard are light only, even in system dark mode.
  const pathname = usePathname();
  const namelienPage = pathname === "/" || pathname === "/mcp" || pathname.startsWith("/dashboard");
  return (
    <NextThemesProvider {...props} forcedTheme={namelienPage ? "light" : props.forcedTheme}>
      {children}
    </NextThemesProvider>
  );
};
