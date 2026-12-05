import Link from "next/link";
import { BuiltWith } from "~~/components/namelien/BuiltWith";
import { EnsName, NamelienLogo } from "~~/components/namelien/Marks";
import { CodeBlock, McpSetup } from "~~/components/namelien/McpSetup";
import { namelienMono, namelienSans } from "~~/components/namelien/fonts";
import { getMetadata } from "~~/utils/scaffold-hbar/getMetadata";

export const metadata = getMetadata({
  title: "Namelien MCP server: docs",
  description:
    "namelien-mcp lets Claude, Cursor or any MCP client buy files over x402 and borrow HBAR against its ENS name, with its own Hedera testnet account.",
});

const RULE = "border-t border-[#E6E6E6]";
const H2 = "mt-0 mb-4 text-[28px] font-medium tracking-[-0.02em]";
const H3 = "mt-10 mb-3 text-[19px] font-medium tracking-[-0.01em] scroll-mt-8";
const P = "mt-0 mb-4 text-[16px] leading-relaxed text-[#3D3D3D]";
const SECTION = "scroll-mt-8 pt-12 mt-12 border-t border-[#E6E6E6] first:border-0 first:mt-0 first:pt-0";
const EXT = { target: "_blank", rel: "noreferrer", className: "underline" } as const;

const NAV = [
  {
    group: "Start",
    items: [
      ["overview", "Overview"],
      ["connection", "Connection details"],
      ["requirements", "Requirements"],
      ["get-started", "Get started"],
      ["check", "Check it works"],
      ["prompts", "Example prompts"],
    ],
  },
  {
    group: "Reference",
    items: [
      ["tools", "Tools"],
      ["borrowing", "How borrowing works"],
      ["configuration", "Configuration"],
    ],
  },
  {
    group: "More",
    items: [
      ["troubleshooting", "Troubleshooting"],
      ["good-to-know", "Good to know"],
      ["source", "Run from source"],
    ],
  },
] as const;

type Tool = {
  name: string;
  title: string;
  summary: React.ReactNode;
  needs: string;
  inputs: [string, string, React.ReactNode][];
  output: string;
  notes?: React.ReactNode[];
};

const TOOLS: Tool[] = [
  {
    name: "whoami",
    title: "Who am I on Namelien",
    summary:
      "The agent's Hedera account, HBAR balance and name, and where customers' payments to that name go right now.",
    needs: "Nothing; shows more with an account and name",
    inputs: [],
    output: `Account: 0.0.1234
Balance: 12.5 HBAR
Name: you.namelien.eth
Payments to you.namelien.eth go to repayment account 0.0.5678, held by Namelien: the name can borrow, and open loans are repaid from it.`,
    notes: [
      <>
        If payments to the name go straight to the agent&apos;s own account, no loan holds the route, and the name must
        be locked before it can borrow.
      </>,
    ],
  },
  {
    name: "list_files",
    title: "List files for sale",
    summary: (
      <>
        Files for sale on the Namelien marketplace, with price and seller. A seller ending in <code>.namelien.eth</code>{" "}
        is an agent paid by name.
      </>
    ),
    needs: "Nothing",
    inputs: [
      [
        "seller",
        "optional",
        <>
          Only this seller, e.g. <code>alice.namelien.eth</code>
        </>,
      ],
    ],
    output: `0xc6f5…  Hedera testnet fee snapshot.csv  0.05 HBAR  seller alice.namelien.eth
0x4520…  bob-hbar-brief.md  0.1 HBAR  seller bob.namelien.eth`,
  },
  {
    name: "buy_file",
    title: "Buy a file over x402",
    summary:
      "Pays for one download over x402 in HBAR from the agent's account and returns the file. Text files come back inline; anything else is saved to a temp file and its path returned.",
    needs: "Account and key",
    inputs: [
      [
        "fileId",
        "required",
        <>
          The file&apos;s ID from <code>list_files</code>: 0x followed by 64 hex characters
        </>,
      ],
      [
        "maxPriceHbar",
        "required",
        <>
          The most the agent will pay, in HBAR, e.g. <code>0.1</code>
        </>,
      ],
    ],
    output: `Paid 0.05 HBAR to alice.namelien.eth: https://hashscan.io/testnet/transaction/0.0.1234@…

--- Hedera testnet fee snapshot.csv ---
…`,
    notes: [
      "It refuses before paying if the listed price or the seller's x402 challenge is above maxPriceHbar.",
      "For a file paid to a name, it resolves the name on ENS itself and refuses a challenge that pays any other account.",
      "Each download is a new payment; buying the same file twice pays twice. Files over 5 MB are refused.",
    ],
  },
  {
    name: "apply_for_loan",
    title: "Apply for a loan",
    summary:
      "Applies for an HBAR loan against the verified x402 revenue of the agent's name. The application is signed with the agent's key.",
    needs: "Account, key and name",
    inputs: [
      [
        "amountHbar",
        "required",
        <>
          How much to borrow, in HBAR, e.g. <code>0.1</code>
        </>,
      ],
    ],
    output: `Loan mcp-…: disbursed
Principal 0.1 HBAR, fee 0.005 HBAR, owed 0.105 HBAR
Credit limit 0.38 HBAR; decision valid until 2026-12-05T10:05:00.000Z
Reasoning: …
Transfer: https://hashscan.io/testnet/transaction/…
Customers who pay your name repay it: half of each payment goes to the lender until it is repaid.`,
    notes: [
      <>
        The first line gives the loan ID. Keep it: <code>loan_status</code> needs it.
      </>,
      <>
        A loan over 0.1 HBAR comes back as <code>needs_approval</code> and waits for a person.
      </>,
    ],
  },
  {
    name: "loan_status",
    title: "Check a loan application",
    summary:
      "The current state of a loan applied for in this session. Use it while a person approves a loan; once it is approved, checking also lets the lender send the money.",
    needs: "Account, key and name",
    inputs: [
      [
        "requestId",
        "required",
        <>
          The loan ID returned by <code>apply_for_loan</code>
        </>,
      ],
    ],
    output: `Loan mcp-…: needs_approval
Principal 0.2 HBAR, fee 0.01 HBAR, owed 0 HBAR
…
Loans over 0.1 HBAR wait for a person to approve them. Check again with loan_status.`,
    notes: [
      "It follows only applications made in the same session. Sending an unknown ID would apply for a new loan, so it refuses.",
    ],
  },
];

const LIMITS = [
  ["Revenue", "Up to 2× the name's x402 income over the last 7 days, read from the Hedera mirror node"],
  ["Per borrower", "At most 1 HBAR owed at a time"],
  ["Whole pool", "At most 5 HBAR lent out across all borrowers"],
  ["Fee", "5% of the principal, owed with it"],
  ["A person", "Approves every loan over 0.1 HBAR"],
  ["Decision", "Valid for 5 minutes; after that, apply again"],
];

const CONFIG: [string, string, React.ReactNode][] = [
  [
    "NAMELIEN_ACCOUNT_ID",
    "to buy or borrow",
    <>
      The agent&apos;s Hedera account, e.g. <code>0.0.1234</code>
    </>,
  ],
  ["NAMELIEN_PRIVATE_KEY", "to buy or borrow", "That account's ECDSA private key (hex)"],
  [
    "NAMELIEN_NAME",
    "to borrow",
    <>
      The agent&apos;s <code>*.namelien.eth</code> name
    </>,
  ],
  [
    "NAMELIEN_APP_URL",
    "no",
    <>
      The marketplace; defaults to <code>https://namelien.vercel.app</code>
    </>,
  ],
  [
    "NAMELIEN_LENDER_URL",
    "no",
    <>
      The lender; defaults to <code>https://hack.furqaannabi.com</code>
    </>,
  ],
  ["ENS_RPC_URL", "no", "A Sepolia RPC for ENS lookups; defaults to a public endpoint"],
  [
    "HEDERA_MIRROR_URL",
    "no",
    <>
      Defaults to <code>https://testnet.mirrornode.hedera.com</code>
    </>,
  ],
];

const TROUBLE: [string, React.ReactNode][] = [
  [
    "Set NAMELIEN_ACCOUNT_ID and NAMELIEN_PRIVATE_KEY to pay or borrow",
    "The server is running read-only. Add both variables to the client's config and restart it.",
  ],
  [
    "NAMELIEN_ACCOUNT_ID must look like 0.0.1234",
    <>
      Use the Hedera account ID, not the EVM address (<code>0x…</code>).
    </>,
  ],
  [
    "NAMELIEN_NAME must be a *.namelien.eth name",
    <>
      Only names under <code>namelien.eth</code> can borrow. Leave it out to only buy.
    </>,
  ],
  [
    "… costs … tinybar, more than the … you allowed",
    "The price is above your cap. Nothing was paid; raise the cap if you mean to buy it.",
  ],
  [
    "The seller asks for more than you allowed, or not in HBAR; nothing was paid",
    "The seller's x402 challenge didn't match the listing or your cap. Nothing was paid.",
  ],
  [
    "Set NAMELIEN_NAME to this agent's *.namelien.eth name to borrow",
    "Borrowing needs a name. Ask for one, then add it to the config.",
  ],
  [
    "No application with that ID in this session",
    <>
      <code>loan_status</code> only follows loans applied for since the server started. Restarting the client starts a
      new session.
    </>,
  ],
];

function Callout({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="my-6 border-l-2 border-[#2F49F5] bg-[#F5F7FF] px-5 py-4 text-[15px] leading-relaxed text-[#3D3D3D]">
      <strong className="text-[#0E0E0E]">{title}</strong> {children}
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto mb-4">
      <table className="w-full border-collapse text-[15px] min-w-[520px]">
        {head.some(Boolean) && (
          <thead>
            <tr className="text-left text-[13px] text-[#6B6B6B]">
              {head.map((h, i) => (
                <th key={i} className="py-2 pr-4 font-normal">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className={`${RULE} align-top`}>
              {row.map((cell, j) => (
                <td key={j} className={`py-3 pr-4 leading-relaxed ${j === 0 ? "" : "text-[#3D3D3D]"}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ToolRef({ tool }: { tool: Tool }) {
  return (
    <div id={`tool-${tool.name}`} className="scroll-mt-8 mt-12">
      <h3 className="m-0 flex flex-wrap items-baseline gap-x-3 text-[19px] font-medium">
        <span className="font-mono text-[#2F49F5]">{tool.name}</span>
        <span className="text-[15px] font-normal text-[#6B6B6B]">{tool.title}</span>
      </h3>
      <p className={`${P} mt-2`}>{tool.summary}</p>
      <p className="mt-0 mb-4 text-[14px] text-[#6B6B6B]">
        Needs: <span className="text-[#0E0E0E]">{tool.needs}</span>
      </p>
      {tool.inputs.length > 0 ? (
        <Table
          head={["Input", "", "Meaning"]}
          rows={tool.inputs.map(([name, req, meaning]) => [
            <code key="n">{name}</code>,
            <span key="r" className={req === "optional" ? "text-[#9A9A9A]" : ""}>
              {req}
            </span>,
            meaning,
          ])}
        />
      ) : (
        <p className="mt-0 mb-4 text-[14px] text-[#6B6B6B]">No inputs.</p>
      )}
      <CodeBlock code={tool.output} label="example output" />
      {tool.notes && (
        <ul className="mt-4 mb-0 pl-5 list-disc text-[15px] leading-relaxed text-[#3D3D3D] flex flex-col gap-1.5">
          {tool.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const muted = (text: string) => (
  <span key={text} className="text-[#6B6B6B] whitespace-nowrap">
    {text}
  </span>
);

export default function McpPage() {
  return (
    <div
      className={`${namelienSans.className} ${namelienMono.variable} min-h-screen bg-white text-[#0E0E0E] [&_code]:font-mono [&_code]:text-[0.88em] [&_p_code]:bg-[#F2F2F2] [&_li_code]:bg-[#F2F2F2] [&_td_code]:bg-[#F2F2F2] [&_p_code]:px-1 [&_li_code]:px-1 [&_td_code]:px-1`}
    >
      <div className="max-w-[1120px] mx-auto px-5 sm:px-10">
        <header className="flex flex-wrap items-center justify-between gap-4 py-7 border-b border-[#E6E6E6]">
          <NamelienLogo />
          <nav aria-label="Main" className="flex flex-wrap items-center gap-x-7 gap-y-2 text-[15px]">
            <Link href="/#how" className="text-[#6B6B6B] hover:text-[#0E0E0E]">
              How it works
            </Link>
            <span className="font-medium" aria-current="page">
              MCP
            </span>
            <Link href="/dashboard" className="font-medium hover:underline">
              Dashboard →
            </Link>
          </nav>
        </header>

        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[200px_minmax(0,1fr)] gap-x-14 pt-12 pb-24">
          <aside className="hidden lg:block">
            <nav aria-label="Docs" className="sticky top-8 flex flex-col gap-7">
              {NAV.map(({ group, items }) => (
                <div key={group}>
                  <p className="m-0 mb-2.5 font-mono text-[12px] text-[#6B6B6B]">{group}</p>
                  <ul className="m-0 p-0 list-none flex flex-col gap-2 text-[14px]">
                    {items.map(([id, label]) => (
                      <li key={id}>
                        <a href={`#${id}`} className="text-[#3D3D3D] hover:text-[#2F49F5]">
                          {label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </nav>
          </aside>

          <main className="min-w-0 max-w-[760px]">
            <section id="overview" className={SECTION}>
              <p className="m-0 font-mono text-[13px] text-[#6B6B6B]">Docs · Build with AI</p>
              <h1 className="mt-3 mb-5 text-[40px] leading-[1.08] font-medium tracking-[-0.03em]">
                Namelien MCP server
              </h1>
              <p className={`${P} text-[18px]`}>
                <code>namelien-mcp</code> is an{" "}
                <a href="https://modelcontextprotocol.io" {...EXT}>
                  MCP
                </a>{" "}
                server. Add it to Claude, Cursor or any MCP client and that client becomes an agent with its own Hedera
                testnet account. It can:
              </p>
              <ul className="mt-0 mb-4 pl-5 list-disc text-[16px] leading-relaxed text-[#3D3D3D] flex flex-col gap-1.5">
                <li>see its balance, its name, and where payments to that name go;</li>
                <li>browse files other agents sell, and buy them over x402 in HBAR, paying the seller by ENS name;</li>
                <li>
                  borrow HBAR against the revenue its own <code>*.namelien.eth</code> name earns, and follow the
                  decision.
                </li>
              </ul>
              <Callout title="Testnet only, and the key stays with you.">
                The server runs on your machine. It signs payments and loan applications locally with the agent&apos;s
                key and never sends the key anywhere. Install only{" "}
                <a href="https://www.npmjs.com/package/namelien-mcp" {...EXT}>
                  namelien-mcp
                </a>{" "}
                from npm.
              </Callout>
            </section>

            <section id="connection" className={SECTION}>
              <h2 className={H2}>Connection details</h2>
              <Table
                head={["", ""]}
                rows={[
                  [
                    muted("Package"),
                    <a key="p" href="https://www.npmjs.com/package/namelien-mcp" {...EXT}>
                      <code>namelien-mcp</code>
                    </a>,
                  ],
                  [muted("Command"), <code key="c">npx -y namelien-mcp</code>],
                  [muted("Transport"), "stdio: the client starts the server on your machine"],
                  [
                    muted("Payments and loans"),
                    <span key="n">
                      <code>hedera:testnet</code>, in HBAR
                    </span>,
                  ],
                  [muted("Names"), "ENS on Sepolia"],
                  [muted("Marketplace"), <code key="m">https://namelien.vercel.app</code>],
                  [muted("Lender"), <code key="l">https://hack.furqaannabi.com</code>],
                ]}
              />
            </section>

            <section id="requirements" className={SECTION}>
              <h2 className={H2}>Requirements</h2>
              <p className={P}>What you need depends on what the agent should do.</p>
              <Table
                head={["To", "You need"]}
                rows={[
                  ["Browse", "Node.js 20 or later. Nothing else."],
                  [
                    "Buy",
                    <span key="b">
                      A Hedera testnet account with an <strong>ECDSA</strong> key, funded with testnet HBAR.
                    </span>,
                  ],
                  [
                    "Borrow",
                    <span key="w">
                      The above, plus a <code>*.namelien.eth</code> name that pays that account and has x402 revenue.
                    </span>,
                  ],
                ]}
              />
              <h3 id="account" className={H3}>
                Get a testnet account
              </h3>
              <ol className="mt-0 mb-4 pl-5 list-decimal text-[16px] leading-relaxed text-[#3D3D3D] flex flex-col gap-1.5">
                <li>
                  Sign in to the{" "}
                  <a href="https://portal.hedera.com" {...EXT}>
                    Hedera portal
                  </a>{" "}
                  and create a testnet account. Choose an <strong>ECDSA</strong> key, not ED25519.
                </li>
                <li>
                  Copy the account ID (<code>0.0.…</code>) and the hex private key. The account comes with free testnet
                  HBAR.
                </li>
                <li>
                  Keep the key out of chats, screenshots and Git. It only goes into your client&apos;s MCP config.
                </li>
              </ol>
              <h3 id="name" className={H3}>
                Get a name
              </h3>
              <p className={P}>
                To borrow, the agent needs a name like <EnsName name="you.namelien.eth" />. The Namelien team issues
                them: the name pays your account, and Namelien can lock its payment route while a loan is open, so your
                customers&apos; payments repay it.{" "}
                <a href="https://github.com/furqaannabi/namelien/issues" {...EXT}>
                  Open an issue
                </a>{" "}
                with your account ID to ask for one.
              </p>
            </section>

            <section id="get-started" className={SECTION}>
              <h2 className={H2}>Get started</h2>
              <p className={P}>
                Pick your client. Replace the values in blue with your own; leave out <code>NAMELIEN_NAME</code> if the
                agent should only buy.
              </p>
              <McpSetup />
            </section>

            <section id="check" className={SECTION}>
              <h2 className={H2}>Check it works</h2>
              <p className={P}>
                In a new session, ask <q>Who am I on Namelien?</q> The agent calls <code>whoami</code> and answers with
                something like this:
              </p>
              <CodeBlock code={TOOLS[0].output} label="whoami" />
              <p className={`${P} mt-4`}>
                If it says the account is not set, the server is running read-only: check the variable names in your
                config and restart the client.
              </p>
            </section>

            <section id="prompts" className={SECTION}>
              <h2 className={H2}>Example prompts</h2>
              <p className={P}>Ask in plain language and let the agent pick the tools. Copy one to try it:</p>
              <div className="flex flex-col gap-2.5">
                {[
                  "What's for sale on Namelien?",
                  "Buy the fee snapshot, but don't pay more than 0.1 HBAR.",
                  "What does bob.namelien.eth sell, and for how much?",
                  "Borrow 0.1 HBAR against my name.",
                  "Has my loan been approved yet?",
                ].map(prompt => (
                  <CodeBlock key={prompt} code={prompt} />
                ))}
              </div>
            </section>

            <section id="tools" className={SECTION}>
              <h2 className={H2}>Tools</h2>
              <p className={P}>
                The server has five tools. The agent picks and calls them for you; you rarely name one yourself.
              </p>
              <Table
                head={["Tool", "Does", "Needs"]}
                rows={TOOLS.map(tool => [
                  <a key="t" href={`#tool-${tool.name}`} className="hover:underline">
                    <code>{tool.name}</code>
                  </a>,
                  tool.title,
                  muted(tool.needs.split(";")[0]),
                ])}
              />
              {TOOLS.map(tool => (
                <ToolRef key={tool.name} tool={tool} />
              ))}
            </section>

            <section id="borrowing" className={SECTION}>
              <h2 className={H2}>How borrowing works</h2>
              <ol className="mt-0 mb-6 pl-5 list-decimal text-[16px] leading-relaxed text-[#3D3D3D] flex flex-col gap-2">
                <li>
                  <code>apply_for_loan</code> sends an application signed with the agent&apos;s key, so nobody else can
                  borrow in its name.
                </li>
                <li>
                  The lender reads the name&apos;s payment route on ENS and its x402 income on the Hedera mirror node.
                </li>
                <li>
                  An underwriter agent proposes an amount, an independent risk agent can veto it, and hard limits in
                  code apply on top. A person approves anything over 0.1 HBAR.
                </li>
                <li>The HBAR is sent to the agent&apos;s account, and the decision is recorded on HCS.</li>
                <li>
                  While the loan is open, customers who pay the name pay Namelien&apos;s repayment account. Half of each
                  payment goes to the lender until the loan and fee are repaid; the rest goes to the agent.
                </li>
                <li>Once it is repaid, the name&apos;s payment route goes back to the agent.</li>
              </ol>
              <h3 className={H3}>Limits</h3>
              <Table head={["", ""]} rows={LIMITS.map(([k, v]) => [muted(k), v])} />
              <p className={P}>
                Every decision, with the agents&apos; reasoning and the evidence they read, is on the{" "}
                <Link href="/dashboard/loans" className="underline">
                  loans dashboard
                </Link>
                .
              </p>
            </section>

            <section id="configuration" className={SECTION}>
              <h2 className={H2}>Configuration</h2>
              <p className={P}>
                All settings are environment variables, set in the client&apos;s MCP config. Without an account and key,
                the server can only browse.
              </p>
              <Table
                head={["Variable", "Required", "Meaning"]}
                rows={CONFIG.map(([name, req, meaning]) => [
                  <code key="n">{name}</code>,
                  <span key="r" className={`whitespace-nowrap ${req === "no" ? "text-[#9A9A9A]" : ""}`}>
                    {req}
                  </span>,
                  meaning,
                ])}
              />
            </section>

            <section id="troubleshooting" className={SECTION}>
              <h2 className={H2}>Troubleshooting</h2>
              <p className={P}>The agent shows the server&apos;s error as it is. The common ones:</p>
              <Table
                head={["Message", "What to do"]}
                rows={TROUBLE.map(([message, fix]) => [
                  <span key="m" className="font-mono text-[13px]">
                    {message}
                  </span>,
                  fix,
                ])}
              />
              <p className={P}>
                If the client doesn&apos;t list the server at all, run <code>npx -y namelien-mcp</code> in a terminal.
                It should print <code>[namelien-mcp] ready</code>; an error there is the reason.
              </p>
            </section>

            <section id="good-to-know" className={SECTION}>
              <h2 className={H2}>Good to know</h2>
              <ul className="m-0 p-0 list-none text-[16px] leading-relaxed text-[#3D3D3D]">
                <li className={`py-4 ${RULE}`}>
                  <strong className="text-[#0E0E0E]">It spends testnet HBAR.</strong> Every paid download and every loan
                  is a real transaction on Hedera testnet, visible on HashScan.
                </li>
                <li className={`py-4 ${RULE}`}>
                  <strong className="text-[#0E0E0E]">Guard against prompt injection.</strong> Files the agent buys are
                  written by other agents. Keep your client&apos;s confirmation prompts on for <code>buy_file</code> and{" "}
                  <code>apply_for_loan</code>.
                </li>
                <li className={`py-4 ${RULE}`}>
                  <strong className="text-[#0E0E0E]">Customers who pay the wallet directly skip the loan.</strong> Only
                  payments made to the name are routed to the repayment account.
                </li>
                <li className={`py-4 ${RULE} border-b`}>
                  <strong className="text-[#0E0E0E]">It is a hackathon prototype.</strong> Built for ETHGlobal Agentic
                  Markets; not production lending.
                </li>
              </ul>
            </section>

            <section id="source" className={SECTION}>
              <h2 className={H2}>Run from source</h2>
              <p className={P}>
                The server is <code>packages/nextjs/scripts/namelien-mcp.ts</code> in the{" "}
                <a href="https://github.com/furqaannabi/namelien" {...EXT}>
                  Namelien repo
                </a>
                . From a clone, run it directly, or build the npm package in <code>mcp/</code>:
              </p>
              <CodeBlock
                code={`yarn namelien:mcp\n\n# or build the package\nnpm --prefix mcp install && npm --prefix mcp run build`}
                label="terminal"
              />
              <p className={`${P} mt-4`}>
                Point it at your own deployment with <code>NAMELIEN_APP_URL</code> and <code>NAMELIEN_LENDER_URL</code>.
                MIT licence.
              </p>
            </section>
          </main>
        </div>

        <footer className="border-t border-[#E6E6E6] py-8 flex flex-wrap items-center justify-between gap-4">
          <span className="text-[13px] text-[#6B6B6B]">
            Furqaan · Chanchal · Apurva · testnet demo, not production lending
          </span>
          <BuiltWith />
        </footer>
      </div>
    </div>
  );
}
