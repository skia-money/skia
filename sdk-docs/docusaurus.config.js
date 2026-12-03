// @ts-check
//
// Docusaurus config for the Skia TypeScript SDK documentation site.
// Plain scaffold: classic preset, docs at the site root, no blog, no custom
// CSS file yet — add src/css/custom.css when brand styling lands.

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: "Skia TypeScript SDK",
  tagline:
    "The hardened client for the Skia settlement API — commit/reveal swaps, edge payments, and the MCP client.",
  favicon: "/favicon.svg",

  // Placeholder semantics — adjust when the operator wires DNS:
  // - `url` assumes a Cloudflare Pages deployment served on the sdk.skia.money
  //   custom domain.
  // - `baseUrl` is "/" because a custom domain serves the site at the root.
  // - `organizationName` / `projectName` are the GitHub Pages PROJECT-site
  //   coordinates (github.com/skia-money/sdk-docs). If the site lands on
  //   GitHub Pages INSTEAD of Cloudflare Pages, `url` must become
  //   "https://skia-money.github.io" and `baseUrl` must become "/sdk-docs/".
  url: "https://sdk.skia.money",
  baseUrl: "/",
  organizationName: "skia-money",
  projectName: "sdk-docs",

  trailingSlash: false,
  onBrokenLinks: "warn",
  onDuplicateRoutes: "warn",

  presets: [
    [
      "classic",
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          // Docs are the whole site: /intro, /installation, /advanced-usage, ...
          routeBasePath: "/",
          sidebarPath: "./sidebars.js",
        },
        blog: false,
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      metadata: [
        {
          name: "description",
          content:
            "Documentation for @skia-money/sdk — the hardened TypeScript client for the Skia settlement API: commit/reveal swaps, edge payments, crash recovery, and the MCP client.",
        },
      ],
      // Light and dark both supported; light is the default.
      colorMode: {
        defaultMode: "light",
        respectColorScheme: true,
      },
      navbar: {
        title: "Skia SDK",
        items: [
          { to: "/intro", label: "Docs", position: "left" },
          { to: "/advanced-usage", label: "Advanced Usage", position: "left" },
          // External — the general docs + OpenAPI-generated API reference live
          // on the Mintlify site, not here.
          { href: "https://docs.skia.money", label: "API Reference", position: "left" },
          // Placeholder org — repoint to the real repo when it lands.
          { href: "https://github.com/skia-money", label: "GitHub", position: "right" },
        ],
      },
      footer: {
        copyright: `Copyright © ${new Date().getFullYear()} Skia Labs`,
        links: [
          {
            title: "Links",
            items: [
              { href: "https://docs.skia.money", label: "General Docs" },
              { href: "https://api.skia.money/api/layer-info", label: "Live API" },
            ],
          },
        ],
      },
    }),
};

export default config;
