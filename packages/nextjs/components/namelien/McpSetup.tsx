"use client";

import { useState } from "react";

/** A code block with a Copy button. Placeholders like <your key> are marked in blue. */
export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const button = (
    <button
      type="button"
      onClick={copy}
      className={`shrink-0 px-2.5 py-1 font-mono text-[12px] border bg-nl-bg ${
        copied
          ? "text-nl-accent border-nl-accent"
          : "text-nl-muted border-nl-rule hover:text-nl-ink hover:border-nl-rule-strong"
      }`}
      aria-label={label ? `Copy ${label}` : `Copy: ${code}`}
    >
      {copied ? "Copied ✓" : "Copy"}
    </button>
  );
  // A one-line prompt: a quiet card with the copy button beside it.
  if (!label)
    return (
      <div className="flex items-center gap-4 border border-nl-rule bg-nl-panel pl-4 pr-2.5 py-2.5 hover:border-nl-rule-strong">
        <span className="text-[15px] text-nl-ink flex-1 min-w-0">{code}</span>
        {button}
      </div>
    );
  return (
    <div className="border border-nl-rule bg-nl-panel">
      <div className="flex items-center justify-between gap-4 pl-4 pr-2.5 py-2 border-b border-nl-rule bg-nl-bg">
        <span className="font-mono text-[12px] text-nl-muted">{label}</span>
        {button}
      </div>
      <pre className="m-0 px-4 py-4 overflow-x-auto font-mono text-[13px] leading-[1.75] whitespace-pre text-nl-ink">
        {code.split(/(<[^>]+>)/).map((part, i) =>
          part.startsWith("<") ? (
            <span key={i} className="text-nl-accent">
              {part}
            </span>
          ) : (
            part
          ),
        )}
      </pre>
    </div>
  );
}

const CLAUDE_CODE = `claude mcp add namelien -- npx -y namelien-mcp`;

const CLAUDE_CODE_OWN = `claude mcp add namelien \\
  -e NAMELIEN_ACCOUNT_ID=0.0.1234 \\
  -e NAMELIEN_PRIVATE_KEY=<your ECDSA private key> \\
  -- npx -y namelien-mcp`;

const JSON_CONFIG = `{
  "mcpServers": {
    "namelien": {
      "command": "npx",
      "args": ["-y", "namelien-mcp"]
    }
  }
}`;

const OWN_ACCOUNT = (
  <>
    To use an account you already have, add <code>NAMELIEN_ACCOUNT_ID</code> and <code>NAMELIEN_PRIVATE_KEY</code> under{" "}
    <code>env</code>.
  </>
);

type Client = { id: string; label: string; steps: React.ReactNode[] };

const CLIENTS: Client[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    steps: [
      <>Add the server. The agent gets its own key and testnet wallet on first use.</>,
      <CodeBlock key="c" code={CLAUDE_CODE} label="terminal" />,
      <>To use an account you already have, pass it instead:</>,
      <CodeBlock key="o" code={CLAUDE_CODE_OWN} label="terminal" />,
      <>
        Start a new session and run <code>/mcp</code>: <code>namelien</code> should be listed as connected.
      </>,
    ],
  },
  {
    id: "claude-desktop",
    label: "Claude Desktop",
    steps: [
      <>
        Open Settings → Developer → Edit Config. This opens <code>claude_desktop_config.json</code>.
      </>,
      <>
        Add <code>namelien</code> under <code>mcpServers</code>:
      </>,
      <CodeBlock key="c" code={JSON_CONFIG} label="claude_desktop_config.json" />,
      OWN_ACCOUNT,
      <>Quit and reopen Claude Desktop. The Namelien tools appear in the tools menu.</>,
    ],
  },
  {
    id: "cursor",
    label: "Cursor",
    steps: [
      <>
        Open <code>~/.cursor/mcp.json</code>, or <code>.cursor/mcp.json</code> in a project.
      </>,
      <>
        Add <code>namelien</code> under <code>mcpServers</code>:
      </>,
      <CodeBlock key="c" code={JSON_CONFIG} label="mcp.json" />,
      OWN_ACCOUNT,
      <>
        Check that <code>namelien</code> is enabled in Cursor Settings → MCP.
      </>,
    ],
  },
  {
    id: "other",
    label: "Other clients",
    steps: [
      <>
        Any MCP client that runs local stdio servers works. The command is <code>npx -y namelien-mcp</code>.
      </>,
      <CodeBlock key="c" code={JSON_CONFIG} label="mcp config" />,
      OWN_ACCOUNT,
    ],
  },
];

/** The per-client setup steps, as tabs. */
export function McpSetup() {
  const [active, setActive] = useState(CLIENTS[0].id);
  const client = CLIENTS.find(c => c.id === active) ?? CLIENTS[0];
  return (
    <div>
      <div role="tablist" aria-label="MCP client" className="flex gap-x-1 overflow-x-auto border-b border-nl-rule">
        {CLIENTS.map(c => (
          <button
            key={c.id}
            type="button"
            role="tab"
            id={`tab-${c.id}`}
            aria-selected={c.id === active}
            aria-controls={`panel-${c.id}`}
            onClick={() => setActive(c.id)}
            className={`shrink-0 whitespace-nowrap px-4 py-3 text-[15px] border-b-2 ${
              c.id === active
                ? "border-nl-accent text-nl-ink font-medium"
                : "border-transparent text-nl-muted hover:text-nl-ink"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${client.id}`} aria-labelledby={`tab-${client.id}`} className="pt-6">
        <ol className="m-0 p-0 list-none flex flex-col gap-4">
          {numbered(client.steps).map(({ step, n }, i) =>
            n === undefined ? (
              <li key={i} className="pl-10">
                {step}
              </li>
            ) : (
              <li key={i} className="flex gap-4 text-[16px] leading-relaxed text-nl-body">
                <span className="shrink-0 w-6 h-6 mt-0.5 grid place-items-center border border-nl-accent text-nl-accent font-mono text-[12px]">
                  {n}
                </span>
                <span>{step}</span>
              </li>
            ),
          )}
        </ol>
      </div>
    </div>
  );
}

// Code blocks belong to the step before them and take no number.
function numbered(steps: React.ReactNode[]) {
  let n = 0;
  return steps.map(step => {
    const isCode = typeof step === "object" && step !== null && "type" in step && step.type === CodeBlock;
    return { step, n: isCode ? undefined : ++n };
  });
}
