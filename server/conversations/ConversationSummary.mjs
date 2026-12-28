/**
 * Generates concise, meaningful local conversation titles and structured
 * conversation summaries referencing finalized message IDs.
 */

export function generateConversationTitle(messages = [], projectSlug = null) {
  const texts = (messages || [])
    .filter((m) => m && m.role === 'user' && m.content)
    .map((m) => String(m.content).trim());
  const combined = texts.join(' ').toLowerCase();

  if (/\bpaisaro\b/i.test(combined)) return 'Paisaro Finance App';
  if (/\bnaina\b.*\b(character|avatar|companion|floating|blink|lip\s*sync)\b/i.test(combined)) {
    return 'Naina AI Character Integration';
  }
  if (/\b(bca|mca|btech|probability|math|mathematics|calculus|algebra|matrix|statistics)\b/i.test(combined)) {
    return /\b(probability|math|mathematics|calculus|algebra|matrix|statistics)\b/i.test(combined)
      ? 'BCA Mathematics Practice'
      : 'BCA Studies & Planning';
  }
  if (/\b(python|javascript|typescript|coding|programming|algorithm|function)\b/i.test(combined)) {
    return /\bpython\b/i.test(combined) ? 'Python Programming Basics' : 'Coding & Development';
  }
  if (/\b(chrome|brave|edge|whatsapp|notepad|calculator|explorer|volume|brightness|windows|battery)\b/i.test(combined)) {
    return 'Windows Automation';
  }
  if (/\b(obsidian|memory|vault|naina\s*brain|mcp|onnx|embeddings?|research)\b/i.test(combined)) {
    return /\bresearch|model|onnx|mcp\b/i.test(combined) ? 'AI Model & Memory Research' : 'Personal Memory & Obsidian';
  }
  if (projectSlug) {
    const clean = String(projectSlug).replace(/_project$/, '').replace(/[_-]+/g, ' ');
    return clean.replace(/\b\w/g, (c) => c.toUpperCase()) + ' Discussion';
  }
  const firstMeaningful = texts.find((t) => t.length >= 6) || texts[0] || '';
  if (!firstMeaningful) return 'New Conversation';
  const stripped = firstMeaningful
    .replace(/^(?:hey|hi|hello|naina|नैना)[,\s]+/iu, '')
    .replace(/[?!।.]+$/u, '')
    .trim();
  const words = stripped.split(/\s+/).filter(Boolean).slice(0, 5);
  const title = words.join(' ');
  return title.length > 42 ? `${title.slice(0, 39)}...` : title || 'New Conversation';
}

export function buildConversationSummaryText(messages = []) {
  const userMsgs = (messages || []).filter((m) => m && m.role === 'user' && m.content);
  const assistantMsgs = (messages || []).filter((m) => m && m.role === 'assistant' && m.content);
  if (userMsgs.length === 0 && assistantMsgs.length === 0) {
    return { summaryText: '', sourceMessageIds: [] };
  }

  const topics = [];
  const outcomes = [];
  const sourceMessageIds = [];

  for (const m of userMsgs.slice(-6)) {
    const t = String(m.content).trim().replace(/\s+/g, ' ').slice(0, 120);
    if (t && !/^(?:hi+|hello+|hey+|ok(?:ay)?|thanks?)[.!?।]*$/i.test(t)) {
      topics.push(t);
      if (m.messageId) sourceMessageIds.push(m.messageId);
    }
  }
  for (const m of assistantMsgs.slice(-4)) {
    if (m.toolOutcomeSummary) {
      outcomes.push(String(m.toolOutcomeSummary).trim().slice(0, 120));
    }
    if (m.messageId) sourceMessageIds.push(m.messageId);
  }

  const parts = [];
  if (topics.length > 0) parts.push(`Topics: ${topics.slice(0, 3).join(' | ')}`);
  if (outcomes.length > 0) parts.push(`Confirmed outcomes: ${outcomes.slice(0, 3).join('; ')}`);
  if (parts.length === 0 && userMsgs[0]?.content) {
    parts.push(`Started with: ${String(userMsgs[0].content).slice(0, 100)}`);
    if (userMsgs[0].messageId) sourceMessageIds.push(userMsgs[0].messageId);
  }

  return {
    summaryText: parts.join('\n').slice(0, 600),
    sourceMessageIds: Array.from(new Set(sourceMessageIds)),
  };
}
