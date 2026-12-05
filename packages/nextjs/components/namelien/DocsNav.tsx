"use client";

import { useEffect, useState } from "react";

export type DocsNavGroup = { group: string; items: readonly (readonly [id: string, label: string])[] };

// A section counts as current once its heading is this close to the top of the window.
const OFFSET_PX = 120;

/** The docs side menu, marking the section being read. */
export function DocsNav({ groups }: { groups: readonly DocsNavGroup[] }) {
  const ids = groups.flatMap(g => g.items.map(([id]) => id));
  const [active, setActive] = useState(ids[0]);

  useEffect(() => {
    const sections = ids.map(id => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    const update = () => {
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      let current = sections[0]?.id;
      for (const section of sections) if (section.getBoundingClientRect().top <= OFFSET_PX) current = section.id;
      // The last sections are short: at the bottom of the page, the last one is being read.
      if (atBottom) current = sections[sections.length - 1]?.id;
      if (current) setActive(current);
    };
    // A dozen headings: cheap enough to measure on every scroll event.
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
    // The section ids are fixed for the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <nav aria-label="Docs" className="sticky top-8 flex flex-col gap-7">
      {groups.map(({ group, items }) => (
        <div key={group}>
          <p className="m-0 mb-2.5 font-mono text-[12px] text-[#6B6B6B]">{group}</p>
          <ul className="m-0 p-0 list-none flex flex-col text-[14px] border-l border-[#E6E6E6]">
            {items.map(([id, label]) => {
              const current = id === active;
              return (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    aria-current={current ? "location" : undefined}
                    onClick={() => setActive(id)}
                    className={`block -ml-px pl-3 py-1 border-l-2 ${
                      current
                        ? "border-[#2F49F5] text-[#2F49F5] font-medium"
                        : "border-transparent text-[#3D3D3D] hover:text-[#0E0E0E] hover:border-[#BDBDBD]"
                    }`}
                  >
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
