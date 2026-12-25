import type http from 'node:http';
import type { EventEmitter } from 'node:events';
import type { MemoryServiceLike } from './memory/index.mjs';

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
}

export interface RelayServerHandle {
  server: http.Server;
  wss: unknown;
  agentBridge: AgentBridgeLike;
  triggerEmergencyStop(): string[];
  notifyMemoryChanged(reason?: string): void;
  getActiveSessionCount(): number;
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
}): RelayServerHandle;
