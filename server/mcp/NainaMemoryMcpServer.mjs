import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ConversationService } from '../conversations/ConversationService.mjs';
import { MemoryService } from '../memory/MemoryService.mjs';
import { MemoryStore } from '../memory/MemoryStore.mjs';
import { McpMemoryBridge } from './McpMemoryBridge.mjs';

const bridgeUrl = (process.env.NAINA_MCP_BRIDGE_URL || '').trim();
const bridgeToken = (process.env.NAINA_MCP_BRIDGE_TOKEN || '').trim();
const standaloneDb = (process.env.NAINA_MCP_STANDALONE_DB || '').trim();

let directBridge = null;

function ensureDirectBridge() {
  if (directBridge) return directBridge;
  if (!standaloneDb) return null;
  const store = new MemoryStore({ dbPath: standaloneDb });
  const initRes = store.init();
  if (!initRes.ok) return null;
  const ms = new MemoryService({ store });
  const cs = new ConversationService({ memoryService: ms });
  directBridge = new McpMemoryBridge({ memoryService: ms, conversationService: cs });
  return directBridge;
}

async function invokeBackend(tool, args) {
  if (bridgeUrl && bridgeToken) {
    const u = new URL(bridgeUrl);
    return new Promise((resolve) => {
      const payload = JSON.stringify({ tool, args });
      const req = http.request(
        {
          hostname: u.hostname,
          port: Number(u.port),
          path: u.pathname,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(payload),
            authorization: `Bearer ${bridgeToken}`,
          },
          timeout: 8000,
        },
        (res) => {
          let body = '';
          res.on('data', (c) => {
            body += String(c);
          });
          res.on('end', () => {
            try {
              resolve(JSON.parse(body || '{}'));
            } catch {
              resolve({ ok: false, error: 'Malformed bridge response' });
            }
          });
        }
      );
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'MCP bridge timeout' });
      });
      req.on('error', (err) => {
        resolve({ ok: false, error: err.message });
      });
      req.write(payload);
      req.end();
    });
  }
  const direct = ensureDirectBridge();
  if (!direct) {
    return { ok: false, error: 'No MCP bridge URL or standalone DB configured.' };
  }
  return direct.executeTool(tool, args);
}

function asToolResponse(result) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(result, null, 2),
      },
    ],
    isError: result?.ok === false,
  };
}

export function createNainaMemoryMcpServer() {
  const server = new McpServer({
    name: 'naina-memory-mcp',
    version: '0.1.24',
  });

  const register = (name, description, inputSchema) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema,
      },
      async (args) => {
        const res = await invokeBackend(name, args || {});
        return asToolResponse(res);
      }
    );
  };

  register('memory_search', 'Search Naina personal memories via hybrid FTS5 + semantic retrieval.', {
    query: z.string().min(1).max(300),
    limit: z.number().int().min(1).max(20).optional(),
  });
  register('memory_get', 'Get one verified memory by scoped memoryId.', {
    memoryId: z.string().min(1).max(96),
  });
  register('memory_list', 'List non-diagnostic personal memories optionally filtered by category.', {
    category: z.string().min(1).max(32).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  });
  register('memory_remember', 'Save a durable memory through the single authoritative SQLite & Obsidian writer.', {
    category: z.string().min(1).max(32),
    normalizedKey: z.string().min(1).max(64).optional(),
    displayValue: z.string().min(1).max(240),
  });
  register('memory_update', 'Update an existing verified memory record with revision protection.', {
    memoryId: z.string().min(1).max(96).optional(),
    category: z.string().min(1).max(32).optional(),
    normalizedKey: z.string().min(1).max(64).optional(),
    displayValue: z.string().min(1).max(240),
  });
  register('memory_forget', 'Forget a memory cleanly across SQLite indexes and Naina Brain (requires confirmed=true).', {
    memoryId: z.string().min(1).max(96),
    confirmed: z.boolean(),
  });
  register('memory_get_user_profile', 'Get durable profile and study identity summary.', {});
  register('memory_get_preferences', 'Get user language, learning, coding, and workflow preferences.', {});
  register('memory_get_project_context', 'Get isolated per-project context records (e.g. naina_ai, paisaro).', {
    projectSlug: z.string().max(64).optional(),
  });
  register('memory_get_recent_activity', 'Get recent confirmed memory updates.', {
    limit: z.number().int().min(1).max(20).optional(),
  });
  register('memory_get_conversation_summary', 'Get encrypted summary of an existing non-private conversation.', {
    conversationId: z.string().max(96).optional(),
  });
  register('memory_search_conversations', 'Search persisted encrypted conversations by query.', {
    query: z.string().max(240),
    includeArchived: z.boolean().optional(),
  });
  register('memory_get_related_notes', 'List Obsidian wikilinks related to a given memoryId.', {
    memoryId: z.string().min(1).max(96),
  });
  register('memory_get_sync_status', 'Check local SQLite and Obsidian Naina Brain sync state.', {});
  register('obsidian_search_notes', 'Search Markdown notes inside managed Naina Brain/ folder.', {
    query: z.string().max(240).optional(),
  });
  register('obsidian_read_note', 'Read one managed note inside Naina Brain/ using a safe relative path.', {
    relPath: z.string().min(1).max(200),
  });
  register('obsidian_create_managed_note', 'Create a managed Markdown note inside Naina Brain/.', {
    category: z.string().min(1).max(32),
    normalizedKey: z.string().min(1).max(64).optional(),
    displayValue: z.string().min(1).max(240),
  });
  register('obsidian_update_managed_note', 'Update a managed Markdown note inside Naina Brain/.', {
    relPath: z.string().min(1).max(200).optional(),
    memoryId: z.string().min(1).max(96).optional(),
    displayValue: z.string().min(1).max(240),
  });
  register('obsidian_sync_status', 'Inspect Obsidian vault connection and sync queue health.', {});

  return server;
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const server = createNainaMemoryMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
