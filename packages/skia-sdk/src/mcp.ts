/**
 * mcp.ts — SkiaMcpClient: JSON-RPC 2.0 client for the Skia MCP server
 * (stateless Streamable HTTP, protocol revision 2025-06-18).
 *
 * The server lives at POST {baseUrl}/api/mcp. Responses are plain JSON; SSE
 * framing is parsed defensively in case a future deployment streams.
 *
 * External-review hardening applied:
 *   - `clientInfo` from the config is actually SENT in the handshake (the
 *     previous build accepted it and then always sent hard-coded values).
 *   - `notifications/initialized` is sent after initialize — our stateless
 *     server tolerates its absence, but a strict one requires it.
 *   - HTTP failures are TYPED, not relabelled as network errors: 429 →
 *     RateLimitError (Retry-After honored), 401/402/4xx/5xx → SkiaApiError via
 *     the same parseApiError taxonomy as the HTTP client.
 *   - JSON-RPC response ids are MATCHED to request ids; a mismatched or
 *     id-less response raises McpProtocolError instead of silently returning
 *     another request's result.
 */
import {
  assertAddress,
  InvalidParamError,
  McpProtocolError,
  parseApiError,
  RateLimitError,
  SkiaApiError,
  SkiaNetworkError,
} from "./errors";

export const MCP_PROTOCOL_VERSION = "2025-06-18";

export const DEFAULT_MCP_CLIENT_INFO = { name: "@skia-money/sdk", version: "0.2.0" } as const;

export interface SkiaMcpClientConfig {
  baseUrl: string;
  bearerToken?: string; // 0x address — tools that act on a wallet require the taker bearer
  timeoutMs?: number;
  protocolVersion?: string;
  /** Identifies this client in the initialize handshake. Default: package name/version. */
  clientInfo?: { name: string; version: string };
  fetchImpl?: typeof fetch;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface McpContentBlock {
  type: string;
  text?: string;
  [key: string]: unknown;
}

export interface McpToolCallResult {
  content: McpContentBlock[];
  isError?: boolean;
  [key: string]: unknown;
}

export interface McpInitializeResult {
  protocolVersion: string;
  capabilities: Record<string, unknown>;
  serverInfo: { name: string; version: string; [key: string]: unknown };
}

export class McpRpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: unknown
  ) {
    super(message);
    this.name = "McpRpcError";
  }
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class SkiaMcpClient {
  private readonly baseUrl: string;
  private readonly bearerToken?: string;
  private readonly timeoutMs: number;
  private readonly protocolVersion: string;
  private readonly clientInfo: { name: string; version: string };
  private readonly fetchImpl: typeof fetch;
  private nextId = 1;
  private initialized = false;
  private initResult: McpInitializeResult | null = null;

  constructor(config: SkiaMcpClientConfig) {
    if (!config.baseUrl) throw new InvalidParamError("baseUrl is required.");
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    if (config.bearerToken) assertAddress(config.bearerToken, "bearerToken");
    this.bearerToken = config.bearerToken;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.protocolVersion = config.protocolVersion ?? MCP_PROTOCOL_VERSION;
    // Review fix: the configured clientInfo was previously accepted and then
    // never used — the handshake always carried hard-coded values.
    this.clientInfo = config.clientInfo ?? { ...DEFAULT_MCP_CLIENT_INFO };
    this.fetchImpl = config.fetchImpl ?? fetch.bind(globalThis);
  }

  /**
   * MCP initialize handshake + `notifications/initialized` — called implicitly
   * by every other method. The notification is fire-and-forget (a notification
   * carries no id and expects no result); strict servers require it, our
   * stateless server simply ignores it.
   */
  async initialize(): Promise<McpInitializeResult> {
    if (this.initResult) return this.initResult;
    const result = await this.rpc<McpInitializeResult>("initialize", {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: { ...this.clientInfo },
    });
    this.initialized = true;
    this.initResult = result;
    await this.sendInitializedNotification();
    return result;
  }

  async listTools(): Promise<McpTool[]> {
    await this.initialize();
    const result = await this.rpc<{ tools: McpTool[] }>("tools/list", {});
    return result.tools ?? [];
  }

  /** Call a tool by name; returns the raw CallToolResult (inspect .content blocks). */
  async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolCallResult> {
    await this.initialize();
    return this.rpc<McpToolCallResult>("tools/call", { name, arguments: args });
  }

  async listResources(): Promise<{ resources: { uri: string; name: string; [key: string]: unknown }[] }> {
    await this.initialize();
    return this.rpc("resources/list", {});
  }

  async readResource(uri: string): Promise<{ contents: { uri: string; text?: string; [key: string]: unknown }[] }> {
    await this.initialize();
    return this.rpc("resources/read", { uri });
  }

  async listPrompts(): Promise<{ prompts: { name: string; [key: string]: unknown }[] }> {
    await this.initialize();
    return this.rpc("prompts/list", {});
  }

  async getPrompt(name: string, args?: Record<string, string>): Promise<{ messages: unknown[] }> {
    await this.initialize();
    return this.rpc("prompts/get", { name, arguments: args ?? {} });
  }

  get serverInfo(): McpInitializeResult | null {
    return this.initResult;
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  // --------------------------------------------------------------------------

  /** Best-effort `notifications/initialized` (no id, no result expected). */
  private async sendInitializedNotification(): Promise<void> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/api/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "mcp-protocol-version": this.protocolVersion,
          ...(this.bearerToken ? { authorization: `Bearer ${this.bearerToken}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      // Drain the body so the socket can be reused; content is not parsed.
      await res.arrayBuffer().catch(() => undefined);
    } catch {
      // A stateless server may close notification posts abruptly; initialization
      // still stands. Strict servers that REQUIRE the notification got it above.
    }
  }

  private async rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    const body = { jsonrpc: "2.0", id, method, params };

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/api/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": this.protocolVersion,
          ...(this.bearerToken ? { authorization: `Bearer ${this.bearerToken}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new SkiaNetworkError(`MCP ${method} failed: ${(err as Error).message}`, err);
    }

    // Review fix: HTTP failures used to become SkiaNetworkError regardless of
    // status — 401/402/429 lost their meaning. Use the shared taxonomy.
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let bodyJson: unknown = null;
      if (text.trim()) {
        try {
          bodyJson = JSON.parse(text);
        } catch {
          bodyJson = null;
        }
      }
      if (bodyJson !== null && typeof bodyJson === "object") {
        throw parseApiError(res.status, bodyJson, res.headers);
      }
      if (res.status === 429) {
        const retryAfter = parseInt(res.headers.get("Retry-After") ?? "60", 10);
        throw new RateLimitError(
          `MCP ${method} rate limited (HTTP 429).`,
          Number.isFinite(retryAfter) ? retryAfter : 60
        );
      }
      throw new SkiaApiError(
        `MCP ${method} → HTTP ${res.status}: ${text.slice(0, 300)}`,
        res.status,
        `HTTP_${res.status}`,
        res.status >= 500
      );
    }

    const payload = await parseMcpBody(res);
    if (
      typeof payload !== "object" ||
      payload === null ||
      ((payload as JsonRpcResponse).jsonrpc !== undefined && (payload as JsonRpcResponse).jsonrpc !== "2.0")
    ) {
      throw new McpProtocolError(`MCP ${method} returned a non-JSON-RPC payload.`);
    }
    const parsed = payload as JsonRpcResponse;
    // Review fix: match the response id to the request id — a stateful or
    // multiplexing server must never hand us another request's answer.
    if (parsed.id !== id) {
      throw new McpProtocolError(
        `MCP ${method} response id mismatch (expected ${id}, got ${String(parsed.id)}).`
      );
    }
    if (parsed.error) {
      throw new McpRpcError(parsed.error.message, parsed.error.code, parsed.error.data);
    }
    return parsed.result as T;
  }
}

/** Plain JSON, or the last SSE `data:` frame when the server streams. */
async function parseMcpBody(res: Response): Promise<unknown> {
  const contentType = res.headers.get("content-type") ?? "";
  const text = await res.text();
  if (contentType.includes("text/event-stream")) {
    const frames = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    const last = frames[frames.length - 1];
    if (!last) throw new SkiaNetworkError("MCP SSE stream carried no data frame.");
    try {
      return JSON.parse(last);
    } catch {
      throw new McpProtocolError("MCP SSE data frame was not valid JSON.");
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new SkiaNetworkError(`MCP response was not JSON: ${text.slice(0, 200)}`);
  }
}
