import type http from 'node:http';
import type { EventEmitter } from 'node:events';
import type { MemoryServiceLike } from './memory/index.mjs';
import type { SkillDispatcherLike } from './skills/index.mjs';

export interface AgentBridgeLike extends EventEmitter {
  getInfo(): {
    status: 'offline' | 'starting' | 'online' | 'error';
    message: string;
    approvedLocations?: Record<string, string>;
    hotkey?: {
      registered: boolean;
      combo?: string;
      reason?: string;
    };
  };
  start(): Promise<void>;
  stop(): Promise<void>;
  getWakeStatus?(): Promise<Record<string, unknown>>;
  configureWake?(options: Record<string, unknown>): Promise<Record<string, unknown>>;
  feedWakePcm?(pcmBase64: string, generation: number): boolean;
  resetWake?(generation?: number): Promise<Record<string, unknown>>;
  disableWake?(unload?: boolean): Promise<Record<string, unknown>>;
  getEmbeddingStatus?(): Promise<Record<string, unknown>>;
  downloadEmbeddingModel?(modelId: string, sync?: boolean): Promise<Record<string, unknown>>;
  cancelEmbeddingDownload?(): Promise<Record<string, unknown>>;
  loadEmbeddingModel?(modelId: string): Promise<Record<string, unknown>>;
  unloadEmbeddingModel?(): Promise<Record<string, unknown>>;
  removeEmbeddingModel?(modelId: string): Promise<Record<string, unknown>>;
  embedTexts?(texts: string[], kind?: string): Promise<Record<string, unknown>>;
  execute?(
    toolName: string,
    args?: Record<string, unknown>,
    timeoutMs?: number,
    execOptions?: { signal?: AbortSignal; canDispatch?: () => boolean }
  ): Promise<Record<string, unknown>>;
}

export interface RelayServerHandle {
  server: http.Server;
  wss: unknown;
  agentBridge: AgentBridgeLike;
  triggerEmergencyStop(): string[];
  getDesktopControlState?(): {
    ok: boolean;
    trustedDesktop: boolean;
    pcControlEnabled: boolean;
    persistentEnabled: boolean;
    emergencyStopLatched: boolean;
    agentOnline: boolean;
    agentStatus: string;
    statusLabel: string;
  };
  setDesktopControlState?(
    enabled: boolean,
    options?: { explicitResume?: boolean; persistPreference?: boolean }
  ): {
    ok: boolean;
    trustedDesktop: boolean;
    pcControlEnabled: boolean;
    persistentEnabled: boolean;
    emergencyStopLatched: boolean;
    agentOnline: boolean;
    agentStatus: string;
    statusLabel: string;
  };
  notifyMemoryChanged(reason?: string): void;
  getActiveSessionCount(): number;
  getPcControlState?(): { activeSessions: number; anyEnabled: boolean };
  start(): Promise<{ host: string; port: number }>;
  stop(): Promise<void>;
}

export function loadLocalEnv(rootDir?: string): void;
export function mapGeminiError(err: unknown): { code: string; message: string };
export function buildSystemInstruction(
  language?: string,
  capabilityState?: Record<string, unknown> | null,
  recentActionNote?: string | null
): string;
export function isAllowedHostHeader(hostHeader: string | undefined, port: number): boolean;
export function createAllowedOrigins(port: number, extraOrigins?: string[]): Set<string>;

export function createRelayServer(options?: {
  port?: number;
  model?: string;
  serveDist?: boolean;
  distDir?: string;
  desktopSessionToken?: string;
  onlineFirst?: boolean;
  allowLocalLlmFallback?: boolean;
  cloudGatewayProvider?: any;
  localAiDir?: string;
  localModelOptions?: Record<string, any>;
  localModelManager?: any;
  localModelManagerOptions?: Record<string, any>;
  openRouterProvider?: any;
  metaMuseProvider?: any;
  museCreativeProvider?: any;
  configuredChat?: any;
  providerRouter?: any;
  openRouterKeyReader?: () => string;
  saveOpenRouterKey?: (apiKey: string) => { ok: boolean; error?: string; status?: unknown };
  removeOpenRouterKey?: () => { ok: boolean; status?: unknown };
  getOpenRouterSecretStatus?: () => unknown;
  openExternalUrl?: (url: string) => Promise<void> | void;
  allowDevelopmentProviders?: boolean;
  trustedDesktopPcControl?: boolean;
  enableAgent?: boolean;
  extraOrigins?: string[];
  agentOptions?: Record<string, unknown>;
  getEnvApiKey?: () => string;
  connectGemini?: (...args: any[]) => Promise<any>;
  agentBridge?: any;
  toolManager?: any;
  toolManagerFactory?: (ctx: { agentBridge: any }) => any;
  toolManagerOptions?: Record<string, unknown>;
  memoryService?: MemoryServiceLike | null;
  conversationService?: import('./conversations/index.mjs').ConversationServiceLike | null;
  nonBlockingAgentStart?: boolean;
  skillDispatcher?: SkillDispatcherLike | null;
  skillsFetchFn?: typeof fetch;
}): RelayServerHandle;
