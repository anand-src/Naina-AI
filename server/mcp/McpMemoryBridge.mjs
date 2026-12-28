import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { isDiagnosticOrTestMemory } from '../memory/MemoryPolicy.mjs';
import { MANAGED_ROOT_NAME } from '../memory/ObsidianVaultAdapter.mjs';
import { validateCategory } from '../memory/MemorySafety.mjs';

const APPROVED_TOOLS = new Set([
  'memory_search',
  'memory_get',
  'memory_list',
  'memory_remember',
  'memory_update',
  'memory_forget',
  'memory_get_user_profile',
  'memory_get_preferences',
  'memory_get_project_context',
  'memory_get_recent_activity',
  'memory_get_conversation_summary',
  'memory_search_conversations',
  'memory_get_related_notes',
  'memory_get_sync_status',
  'obsidian_search_notes',
  'obsidian_read_note',
  'obsidian_create_managed_note',
  'obsidian_update_managed_note',
  'obsidian_sync_status',
]);

const WRITE_TOOLS = new Set([
  'memory_remember',
  'memory_update',
  'memory_forget',
  'obsidian_create_managed_note',
  'obsidian_update_managed_note',
]);

/**
 * Authenticated loopback bridge executing MCP memory/Obsidian operations through the
 * single authoritative MemoryService + ConversationService writer (zero duplicate DB handles).
 */
export class McpMemoryBridge {
  constructor({ memoryService, conversationService = null, nowFn = () => Date.now() }) {
    this.memoryService = memoryService;
    this.conversationService = conversationService;
    this.nowFn = nowFn;
    this.token = crypto.randomBytes(32).toString('hex');
    this.server = null;
    this.port = 0;
  }

  getBridgeUrl() {
    return this.port > 0 ? `http://127.0.0.1:${this.port}/mcp-bridge` : null;
  }

  getAuthToken() {
    return this.token;
  }

  async executeTool(toolName, args = {}) {
    if (!APPROVED_TOOLS.has(toolName)) {
      return { ok: false, code: 'unknown_tool', error: `Unsupported MCP tool: ${toolName}` };
    }
    const ms = this.memoryService;
    const cs = this.conversationService;
    if (!ms) {
      return { ok: false, code: 'memory_unavailable', error: 'Authoritative memory service unavailable.' };
    }
    const pub = ms.getPublicState();

    // Privacy gate: block writes during Private session, avoid leaking private state
    if (pub.privateSession && WRITE_TOOLS.has(toolName)) {
      return { ok: false, code: 'private_session', error: 'Write blocked while Private session is active.' };
    }
    if (pub.privateSession) {
      return { ok: false, code: 'private_session', error: 'Memory access paused during Private session.' };
    }

    switch (toolName) {
      case 'memory_search': {
        const query = String(args.query || '').trim();
        const limit = Math.max(1, Math.min(20, Number(args.limit) || 5));
        const res = ms.retrieveRelevant(query);
        const filtered = (res.items || []).filter((i) => !isDiagnosticOrTestMemory(i)).slice(0, limit);
        return {
          ok: true,
          count: filtered.length,
          retrievalMode: res.retrievalMode,
          items: filtered.map((i) => ({
            id: i.id,
            category: i.category,
            normalizedKey: i.normalizedKey,
            displayValue: i.displayValue,
            relPath: i.relPath || null,
            revision: i.revision,
            updatedAt: i.updatedAt,
          })),
        };
      }

      case 'memory_get': {
        const id = String(args.memoryId || '').trim();
        if (!id) return { ok: false, code: 'invalid_args', error: 'memoryId required.' };
        const found = ms.store?.findById?.(id);
        if (!found || found.decryptError || isDiagnosticOrTestMemory(found)) {
          return { ok: false, code: 'not_found', error: 'Memory record not found.' };
        }
        return { ok: true, item: found };
      }

      case 'memory_list': {
        const cat = args.category ? String(args.category).trim().toLowerCase() : null;
        const limit = Math.max(1, Math.min(100, Number(args.limit) || 25));
        const all = ms.listMemoriesForUi()?.items || [];
        const items = all
          .filter((i) => !i.decryptError && !i.archived && !isDiagnosticOrTestMemory(i))
          .filter((i) => !cat || i.category === cat)
          .slice(0, limit);
        return { ok: true, count: items.length, items };
      }

      case 'memory_remember': {
        if (!pub.rememberEnabled) {
          return { ok: false, code: 'memory_disabled', error: 'Memory saving is currently disabled in Settings.' };
        }
        const category = validateCategory(args.category || 'preferences');
        const normalizedKey = String(args.normalizedKey || '').trim();
        const displayValue = String(args.displayValue || '').trim();
        const res = await ms.addOrUpdateFromUi({
          category,
          normalizedKey: normalizedKey || displayValue,
          displayValue,
        });
        if (res.ok) ms.vaultAdapter && ms.onVaultChanged?.('mcp_memory_remember');
        return {
          ok: Boolean(res.ok),
          action: res.action,
          item: res.item || null,
          diskConfirmed: Boolean(res.diskConfirmed),
          cloudSyncStatus: res.cloudSyncStatus || 'local_only',
          error: res.error || null,
        };
      }

      case 'memory_update': {
        if (!pub.rememberEnabled) {
          return { ok: false, code: 'memory_disabled', error: 'Memory saving is disabled.' };
        }
        const id = String(args.memoryId || '').trim();
        let existing = id ? ms.store?.findById?.(id) : null;
        if (!existing && args.normalizedKey) {
          const wantCat = args.category ? validateCategory(args.category) : null;
          const wantKey = String(args.normalizedKey).trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
          const candidates = ms.listMemoriesForUi()?.items || [];
          existing =
            candidates.find(
              (c) => (!wantCat || c.category === wantCat) && String(c.normalizedKey || '').toLowerCase() === wantKey
            ) || null;
        }
        if (!existing || existing.decryptError) {
          return { ok: false, code: 'not_found', error: 'Existing memory not found for update.' };
        }
        const res = await ms.addOrUpdateFromUi({
          id: existing.id,
          category: args.category ? validateCategory(args.category) : existing.category,
          normalizedKey: args.normalizedKey ? String(args.normalizedKey) : existing.normalizedKey,
          displayValue: String(args.displayValue || ''),
          expectedRevision: existing.revision,
        });
        if (res.ok) ms.onVaultChanged?.('mcp_memory_update');
        return {
          ok: Boolean(res.ok),
          item: res.item || null,
          diskConfirmed: Boolean(res.diskConfirmed),
          error: res.error || null,
        };
      }

      case 'memory_forget': {
        const id = String(args.memoryId || '').trim();
        if (!id) return { ok: false, code: 'invalid_args', error: 'memoryId required.' };
        if (args.confirmed !== true) {
          return {
            ok: false,
            code: 'confirmation_required',
            error: 'Deleting a memory via MCP requires confirmed=true.',
          };
        }
        const res = await ms.deleteFromUi(id);
        if (res.ok) ms.onVaultChanged?.('mcp_memory_forget');
        return res;
      }

      case 'memory_get_user_profile': {
        const all = ms.listMemoriesForUi()?.items || [];
        const profile = all.filter(
          (i) => !i.decryptError && !i.archived && (i.category === 'profile' || i.category === 'study') && !isDiagnosticOrTestMemory(i)
        );
        return { ok: true, items: profile };
      }

      case 'memory_get_preferences': {
        const all = ms.listMemoriesForUi()?.items || [];
        const prefs = all.filter(
          (i) => !i.decryptError && !i.archived && (i.category === 'preferences' || i.category === 'routines' || i.layer === 'procedural')
        );
        return { ok: true, items: prefs };
      }

      case 'memory_get_project_context': {
        const slug = args.projectSlug ? String(args.projectSlug).trim().toLowerCase() : null;
        const records = ms.store?.listProjectRecords?.() || [];
        const memProjects = (ms.listMemoriesForUi()?.items || []).filter(
          (i) => i.category === 'projects' && !i.archived && !i.decryptError && (!slug || i.normalizedKey.includes(slug))
        );
        return {
          ok: true,
          records: slug ? records.filter((r) => r.projectSlug.includes(slug)) : records,
          items: memProjects,
        };
      }

      case 'memory_get_recent_activity': {
        const limit = Math.max(1, Math.min(20, Number(args.limit) || 10));
        const all = (ms.listMemoriesForUi()?.items || [])
          .filter((i) => !i.decryptError && !i.archived && !isDiagnosticOrTestMemory(i))
          .slice(0, limit);
        return { ok: true, items: all };
      }

      case 'memory_get_conversation_summary': {
        if (!cs?.store?.available) {
          return { ok: false, error: 'Conversation history service unavailable.' };
        }
        const cid = args.conversationId ? String(args.conversationId) : cs.getActiveConversationId();
        if (!cid) {
          const last = cs.store.getLastActiveConversation();
          if (!last) return { ok: true, summary: null, conversation: null };
          return {
            ok: true,
            conversation: last,
            summary: cs.store.getConversationSummary(last.conversationId),
          };
        }
        return {
          ok: true,
          conversation: cs.store.getConversation(cid),
          summary: cs.store.getConversationSummary(cid),
        };
      }

      case 'memory_search_conversations': {
        if (!cs) return { ok: false, conversations: [], error: 'Conversation service unavailable.' };
        const res = cs.listGrouped({ query: String(args.query || ''), includeArchived: Boolean(args.includeArchived) });
        return { ok: true, count: res.conversations.length, conversations: res.conversations.slice(0, 20) };
      }

      case 'memory_get_related_notes': {
        const id = String(args.memoryId || '').trim();
        const item = id ? ms.store?.findById?.(id) : null;
        if (!item) return { ok: false, related: [], error: 'Memory not found.' };
        const all = ms.listMemoriesForUi()?.items || [];
        const links = ms._computeRelatedLinksForItem(item, all);
        return { ok: true, memoryId: id, related: links };
      }

      case 'memory_get_sync_status':
      case 'obsidian_sync_status': {
        const st = ms.getPublicState();
        return {
          ok: true,
          storageMode: st.storageMode,
          vaultConnected: st.vaultConnected,
          vaultLabel: st.vaultLabel,
          vaultStatus: st.vaultStatus,
          lastSyncAt: st.lastSyncAt,
          pendingSyncCount: st.pendingSyncCount,
          conflictCount: st.conflictCount,
          mirroredCount: st.mirroredCount,
        };
      }

      case 'obsidian_search_notes': {
        if (!pub.vaultConnected || pub.storageMode !== 'obsidian') {
          return { ok: false, code: 'vault_disconnected', notes: [], error: 'Obsidian vault not connected.' };
        }
        const scan = ms.vaultAdapter.scanManagedFolder(pub.vaultPathDisplay);
        if (!scan.ok) return { ok: false, notes: [], error: scan.error };
        const q = String(args.query || '').trim().toLowerCase();
        const matches = scan.notes.filter(
          (n) => !q || n.relPath.toLowerCase().includes(q) || n.managedText.toLowerCase().includes(q)
        );
        return {
          ok: true,
          count: matches.length,
          notes: matches.slice(0, 20).map((n) => ({
            nainaId: n.nainaId,
            relPath: n.relPath,
            folder: n.folder,
            managedText: n.managedText,
            revision: n.frontmatter?.revision ?? 1,
          })),
        };
      }

      case 'obsidian_read_note': {
        if (!pub.vaultConnected || pub.storageMode !== 'obsidian') {
          return { ok: false, code: 'vault_disconnected', error: 'Obsidian vault not connected.' };
        }
        const relPath = String(args.relPath || '').trim();
        if (!relPath || path.isAbsolute(relPath) || relPath.includes('..')) {
          return { ok: false, code: 'security_block', error: 'Managed relative path inside Naina Brain/ required.' };
        }
        const resolved = ms.vaultAdapter.resolveSafeManagedPath(pub.vaultPathDisplay, relPath);
        if (!fs.existsSync(resolved.fullPath)) {
          return { ok: false, code: 'not_found', error: 'Managed note not found on disk.' };
        }
        const content = fs.readFileSync(resolved.fullPath, 'utf8');
        return { ok: true, relPath: resolved.relPath, content };
      }

      case 'obsidian_create_managed_note': {
        if (!pub.rememberEnabled) {
          return { ok: false, code: 'memory_disabled', error: 'Memory saving is disabled.' };
        }
        if (!pub.vaultConnected || pub.storageMode !== 'obsidian') {
          return { ok: false, code: 'vault_disconnected', error: 'Obsidian vault not connected.' };
        }
        const category = validateCategory(args.category || 'knowledge');
        const normalizedKey = String(args.normalizedKey || '').trim();
        const displayValue = String(args.displayValue || '').trim();
        const saved = await ms.addOrUpdateFromUi({
          category,
          normalizedKey: normalizedKey || displayValue,
          displayValue,
        });
        if (saved.ok) ms.onVaultChanged?.('mcp_obsidian_create');
        return {
          ok: Boolean(saved.ok),
          item: saved.item || null,
          diskConfirmed: Boolean(saved.diskConfirmed),
          error: saved.error || null,
        };
      }

      case 'obsidian_update_managed_note': {
        if (!pub.rememberEnabled) {
          return { ok: false, code: 'memory_disabled', error: 'Memory saving is disabled.' };
        }
        const relPath = String(args.relPath || '').trim();
        if (relPath && (path.isAbsolute(relPath) || relPath.includes('..'))) {
          return { ok: false, code: 'security_block', error: 'Only relative managed paths allowed.' };
        }
        const links = ms.store?.listVaultLinks?.() || [];
        const matchedLink = links.find((l) => l.relPath === relPath || l.memoryId === args.memoryId);
        if (!matchedLink) {
          return { ok: false, code: 'not_found', error: 'Managed note link not found.' };
        }
        const existing = ms.store?.findById?.(matchedLink.memoryId);
        if (!existing) return { ok: false, code: 'not_found', error: 'Linked memory not found.' };
        const res = await ms.addOrUpdateFromUi({
          id: existing.id,
          category: existing.category,
          normalizedKey: existing.normalizedKey,
          displayValue: String(args.displayValue || ''),
          expectedRevision: existing.revision,
        });
        if (res.ok) ms.onVaultChanged?.('mcp_obsidian_update');
        return {
          ok: Boolean(res.ok),
          item: res.item || null,
          diskConfirmed: Boolean(res.diskConfirmed),
          error: res.error || null,
        };
      }

      default:
        return { ok: false, code: 'unknown_tool', error: `Tool ${toolName} not implemented.` };
    }
  }

  async start() {
    if (this.server) return this.port;
    this.server = http.createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== '/mcp-bridge') {
        res.writeHead(404).end();
        return;
      }
      const auth = String(req.headers.authorization || '');
      if (auth !== `Bearer ${this.token}`) {
        res.writeHead(403, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized MCP bridge token' }));
        return;
      }
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
        if (raw.length > 512 * 1024) req.destroy();
      });
      req.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(raw || '{}');
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }));
          return;
        }
        void this.executeTool(String(parsed?.tool || ''), parsed?.args || {})
          .then((out) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(out));
          })
          .catch((err) => {
            res.writeHead(500, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
          });
      });
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = typeof addr === 'object' && addr ? addr.port : 0;
        this.server.off('error', reject);
        resolve();
      });
    });
    return this.port;
  }

  async stop() {
    if (!this.server) return;
    await new Promise((resolve) => {
      this.server.closeAllConnections?.();
      this.server.close(() => resolve());
    });
    this.server = null;
    this.port = 0;
  }
}
