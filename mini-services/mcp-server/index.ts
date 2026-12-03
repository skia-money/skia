/**
 * index.ts — skia-mcp hosted server transport (port 3020).
 *
 * MCP Streamable HTTP (protocol revision 2025-06-18), STATELESS mode:
 *   POST /mcp   — JSON-RPC 2.0 single-request; responses are application/json
 *                 (a stateless server MAY answer JSON instead of SSE).
 *   GET /mcp    — 405 (no server-initiated SSE stream in stateless mode).
 *   DELETE /mcp — 405 (no sessions to terminate).
 * Batching was removed in 2025-06-18 → an array body is rejected -32600.
 *
 * Also served:
 *   GET /        — human/server info JSON
 *   GET /schema  — the full machine-readable tools schema (v0.3.0) — the
 *                  document mirrored by docs/mcp-schema-v0.1.3.json
 *   GET /health  — liveness + upstream reachability snapshot
 *
 * Gateway binding: Caddy routes Host mcp.skia.money -> localhost:3020 (see
 * Caddyfile). In the sandbox the same service is reachable via the standard
 * gateway path with ?XTransformPort=3020.
 *
 * Security posture (testnet, honest):
 *   - No keys live here. Custodial testnet wallets are provisioned and held by
 *     the Skia API, and bearer auth is address-as-identity (SIWE lands v1.7.0).
 *   - Optional shared-token gate: set MCP_BEARER_TOKEN to require
 *     `Authorization: Bearer <token>` on /mcp (recommended for production).
 *   - Per-IP token bucket: 120 requests/min.
 */

import http from "node:http";
import { TOOLS, RESOURCES, PROMPTS, SERVER_INFO, SERVER_DESCRIPTION, SERVER_INSTRUCTIONS } from "./schema.ts";
import { TOOL_HANDLERS, readResource, SkiaToolError } from "./api.ts";

const PORT = 3020;
const MAX_BODY_BYTES = 1_000_000;
const RATE_LIMIT = 120; // requests per window per IP
const RATE_WINDOW_MS = 60_000;

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const LATEST_PROTOCOL_VERSION = "2025-06-18";

// ---------------------------------------------------------------------------
// Rate limiting (per-IP token bucket)
// ---------------------------------------------------------------------------

const buckets = new Map<string, { tokens: number; last: number }>();

function rateLimited(ip: string): number | null {
  const now = Date.now();
  const bucket = buckets.get(ip) ?? { tokens: RATE_LIMIT, last: now };
  const refill = ((now - bucket.last) / RATE_WINDOW_MS) * RATE_LIMIT;
  bucket.tokens = Math.min(RATE_LIMIT, bucket.tokens + refill);
  bucket.last = now;
  if (bucket.tokens < 1) {
    buckets.set(ip, bucket);
    return Math.ceil(((1 - bucket.tokens) / RATE_LIMIT) * RATE_WINDOW_MS / 1000);
  }
  bucket.tokens -= 1;
  buckets.set(ip, bucket);
  if (buckets.size > 10_000) buckets.clear(); // crude memory bound
  return null;
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function rpcResult(id: JsonRpcRequest["id"], result: unknown, protocolVersion: string) {
  return { jsonrpc: "2.0", id, result, meta: { "mcp.protocolVersion": protocolVersion } };
}

function rpcError(id: JsonRpcRequest["id"], code: number, message: string, data?: unknown, protocolVersion?: string) {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
    ...(protocolVersion ? { meta: { "mcp.protocolVersion": protocolVersion } } : {}),
  };
}

const ERR = { PARSE: -32700, INVALID_REQUEST: -32600, METHOD_NOT_FOUND: -32601, INVALID_PARAMS: -32602, INTERNAL: -32603 };

async function dispatch(request: JsonRpcRequest, negotiatedVersion: string): Promise<{ status: number; body: unknown; empty?: boolean }> {
  const { id, method, params } = request;

  // Notifications (no id): accept and acknowledge with 202.
  if (id === undefined || id === null) {
    if (method === "notifications/initialized" || method?.startsWith("notifications/")) {
      return { status: 202, body: null, empty: true };
    }
    return { status: 400, body: rpcError(null, ERR.INVALID_REQUEST, "Request carries no id and is not a recognized notification.", undefined, negotiatedVersion) };
  }

  switch (method) {
    case "initialize": {
      const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : LATEST_PROTOCOL_VERSION;
      const version = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
      return {
        status: 200,
        body: rpcResult(
          id,
          {
            protocolVersion: version,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: { name: SERVER_INFO.name, title: SERVER_INFO.title, version: SERVER_INFO.version },
            description: SERVER_DESCRIPTION,
            instructions: SERVER_INSTRUCTIONS,
          },
          version
        ),
      };
    }

    case "ping":
      return { status: 200, body: rpcResult(id, {}, negotiatedVersion) };

    case "tools/list":
      return { status: 200, body: rpcResult(id, { tools: TOOLS }, negotiatedVersion) };

    case "tools/call": {
      const name = typeof params?.name === "string" ? params.name : "";
      const handler = TOOL_HANDLERS[name];
      if (!handler) {
        return {
          status: 200,
          body: rpcResult(id, {
            content: [{ type: "text", text: JSON.stringify({ code: "UNKNOWN_TOOL", message: `Tool "${name}" does not exist on this server.`, tools: TOOLS.map((t) => t.name) }, null, 2) }],
            isError: true,
          }, negotiatedVersion),
        };
      }
      const args = (params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const result = await handler(args);
        return {
          status: 200,
          body: rpcResult(
            id,
            {
              content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
              isError: false,
            },
            negotiatedVersion
          ),
        };
      } catch (err) {
        // Tool EXECUTION failure -> in-band isError (MCP contract), not a
        // protocol error. Structured, agent-readable, honest.
        const payload =
          err instanceof SkiaToolError
            ? {
                code: err.code,
                message: err.message,
                retryable: err.retryable,
                guidance: err.guidance,
                httpStatus: err.httpStatus,
                ...(err.details ? { details: err.details } : {}),
              }
            : {
                code: "INTERNAL_ERROR",
                message: err instanceof Error ? err.message : String(err),
                retryable: true,
                guidance: "Unexpected server error. Retry after a short backoff; if persistent, report it.",
                httpStatus: 0,
              };
        if (!(err instanceof SkiaToolError)) console.error(`[skia-mcp] tool ${name} crashed:`, err);
        return {
          status: 200,
          body: rpcResult(id, {
            content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
            structuredContent: payload,
            isError: true,
          }, negotiatedVersion),
        };
      }
    }

    case "resources/list":
      return { status: 200, body: rpcResult(id, { resources: RESOURCES }, negotiatedVersion) };

    case "resources/read": {
      const uri = typeof params?.uri === "string" ? params.uri : "";
      try {
        const contents = await readResource(uri);
        if (!contents) {
          return { status: 200, body: rpcResult(id, { content: [{ type: "text", text: `Unknown resource: ${uri}` }], isError: true }, negotiatedVersion) };
        }
        return { status: 200, body: rpcResult(id, { contents: [contents] }, negotiatedVersion) };
      } catch (err) {
        const payload = { code: "RESOURCE_READ_FAILED", message: err instanceof Error ? err.message : String(err), retryable: true, guidance: "The upstream layer-info fetch failed; retry shortly." };
        return { status: 200, body: rpcResult(id, { content: [{ type: "text", text: JSON.stringify(payload) }], isError: true }, negotiatedVersion) };
      }
    }

    case "prompts/list":
      return { status: 200, body: rpcResult(id, { prompts: PROMPTS }, negotiatedVersion) };

    case "prompts/get": {
      const name = typeof params?.name === "string" ? params.name : "";
      const prompt = PROMPTS.find((p) => p.name === name);
      if (!prompt) {
        return { status: 200, body: rpcResult(id, { content: [{ type: "text", text: `Unknown prompt: ${name}` }], isError: true }, negotiatedVersion) };
      }
      const args = (params?.arguments ?? {}) as Record<string, string>;
      const text = prompt.template.replace(/\{(\w+)\}/g, (match, key: string) => (typeof args[key] === "string" ? args[key] : match));
      return {
        status: 200,
        body: rpcResult(id, { description: prompt.description, messages: [{ role: "user", content: { type: "text", text } }] }, negotiatedVersion),
      };
    }

    default:
      return { status: 200, body: rpcError(id, ERR.METHOD_NOT_FOUND, `Method "${method}" is not supported.`, { supported: ["initialize", "ping", "tools/list", "tools/call", "resources/list", "resources/read", "prompts/list", "prompts/get"] }, negotiatedVersion) };
  }
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

function applyCors(res: http.ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id, X-Integrator-Id, X-Integrator-Signature");
  res.setHeader("Access-Control-Max-Age", "86400");
}

function negotiateVersion(headerValue: string | undefined): string {
  return (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(headerValue ?? "") ? (headerValue as string) : LATEST_PROTOCOL_VERSION;
}

const server = http.createServer(async (req, res) => {
  applyCors(res);
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const ip = (req.headers["x-forwarded-for"]?.split(",")[0] ?? req.socket.remoteAddress ?? "local").trim();

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // ---- health / info / schema (no auth, no rate limit beyond bucket) ----
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, server: SERVER_INFO, upstream: process.env.SKIA_API_BASE ?? "http://127.0.0.1:3000/api", uptimeSec: Math.round(process.uptime()) }));
    return;
  }
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(
        {
          server: SERVER_INFO,
          description: SERVER_DESCRIPTION,
          transport: { endpoint: "/mcp", mode: "streamable-http (stateless, JSON responses)", protocolVersions: SUPPORTED_PROTOCOL_VERSIONS },
          tools: TOOLS.map((t) => t.name),
          resources: RESOURCES.map((r) => r.uri),
          prompts: PROMPTS.map((p) => p.name),
          schema: "/schema",
          host: "mcp.skia.money",
          upstream: process.env.SKIA_API_BASE ?? "http://127.0.0.1:3000/api",
          posture: "TESTNET — mock tokens, zero real value, custodial wallets, bearer = address-as-identity.",
        },
        null,
        2
      )
    );
    return;
  }
  if (req.method === "GET" && url.pathname === "/schema") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(
        {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          name: SERVER_INFO.name,
          title: SERVER_INFO.title,
          version: SERVER_INFO.version,
          description: SERVER_DESCRIPTION,
          protocolVersion: LATEST_PROTOCOL_VERSION,
          transport: "streamable-http",
          endpoint: "/mcp",
          instructions: SERVER_INSTRUCTIONS,
          tools: TOOLS,
          resources: RESOURCES,
          prompts: PROMPTS,
        },
        null,
        2
      )
    );
    return;
  }

  // ---- MCP endpoint ----
  if (url.pathname === "/mcp") {
    if (req.method === "GET" || req.method === "DELETE") {
      res.writeHead(405, { "Content-Type": "application/json", Allow: "POST, OPTIONS" });
      res.end(JSON.stringify(rpcError(null, ERR.INVALID_REQUEST, `${req.method} /mcp is not supported by this stateless server; POST JSON-RPC here.`)));
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { "Content-Type": "application/json", Allow: "POST, OPTIONS" });
      res.end(JSON.stringify(rpcError(null, ERR.INVALID_REQUEST, "Method not allowed.")));
      return;
    }

    const wait = rateLimited(ip);
    if (wait !== null) {
      res.writeHead(429, { "Content-Type": "application/json", "Retry-After": String(wait) });
      res.end(JSON.stringify(rpcError(null, ERR.INVALID_REQUEST, `Rate limit exceeded (120/min). Retry in ~${wait}s.`)));
      return;
    }

    // Optional shared-token gate.
    const requiredToken = process.env.MCP_BEARER_TOKEN;
    if (requiredToken && req.headers.authorization !== `Bearer ${requiredToken}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify(rpcError(null, ERR.INVALID_REQUEST, "Missing or invalid Authorization header.")));
      return;
    }

    const protocolVersion = negotiateVersion(req.headers["mcp-protocol-version"] as string | undefined);

    // Read + parse the body.
    const chunks: Buffer[] = [];
    let size = 0;
    let aborted = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        res.writeHead(413, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rpcError(null, ERR.INVALID_REQUEST, "Body too large.")));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", async () => {
      if (aborted) return;
      let request: JsonRpcRequest;
      try {
        request = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as JsonRpcRequest;
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rpcError(null, ERR.PARSE, "Invalid JSON body.")));
        return;
      }
      if (Array.isArray(request)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rpcError(null, ERR.INVALID_REQUEST, "JSON-RPC batching was removed in protocol revision 2025-06-18; send one request per POST.")));
        return;
      }
      try {
        const { status, body, empty } = await dispatch(request as JsonRpcRequest, protocolVersion);
        if (empty) {
          res.writeHead(status);
          res.end();
          return;
        }
        res.writeHead(status, { "Content-Type": "application/json", "MCP-Protocol-Version": protocolVersion });
        res.end(JSON.stringify(body));
      } catch (err) {
        console.error("[skia-mcp] dispatch crash:", err);
        res.writeHead(200, { "Content-Type": "application/json", "MCP-Protocol-Version": protocolVersion });
        res.end(JSON.stringify(rpcError((request as JsonRpcRequest).id ?? null, ERR.INTERNAL, "Internal server error.")));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found.", hint: "POST JSON-RPC to /mcp; GET / and /schema for discovery; GET /health." }));
});

server.listen(PORT, () => {
  console.log(`[skia-mcp] v${SERVER_INFO.version} listening on :${PORT} (upstream ${process.env.SKIA_API_BASE ?? "http://127.0.0.1:3000/api"})`);
  console.log(`[skia-mcp] tools: ${TOOLS.map((t) => t.name).join(", ")}`);
});
