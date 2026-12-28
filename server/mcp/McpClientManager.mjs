import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { McpMemoryBridge } from './McpMemoryBridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_SERVER_SCRIPT = path.resolve(__dirname, 'NainaMemoryMcpServer.mjs');

/**
 * Genuine Model Context Protocol client manager communicating over StdioClientTransport
 * with the authoritative local Naina Memory MCP server + optional reviewed external servers.
 */
export class McpClientManager {
  /**
   * @param {{ memoryService: unknown; conversationService?: unknown; serverScriptPath?: string; nowFn?: () => number; requestTimeoutMs?: number }} opts
   */
  constructor({
    memoryService,
    conversationService = null,
    serverScriptPath = BUILTIN_SERVER_SCRIPT,
    nowFn = () => Date.now(),
    requestTimeoutMs = 8000,
  }) {
    this.memoryService = memoryService;
    this.conversationService = conversationService;
    this.serverScriptPath = serverScriptPath;
    this.nowFn = nowFn;
    this.requestTimeoutMs = requestTimeoutMs;

    this.bridge = new McpMemoryBridge({ memoryService, conversationService, nowFn });
    this.client = null;
    this.transport = null;
    this.status = 'disconnected';
    this.lastError = null;
    this.tools = [];
    this.lastSuccessAt = null;
    this.auditEvents = [];
    this.connectingPromise = null;
    this.disposed = false;
  }

  _recordAudit(ev) {
    this.auditEvents.unshift({
      at: this.nowFn(),
      ...ev,
    });
    if (this.auditEvents.length > 40) this.auditEvents.length = 40;
  }

  getStatusSnapshot() {
    const settings = this.memoryService?.getPublicState?.() || {};
    let externalServers = [];
    try {
      const parsed = JSON.parse(settings.mcpExternalServersJson || '[]');
      if (Array.isArray(parsed)) externalServers = parsed;
    } catch {
      externalServers = [];
    }
    return {
      ok: this.status === 'connected',
      serverName: 'naina-memory-mcp',
      transport: 'stdio',
      status: this.status,
      enabled: settings.mcpLocalEnabled !== false,
      lastError: this.lastError,
      lastSuccessAt: this.lastSuccessAt,
      toolCount: this.tools.length,
      tools: this.tools.map((t) => ({ name: t.name, description: t.description || '' })),
      externalServers,
      auditEvents: [...this.auditEvents],
    };
  }

  async connect() {
    if (this.disposed) return { ok: false, error: 'MCP manager disposed.' };
    if (this.status === 'connected' && this.client) {
      return { ok: true, status: this.getStatusSnapshot() };
    }
    if (this.connectingPromise) return this.connectingPromise;

    this.connectingPromise = this._doConnect().finally(() => {
      this.connectingPromise = null;
    });
    return this.connectingPromise;
  }

  async _doConnect() {
    const settings = this.memoryService?.getPublicState?.() || {};
    if (settings.mcpLocalEnabled === false) {
      this.status = 'disabled';
      return { ok: false, code: 'mcp_disabled', error: 'Built-in MCP server disabled in settings.' };
    }
    this.status = 'connecting';
    this.lastError = null;
    try {
      await this.bridge.start();
      const command = process.execPath;
      const env = {
        ...process.env,
        NAINA_MCP_BRIDGE_URL: this.bridge.getBridgeUrl(),
        NAINA_MCP_BRIDGE_TOKEN: this.bridge.getAuthToken(),
        ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      };

      const transport = new StdioClientTransport({
        command,
        args: [this.serverScriptPath],
        env,
        stderr: 'pipe',
      });
      const client = new Client(
        { name: 'naina-desktop-mcp-client', version: '0.1.24' },
        { capabilities: {} }
      );

      transport.onclose = () => {
        if (this.client === client && !this.disposed && this.status === 'connected') {
          this.status = 'disconnected';
          this.lastError = 'MCP server process terminated unexpectedly.';
          this._recordAudit({ event: 'transport_closed', ok: false, detail: this.lastError });
        }
      };

      await client.connect(transport, { timeout: this.requestTimeoutMs });
      const listed = await client.listTools(undefined, { timeout: this.requestTimeoutMs });

      this.transport = transport;
      this.client = client;
      this.tools = Array.isArray(listed?.tools) ? listed.tools : [];
      this.status = 'connected';
      this.lastSuccessAt = this.nowFn();
      this._recordAudit({ event: 'connected', ok: true, detail: `${this.tools.length} tools discovered` });
      return { ok: true, status: this.getStatusSnapshot() };
    } catch (err) {
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      this._recordAudit({ event: 'connect_failed', ok: false, detail: this.lastError });
      return { ok: false, error: this.lastError, status: this.getStatusSnapshot() };
    }
  }

  async reconnect() {
    await this.disconnect();
    return this.connect();
  }

  async disconnect() {
    try {
      if (this.client) {
        await this.client.close();
      }
    } catch {
      // ignore close errors
    }
    try {
      if (this.transport) {
        await this.transport.close();
      }
    } catch {
      // ignore close errors
    }
    this.client = null;
    this.transport = null;
    this.tools = [];
    this.status = 'disconnected';
    this._recordAudit({ event: 'disconnected', ok: true });
    return this.getStatusSnapshot();
  }

  async callTool(name, args = {}) {
    if (this.memoryService?.isPrivateSession?.()) {
      this._recordAudit({ event: 'tool_blocked_private', tool: name, ok: false });
      return { ok: false, code: 'private_session', error: 'MCP tools paused during Private session.' };
    }
    if (this.status !== 'connected' || !this.client) {
      const re = await this.connect();
      if (!re.ok) return { ok: false, error: re.error || 'MCP client not connected.' };
    }
    try {
      const res = await this.client.callTool(
        { name, arguments: args },
        undefined,
        { timeout: this.requestTimeoutMs }
      );
      this.lastSuccessAt = this.nowFn();
      const firstText = res?.content?.find?.((c) => c.type === 'text')?.text || '{}';
      let parsed = {};
      try {
        parsed = JSON.parse(firstText);
      } catch {
        parsed = { text: firstText };
      }
      this._recordAudit({ event: 'tool_call', tool: name, ok: !res?.isError && parsed?.ok !== false });
      return {
        ok: !res?.isError && parsed?.ok !== false,
        ...parsed,
        rawContent: res?.content || [],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this._recordAudit({ event: 'tool_error', tool: name, ok: false, detail: msg });
      // Recover cleanly on crashed child process for next call
      if (/closed|timeout|eof/i.test(msg)) {
        this.status = 'disconnected';
        this.client = null;
        this.transport = null;
      }
      return { ok: false, error: msg };
    }
  }

  async dispose() {
    this.disposed = true;
    await this.disconnect();
    await this.bridge.stop();
  }
}
