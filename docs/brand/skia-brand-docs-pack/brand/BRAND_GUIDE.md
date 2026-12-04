---
title: "Skia brand guide"
description: "How Skia looks, sounds and describes itself: voice, claims, terminology, design system, and writing rules for people and AI assistants."
---

# Skia brand guide

Version 1.2, 2026-12-03. Owner: Pete Duhon (founder). Replaces the directional brand spec v1.0 (November 2026).

This file is the repository's source for how Skia looks, sounds and describes itself. Read it before you write a README, a docs page, an API description, a post, a deck or a grant application. If you are an AI assistant, treat it as binding instructions, and read the section "Writing rules for AI assistants" first.

## How to use this guide

Three rules decide any conflict.

1. **Facts come from the code and the spec, words come from this guide.** If this guide and the OpenAPI spec disagree about what the system does, the spec and the contracts win, and this guide gets fixed. If they disagree about how to say it, this guide wins.
2. **Marketing lags production.** Describe only what runs today, in the state it runs. Plans are labelled as plans. A feature that is built but not deployed is "in progress", never "live".
3. **No rush.** Skia is a testnet protocol. Slow, exact and true beats fast and impressive.

Facts that change quickly (network lists, contract addresses, versions, test receipts) do not live in this file. They live in `deployments/`, in the OpenAPI file and in `docs/`. This guide says how to write about them, not what the current values are.

## Vision

Skia is settlement infrastructure for AI agents.

An autonomous agent that needs to move value should be able to ask for a firm price, commit to it, settle it, and read back exactly what happened, through one call path, without a human in the loop and without guessing.

## Mission

Build the settlement layer that lets autonomous agents quote, commit and settle value on chain, safely and legibly: one relayer today, open contracts, plain failures, and honest status at every step.

## Positioning

**What Skia is.** A settlement protocol with three agent facing surfaces: an MCP server (the primary interface), a TypeScript SDK (`@skia-money/sdk`) and an HTTP API. Skia's own contracts settle orders that the relayer signs. Today it runs on testnets only.

**What Skia is not.** It is not a token, an exchange front end, a wallet product, a bridge or a network. Use "protocol", never "network", because one relayer signs every quote today. Test wallets are server held today, so Skia makes no custody claim.

**First users.** Autonomous agents and the builders who deploy them. "AI agents" is the first audience and a subset of the eventual one: anyone can create a smart account through the protocol, so wallets, institutions and individuals follow. That widening is not a launch concern; do not write for it yet. Wallets and institutions reach Skia through the SDK and the API. Individuals reach Skia through wallets, not directly.

**Why an agent would use it.** One call for a firm price, gas handled, safe retries, a readable result. Skia sits alongside existing liquidity; it does not name or compare itself with other protocols in public copy.

**The standard we build toward.** x402 is the payment standard for agents and the direction of travel. Skia's own paid quote flow is custom and simulated today, so Skia never says "x402 compatible" until it speaks the standard.

## Voice and tone

Plain, exact, calm. A senior engineer explaining a system to a colleague who will check the answer.

| Do | Do not |
|---|---|
| Say what happens, in the order it happens | Sell, hype or predict |
| Use numbers, names and states that can be checked | Use adjectives where a fact would fit |
| Say "not yet" and "in progress" out loud | Hide a limit in a footnote |
| Short sentences; one idea each | Stack three claims in one sentence |
| Write for a reader who will run the code | Write for a reader who will skim a pitch |

Hard style rules for every file, post and page:

- No em dashes, no en dashes. Use a colon, a semicolon or parentheses instead.
- No emoji, no hashtags, no exclamation marks.
- No centered or italic paragraphs.
- Sentence case for headings.
- Spell out numbers under ten in prose; use numerals in tables, code and measurements.
- Dates are ISO (`2026-12-03`) in docs and tables.

Reference points for register: the best parts of Stripe, Plaid and Ethereum Foundation documentation. Reference points for restraint: an incident report.

## Messaging hierarchy

Use these levels in order. Pick the shortest one that fits the space; never mix levels in one headline.

**Level 1 (headline, README first line, social bio)**
Settlement infrastructure for AI agents.

**Level 2 (one sentence)**
Skia quotes, commits and settles token swaps for AI agents through an MCP server, an SDK and an API. Testnet today.

**Level 3 (short paragraph)**
Skia is a settlement protocol for AI agents, running on testnet. An agent asks for a quote, commits to it and reveals it; an order signed by the relayer then settles through Skia's own SwapERC20 contract. Agents reach it through an MCP server, an SDK and an HTTP API. Contracts are deployed on several testnets; say which one settles on chain today and that the others are simulated. Test tokens have no value.

**Level 4 (supporting facts, in docs only)**
The sequence (quote, commit, reveal), the order format, smart accounts and session keys, the registry, gas sponsorship (state its status), the error codes. Each fact carries its status word (see "Status words").

Decision (2026-12-03): through the hackathon, every surface uses Level 1, "Settlement infrastructure for AI agents." After the hackathon the headline moves to "Sovereign settlement for the agentic economy." The claims table below still bans "sovereign" until bring your own keys passes end to end, so the switch waits for that test as well as the date. When it happens, update the landing page, the README first line, the docs `description` and the social bio together.

## Claims discipline

Every public sentence must match the code or the spec on the day it ships. Use this table as a checklist.

| Do not say | Because | Say instead |
|---|---|---|
| Sovereign, self custody, non custodial | Test wallets are server held; external custody is typed but not verified end to end | "Test wallets are server held today. End to end self custody is designed; verification is in progress." |
| Trustless | One relayer signs every quote | "Orders are signed by the relayer and settled by open contracts." |
| MEV protected, front running safe | The commit is server side bookkeeping with no on chain commit | "The server records a commitment that binds an intent to a taker under an expiry." |
| Commitment verified | Nothing verifies it on chain | "Commitment recorded." |
| Audited, secure, battle tested | No audit claim has been approved | Describe what was tested and by whom, with a date |
| Censorship resistant, unstoppable | The owner does not want this claim; the code speaks for itself | Say nothing; show the contract |
| x402 compatible | The paid quote flow is custom and simulated | "Skia's paid quote flow is its own format today and is simulated." |
| Spend limits, caps, allowlists "enforced" | Deployed accounts check call shape and ETH value only; token caps need the account upgrade | "Session keys limit call shape and ETH value today. Token caps are built and not deployed." |
| Settles on all networks | The API settles on chain on one network at a time | "Contracts are deployed on N networks; the API settles on chain on X today and simulates the rest." |
| Gas sponsorship is available | Funded for testing only | "Gas sponsorship is in progress." |
| First, only, leading, moat, the Stripe of anything | Unprovable; invites attack | State what it does |
| Agentic shadow bank, collateral velocity engine | Retired internal phrases | Do not use |
| Token, points, airdrop, rewards | No token or points program exists | Do not discuss |
| Partner names, planned integrations, chain launch dates | Not approved for publication | Do not name until the owner approves |
| Unfixed security findings | Disclose in the spec and with the owner, not in marketing | Link to the spec's disclosures |

Rules that always apply:

- **Testnet is stated every time.** Any page that shows a result says it is testnet. USD values on testnet mean nothing; never design or write around dollar totals.
- **Say on chain or simulated, every time.** A result carries `settlementMode` (and `onChain`). A simulated settlement has no transaction hash and never links to an explorer.
- **Registry rows with `executableNow: false` stay out of public copy.** They are declared data, not capability. Stock token rows are the same.
- **"Sovereign" has one allowed use:** as the proper name of an API layer where the spec names it. It is never a brand adjective.
- **Skia runs alongside existing liquidity sources.** Do not name MetaMask, AirSwap or Uniswap in marketing copy. Technical pages may state that SwapERC20 is Skia's own contract, compatible with the AirSwap v4 signing domain, and not AirSwap's audited deployment.
- **Testnet keys are zero value.** Mainnet keys come from a separate key ceremony. Never imply they are the same.

### Status words

Use exactly these three, with the state mark beside them where the medium allows.

| Word | Meaning | Mark |
|---|---|---|
| Live | Runs today and has evidence (a receipt, a test, a deployed address) | Solid Ice square |
| In progress | Built or underway, not deployed or not verified end to end | Outlined amber square |
| Planned | Designed, not built | Dashed grey square |

Settlement and order states (what the API returns): `executed`, `pending`, `failed`, `expired`. A state is always carried by shape plus label, never by color alone.

## Terminology

Use one word for one thing. Changing a word in one place changes it everywhere.

| Use | Meaning | Avoid |
|---|---|---|
| Agent | An autonomous program that holds a wallet and acts without a human per step | Bot, AI wallet, automation script |
| Settlement | The on chain transfer that completes an order | Payment, transaction (when you mean the whole flow) |
| Quote | A firm price the relayer signs, with an expiry | Estimate, rate |
| Commit | The recorded binding of an intent to a taker under an expiry | Lock, verify, escrow |
| Reveal | The step that submits the order for settlement | Execute (as the step name), confirm |
| Order | The signed EIP-712 message that the contract settles | Ticket, intent (except inside "intent" as spec term) |
| Relayer | The party that signs quotes and submits settlement | Operator, solver, market maker |
| Smart account | An ERC-4337 account that holds an agent's funds | AI wallet, agent wallet |
| Session key | A scoped, expiring key an agent uses on a smart account | API key, sub account |
| Sponsorship | The paymaster paying gas for a settlement call | Gasless (as a promise), free gas |
| Registry | The read only list of routes and states (`GET /api/registry`) | Marketplace, directory |
| Testnet | Where everything runs today | Devnet, sandbox, beta |
| Protocol | What Skia is | Network, chain, platform |

Terms that are not canonical yet and stay out of public copy: Escrow, Invoice and obligation (not shipped), Meridian, staking, yield and portfolio management (not shipped), "Canonical" versus "New" network labels (retired).

"Pentad" was the name of release v0.2.0, not a company or an operator. It is retired.

## Naming conventions

| Thing | Convention |
|---|---|
| Brand | **Skia**, capitalized in prose. `SKIA` only inside the wordmark. Never "SKIA protocol" or "Skia Money" |
| Name origin | σκιά, Greek for shadow. Use it sparingly: the About page and the first post |
| Domains | `skia.money` (intro site), `docs.skia.money` (docs), `api.skia.money` (API). `sdk.skia.money` only after `packages/skia-sdk/` stabilizes |
| Repository | `github.com/skia-money/skia`; MIT license; the repository is the source of truth |
| Package | `@skia-money/sdk` |
| MCP tools | `skia_` prefix, snake case: `skia_get_quote`, `skia_commit`, `skia_reveal`, `skia_swap`, and so on |
| Chain parameter | The API's lowercase string key (`ethereum`, `base`, `arbitrum`, `robinhood`, `mantle`, `ink`, `xlayer`, `monad`), never a numeric id on the wire |
| Chain display | Full testnet name: "Ethereum Sepolia", "Arbitrum Sepolia", "Monad Testnet". Always cite the testnet chain id in tables |
| Addresses | Full address in backticks on first use; shortened (`0x8867...0Db42`) afterwards. Link to the explorer only for on chain results |
| Versions | `v0.4.7` form. Every page says which spec version it was written against |
| Contact | `info@skia.money`, displayed as `info[]skia.money` on web pages so the page source holds no plain copy |
| Social handle | Not final. The first choice is `@skia_money` |

Chain names are never shown as logos. Use text.

## Design system

Dark first, with a full light theme. Contemporary Swiss in spirit: left aligned, ruled, quiet, with one accent that means "settled".

### Logo

The mark is "Route": a 2 x 2 grid with two walls opened so the path reads as an S, and one solid block at rest in the lower right. It was approved on 2026-11-12.

- Geometry (64 x 64 viewBox): `<path d="M58 20V6H6V32H58V58H6V44" fill="none" stroke-width="4"/>` and `<rect x="38" y="38" width="14" height="14"/>`. The stroke is 2 px at 32 px.
- The path is Bone on dark, Void on light. The block is always the accent.
- Wordmark: custom drawn SKIA with an open A. It is a placeholder; final outlines will be cut from licensed Neue Haas Grotesk.
- Clear space: at least the height of the block (14 units of 64) on every side. Minimum size: mark 16 px, horizontal logo 96 px wide.
- Do not recolor the block, add effects or gradients, rotate the mark, outline the wordmark, set the mark on a busy image, or redraw it.

Files (delivered in the brand kit; the docs site needs two of them):

| Use | File |
|---|---|
| Docs logo, dark theme | `skia-logo-horizontal.svg` (Bone path, Ice block) |
| Docs logo, light theme | `skia-logo-horizontal-on-light.svg` |
| Favicon | `skia-favicon.svg`, `favicon.ico`, PNG at 32, 64 and 128 |
| App icon | `skia-app-icon.svg` |
| Stacked lockup | `skia-logo-stacked.svg` and `skia-logo-stacked-on-light.svg` |
| Mark only | `skia-mark.svg` and `skia-mark-on-light.svg` |
| Raster | horizontal logo at 512, 1024, 2048; mark on Void at 512, 1024, 2048 |

### Color

| Token | Dark | Light | Use |
|---|---|---|---|
| Background | Void `#0A0A0B` | Bone `#F5F5F0` | Page |
| Surface | Carbon `#141416` | `#ECECE5` | Panels, code blocks |
| Rule | `#2A2A30` | `#CFCFC6` | 1 px lines |
| Text | Bone `#F5F5F0` | Carbon `#141416` | Body |
| Muted text | Ash `#A0A0A0` | `#55555C` | Labels, captions |
| Accent (graphics) | Ice `#5CD6FF` | `#0090C0` | The settled block, state marks, focus rings |
| Accent (text) | Ice `#5CD6FF` | `#006C8F` | Links and inline accent text on light |
| Button | Ice with Void text | Carbon with Bone text | Primary action |
| Pending | Amber `#FFB800` | `#9A6B00` | Pending state only |
| Failed | Red `#FF3B5C` | Red `#FF3B5C` | Failed state only |

Rules:

- Text on the accent is always Void (`#0A0A0B`).
- On light backgrounds, `#0090C0` is for graphics only (3.34:1 on Bone). Use `#006C8F` (5.42:1) for any text.
- Light amber `#9A6B00` is for graphics and labelled marks (4.29:1); do not use it for body text.
- Contrast on dark: Ice 11.8:1, Ash 7.57:1, red 5.68:1.
- The old rule "never combine the accent and red in one view" is retired. States rely on shape plus label.
- Settle Green `#00FF94` and Signal Teal `#00E5C7` are dropped. Do not reintroduce them, and do not use generic blues, teals or greens from other guides.

### State marks

| State | Mark | Color |
|---|---|---|
| Executed | Solid square | Ice |
| Pending | Outlined square | Amber |
| Failed | Cross | Red |
| Expired | Dashed square | Ash |

Always draw the mark with its label ("Executed", "Pending", "Failed", "Expired"). Never use color alone.

### Type

| Role | Face | Notes |
|---|---|---|
| Display (h1, h2) | Neue Haas Grotesk Display Pro, once licensed; Inter Tight 700 until then | `letter-spacing: -0.01em`, `text-wrap: balance` |
| Body and h3 | Inter 400 and 500 | 16 px, line height 1.6, measure about 65 characters |
| Code, labels, hashes | JetBrains Mono 400 and 500 | Labels are 12 px, uppercase, 0.08em tracking |

### Layout and components

- Left aligned. Two columns per section on wide screens; one column below about 720 px.
- 1 px rules and ruled rows instead of cards. Radius 8 px.
- No icons, no chain logos, no centered or italic paragraphs, no scroll animations, no decorative gradients.
- Respect `prefers-reduced-motion`.
- Buttons: 48 px minimum height, 8 px radius.
- "To confirm" tags are styled loud (amber background) so none reach production unnoticed.

### UX principles

Reference: the Facebook Login user experience guide and Design at Meta tools. Show value first. Avoid unnecessary steps. Ask for permission in context. Provide a way out. Test and measure.

## Developer experience principles

Developer experience is a protocol feature. These principles decide trade offs in the SDK, the API, the MCP tools and the docs.

1. **Settlement before speculation.** Nothing in Skia depends on a token, a price view or a promise of returns.
2. **Infrastructure before applications.** Make the primitive reliable before building surfaces on it. The landing page is an introduction, not a front end.
3. **One call path first.** An agent should get a firm quote, commit and settle with the fewest decisions. Add options after the default path works.
4. **Check before you spend.** Offer a dry run (the SDK ships a dry run check) so a failure costs nothing.
5. **Failures are readable.** An error says what failed, why, and what to do next. One code never covers several unrelated failures.
6. **Always say what is real.** Every result states whether it settled on chain or was simulated, and carries the hash only when there is one.
7. **Stable names.** Tool names, field names, error codes and chain keys do not change without a version bump and a changelog line.
8. **Safe retries.** Repeating a call with the same inputs must not move value twice.
9. **Testnet is a promise to be honest, not a license to be sloppy.** Test as if value were at stake; say that it is not.

## Documentation principles

Documentation is part of the product. A docs page is correct, runnable and dated, or it is not published.

1. **Every page names its source.** State the spec version it was written against and link the file or contract that backs it.
2. **Every example runs.** Copy and paste, on testnet, from a fresh wallet, with the expected output shown. Mark any simulated output as simulated.
3. **Lead with the working path.** The first code block on a quickstart is the shortest call that returns a quote. Put the signing trap (the order uses the nested typehash; a flat field digest fails) before the first signed order.
4. **Status on every page.** A banner or tag with Live, In progress or Planned, and "on chain" or "simulated" where it applies.
5. **Known limits get a page.** Disclose them plainly (account version, bearer authentication, nonce behavior). Link to the spec's disclosures; do not soften them and do not dramatize them.
6. **Reference is generated, guides are written.** The API reference comes from the OpenAPI yaml. Guides explain when and why.
7. **One concept per page, in sentence case, with the question as the title** where possible ("How a settlement runs").
8. **Changes are logged.** Every behavior change gets a dated changelog line.

Suggested docs structure (`docs.skia.money`): Introduction, Quick start, How a settlement runs, Concepts (agents, smart accounts, session keys, the registry), Architecture, API reference (from OpenAPI), SDK, MCP tools, Networks and deployments, Known limits, Changelog. Suggested site map (`skia.money`): Home, About, Documentation, SDK, Roadmap, GitHub.

Internal material (the Testnet Guide, test plans, prototypes) stays out of the public docs until the APIs are live and the domain is connected.

## Writing rules for AI assistants

These apply to any assistant that drafts text, code comments, docs, posts or decks for Skia.

1. **Read this file and the OpenAPI spec before writing.** If a fact is not in the spec, the contracts or this guide, ask the owner. Do not infer, round up or fill a gap with something plausible.
2. **Never invent.** No invented numbers, addresses, hashes, partner names, dates, audit status, user counts or roadmap commitments.
3. **Use the claims table.** If a sentence matches a "Do not say" row, rewrite it with the "Say instead" text.
4. **Label status and mode.** Every feature gets a status word; every result gets on chain or simulated.
5. **Respect the style rules.** No dashes, no emoji, no hashtags, sentence case headings, plain verbs.
6. **Prefer showing to claiming.** A receipt, a test result or a contract address beats an adjective.
7. **Do not name other protocols or people** in marketing copy.
8. **Do not publish the owner's personal email address.** The public contact is `info@skia.money`.
9. **Flag uncertainty at the top of the draft,** not in a footnote.
10. **When this guide is stale, say so.** Propose the edit to this file rather than working around it.

### How Skia speaks to agents

Agents read the docs and the tool descriptions too. Write for them.

- Tool descriptions say what the tool does, its inputs, whether the result is on chain or simulated, and what failures look like.
- Error responses carry a stable code, a one line cause and a next action.
- Docs pages are plain text first; avoid content that exists only in images or interactive widgets.
- Mintlify serves page content that agents can fetch as Markdown and publishes an index for them (the pages on Mintlify's own docs returned Markdown when `.md` was added to the address). Confirm the same on `docs.skia.money` once it is live.
- Keep one canonical page per concept so an agent does not find two answers.

## Repository layout

Place files so the guide, the assets and the docs tool agree.

```
docs/
  docs.json               (Mintlify configuration; already exists, see the appendix)
  .mintignore             (new; see the appendix)
  introduction.mdx, quickstart.mdx, architecture.mdx, concepts/, sdk/, examples/,
  api-reference/, mcp-server.mdx   (the published pages, listed in docs.json)
  mvp-spec-v0.4.7.yaml    (the API reference source)
  brand/
    BRAND_GUIDE.md        (this file)
    assets/               (logo and favicon files listed above)
  ops/, phase2/, workstreams/, release notes, older specs   (working papers; see the appendix)
```

The Mintlify docs root is `docs/`, which already holds a `docs.json` and the published pages. It also holds working papers. See the appendix before you connect Mintlify.

## Appendix: Mintlify mapping

Mintlify does not read this guide to style the site. Styling comes from `docs.json`. This guide is source material for writing pages and for AI assistants. The fields below were checked against Mintlify's published settings documentation on 2026-12-03; preview the result and adjust, because Mintlify's theme decides how it uses each color.

```json
{
  "theme": "mint",
  "name": "Skia",
  "colors": {
    "primary": "#006C8F",
    "light": "#5CD6FF",
    "dark": "#0090C0"
  },
  "logo": {
    "light": "/brand/assets/skia-logo-horizontal-on-light.svg",
    "dark": "/brand/assets/skia-logo-horizontal.svg",
    "href": "https://skia.money"
  },
  "favicon": "/brand/assets/skia-favicon.svg",
  "appearance": { "default": "dark", "strict": false },
  "fonts": {
    "heading": { "family": "Inter Tight", "weight": 700 },
    "body": { "family": "Inter" }
  },
  "background": {
    "color": { "light": "#F5F5F0", "dark": "#0A0A0B" }
  },
  "styling": { "codeblocks": "dark" },
  "icons": { "library": "lucide" }
}
```

How each setting maps to the system above:

| `docs.json` field | Value | Why |
|---|---|---|
| `colors.primary` | `#006C8F` | The accent text color on light; it passes contrast for text |
| `colors.light` | `#5CD6FF` | Mintlify uses it for emphasis in dark mode; this is Ice |
| `colors.dark` | `#0090C0` | Mintlify uses it for buttons and hover; the graphic accent. Our own buttons are Carbon with Bone text on light, which `docs.json` cannot express, so check contrast on the rendered buttons |
| `logo.light` and `logo.dark` | on light file; Bone and Ice file | Both are required together in the object form |
| `appearance.default` | `dark` | Dark first; `strict` stays false so the light theme remains available |
| `fonts` | Inter Tight for headings, Inter for body | Google Fonts names load automatically. Neue Haas Grotesk needs `source` and `format` and a licence; add it only then. JetBrains Mono for code is not a `docs.json` field; set it with a custom stylesheet if needed |
| `background.color` | Bone and Void | Matches the landing page. Do not set `background.decoration` (no gradients or grids) |
| `styling.codeblocks` | `dark` | Code blocks stay on the dark surface |
| `icons.library` | `lucide` | Only matters if an icon is used. Our rule is no decorative icons: leave `icon` off pages, cards and groups |

Page conventions inside Mintlify:

- Use `Steps` for quote, commit, reveal; `CodeGroup` for the same call in `curl`, the SDK and MCP; `Note` for status; `Warning` for known limits.
- Do not use decorative cards with icons. Use plain lists or ruled tables.
- Put the status word and the on chain or simulated label at the top of each page, in plain text.

The repository already has a `docs/docs.json` with the navigation and the API reference wired to `mvp-spec-v0.4.7.yaml`. Merge, do not replace: keep `$schema`, `navigation` and the `openapi` entry. Replace `colors` (the current green values `#059669`, `#34D399` and `#047857` are not Skia's), and add `logo`, `appearance`, `fonts`, `background`, `styling` and `icons` from the block above. Replace the current `description`, which uses a dash and advertises the invoice ledger (not served yet; the paths answer `501 PHASE_GATED`), with: "Documentation for the Skia settlement API: quote, commit and reveal swaps on testnet, an MCP server and an SDK." The existing `favicon` path (`/favicon.svg`) can stay or point at `/brand/assets/skia-favicon.svg`.

Keeping internal files out of the site: a `.mintignore` file in the docs root uses `.gitignore` syntax. Matching files are removed from the published site entirely: not listed, not searchable and not reachable by address. Files that are in the folder but not in `docs.json` navigation are not in the menu, but may still open by direct address, so list them. Mintlify already ignores `README.md`, `LICENSE.md`, `CHANGELOG.md`, `.git` and `node_modules`. Note that the repository is public, so this file only controls the docs site; GitHub still shows every file. Suggested first version, chosen by file name (review the unlisted files before you publish them):

```
# Working papers and internal records
ops/
phase2/
workstreams/
economics-audit.md
onboarding-spec.md
release-notes-*.md
# Superseded API specs and schemas (the reference uses v0.4.7)
mvp-spec-v0.1.0.yaml
mvp-spec-v0.3.*.yaml
mvp-spec-v0.4.[0-6].yaml
mcp-schema-v0.1.*.json
# This guide (keep brand/assets/ public)
brand/*.md
*.draft.md
```

Files not ignored and not in the navigation, left for a decision: `auth-posture-testnet.md`, `deterministic-deployment.md`, `divergences-from-airswap-v4.md`, `session-key-architecture.md`, `settlement-interface-reference.md`, `smart-wallet.md`, `testnet-deployment.md`, `abi/` and `extensions/`. Some read well as public pages (for example a "Known limits" page built from the auth posture file); others are working notes. The Testnet Guide is not in the repository and stays internal.

The rule `brand/*.md` hides this guide but keeps `brand/assets/`, which `docs.json` needs for the logo and favicon. Do not ignore the whole `brand/` folder. Remove the `brand/*.md` line if you decide to publish this guide as a public brand and press page. Check the file for anything you would not want public first: the claims table names the things Skia does not claim, which is honest but is also a map of its current limits.

Connecting the repository: Mintlify's GitHub connection reads a docs directory in the repository. Because the code and docs share one repository here, confirm in the Mintlify dashboard that the docs path is set to `docs`, the folder that contains `docs.json`.

Before the docs go public, check the published pages against the claims table and the style rules. A scan on 2026-12-03 found: many em and en dashes in every page; "sovereign" used as the name of the commit and reveal rail (allowed only as that proper name); "non-custodial" inside an error code name; an `autoPayX402` option and an `X-Payment-Request` header described as x402 (the paid quote flow is custom and simulated, so describe it that way); and the invoice pages, which document a surface that is not served yet and need an "In progress" status banner or removal from the navigation until it ships.

## Change log

| Date | Change |
|---|---|
| 2026-12-03 | v1.2. Records the headline decision (Level 1 until after the hackathon), the wallet note, and the real docs folder. v1.1 was the first repository version. Adds claims table, status words, terminology, developer experience and documentation principles, AI assistant rules and the Mintlify mapping. Replaces the November brand spec v1.0 |
| 2026-11-12 | Route mark and Ice accent approved |
| 2026-11 | Brand spec v1.0 (directional) |

## Decisions still open

| Decision | Owner |
|---|---|
| Date and gate for the headline switch to "Sovereign settlement for the agentic economy" (after the hackathon and after bring your own keys passes end to end) | Founder |
| Which unlisted docs files become public pages, and the status banner or removal for the invoice pages | Founder |
| Version label on the site (v0.2.0) against SDK v0.4.0 and spec v0.4.7 | Founder |
| Social handle and whether the founder also posts | Founder |
| Licence for Neue Haas Grotesk; recut wordmark | Founder |
| Whether this guide is published or ignored by Mintlify | Founder |
