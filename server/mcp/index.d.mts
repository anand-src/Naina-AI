export interface McpStatusSnapshot {
  ok: boolean;
  serverName: string;
  transport: 'stdio';
  status: 'disconnected' | 'connecting' | 'connected' | 'disabled' | 'error';
  enabled: boolean;
  lastError: string | null;
  lastSuccessAt: number | null;
  toolCount: number;
  tools: Array<{ name: string; description: string }>;
  externalServers: Array<{ id: string; name: string; command: string; enabled: boolean }>;
  auditEvents: Array<{ at: number; event: string; tool?: string; ok: boolean; detail?: string }>;
}

export class McpClientManager {
  constructor(opts: { memoryService: unknown; conversationService?: unknown; serverScriptPath?: string; nowFn?: () => number; requestTimeoutMs?: number });
  getStatusSnapshot(): McpStatusSnapshot;
  connect(): Promise<Record<string, unknown>>;
  reconnect(): Promise<Record<string, unknown>>;
  disconnect(): Promise<McpStatusSnapshot>;
  callTool(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
  dispose(): Promise<void>;
}
