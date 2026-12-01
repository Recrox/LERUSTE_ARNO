// Agrège l'utilisation locale de Claude Code (~/.claude) dans src/claude-usage.json. Lancé par `npm run claude`.
// Ne garde que des compteurs : aucun texte de conversation, aucun email, aucun identifiant de compte.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

// Coût équivalent API d'une requête, en $ (tarifs par million de tokens fournis par Claude Code).
export function requestCost(u, price) {
  if (!price) return 0;
  const p = u.speed === 'fast' && price.fast ? { ...price, ...price.fast } : price;
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const w5m = u.cache_creation ? u.cache_creation.ephemeral_5m_input_tokens ?? 0 : u.cache_creation_input_tokens ?? 0;
  return ((u.input_tokens ?? 0) * p.inputTokens + (u.output_tokens ?? 0) * p.outputTokens + w5m * p.promptCacheWriteTokens
    + w1h * (p.promptCacheWrite1hTokens ?? p.promptCacheWriteTokens) + (u.cache_read_input_tokens ?? 0) * p.promptCacheReadTokens) / 1e6
    + (u.server_tool_use?.web_search_requests ?? 0) * (p.webSearchRequests ?? 0);
}

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const projectName = (cwd) => (/scratch-workspaces/i.test(cwd ?? '') ? 'Claude Desktop (brouillons)' : basename(cwd ?? '') || 'Inconnu');
const add = (map, key, init) => (map[key] ??= init());
const tokens = () => ({ requests: 0, input: 0, output: 0, thinking: 0, cacheWrite: 0, cacheRead: 0, cost: 0 });

function addUsage(t, u, cost) {
  t.requests += 1;
  t.input += u.input_tokens ?? 0;
  t.output += u.output_tokens ?? 0;
  t.thinking += u.output_tokens_details?.thinking_tokens ?? 0;
  t.cacheWrite += u.cache_creation_input_tokens ?? 0;
  t.cacheRead += u.cache_read_input_tokens ?? 0;
  t.cost += cost;
}

function* jsonlFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonlFiles(p);
    else if (e.name.endsWith('.jsonl')) yield p;
  }
}

function main() {
  const home = join(homedir(), '.claude');
  const cfg = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8'));
  const prices = cfg.additionalModelCostsCache ?? {};
  const policy = existsSync(join(home, 'policy-limits.json')) ? JSON.parse(readFileSync(join(home, 'policy-limits.json'), 'utf8')) : {};
  const acc = cfg.oauthAccount ?? {};
  const util = cfg.cachedUsageUtilization?.utilization ?? {};

  const total = tokens();
  const byDay = {}, byModel = {}, byProject = {}, bySession = {}, byEntry = {}, tools = {}, heat = {}, versions = {};
  const seen = new Set();
  let prompts = 0, subagentRequests = 0, unknownPrice = new Set();

  for (const file of jsonlFiles(join(home, 'projects'))) {
    let proj; // dossier où la session a été lancée (le cwd bouge ensuite avec les `cd`)
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      let r;
      try { r = JSON.parse(line); } catch { continue; } // ligne en cours d'écriture
      if (!r.timestamp) continue;
      const d = new Date(r.timestamp);
      proj ??= r.cwd && projectName(r.cwd);

      if (r.type === 'user' && !r.isSidechain && !r.isMeta) {
        const c = r.message?.content;
        if (typeof c === 'string' ? !c.startsWith('<') : c?.some?.((b) => b.type === 'text')) {
          prompts += 1;
          add(byDay, day(d), () => ({ ...tokens(), prompts: 0 })).prompts += 1;
        }
      }
      if (r.type !== 'assistant') continue;
      for (const b of r.message?.content ?? []) if (b.type === 'tool_use') tools[b.name] = (tools[b.name] ?? 0) + 1;

      // Une réponse est écrite en plusieurs lignes (une par bloc) avec le même usage : on la compte une fois.
      const u = r.message?.usage;
      const id = r.requestId ?? r.message?.id;
      if (!u || !id || seen.has(id) || r.message.model === '<synthetic>') continue;
      seen.add(id);
      const model = r.message.model;
      if (!prices[model]) unknownPrice.add(model);
      const cost = requestCost(u, prices[model]);

      addUsage(total, u, cost);
      addUsage(add(byDay, day(d), () => ({ ...tokens(), prompts: 0 })), u, cost);
      addUsage(add(byModel, model, tokens), u, cost);
      addUsage(add(byEntry, r.entrypoint ?? 'inconnu', tokens), u, cost);
      const p = add(byProject, proj ?? 'Inconnu', () => ({ ...tokens(), sessions: new Set(), last: '' }));
      addUsage(p, u, cost);
      p.sessions.add(r.sessionId);
      if (r.timestamp > p.last) p.last = r.timestamp;
      const s = add(bySession, r.sessionId, () => ({ ...tokens(), project: proj ?? 'Inconnu', start: r.timestamp, end: r.timestamp }));
      addUsage(s, u, cost);
      if (r.timestamp < s.start) s.start = r.timestamp;
      if (r.timestamp > s.end) s.end = r.timestamp;
      const h = `${(d.getDay() + 6) % 7}-${d.getHours()}`; // lundi = 0
      heat[h] = (heat[h] ?? 0) + 1;
      if (r.isSidechain) subagentRequests += 1;
      if (r.version) versions[r.version] = (versions[r.version] ?? 0) + 1;
    }
  }

  const sessions = Object.values(bySession);
  const out = {
    generatedAt: new Date().toISOString(),
    license: {
      organizationType: acc.organizationType, seatTier: acc.seatTier, billingType: acc.billingType, role: acc.organizationRole,
      rateLimitTier: acc.userRateLimitTier, subscriptionCreatedAt: acc.subscriptionCreatedAt, accountCreatedAt: acc.accountCreatedAt,
      firstTokenDate: cfg.claudeCodeFirstTokenDate, extraUsage: acc.hasExtraUsageEnabled, extraUsageDisabledReason: cfg.cachedExtraUsageDisabledReason,
      limits: util.limits ?? [], limitsFetchedAt: cfg.cachedUsageUtilization?.fetchedAtMs, spend: util.spend ? { used: util.spend.used, enabled: util.spend.enabled } : null,
      restrictions: Object.fromEntries(Object.entries(policy.restrictions ?? {}).map(([k, v]) => [k, v.allowed])),
      models: Object.keys(prices),
    },
    total: { ...total, prompts, sessions: sessions.length, subagentRequests, projects: Object.keys(byProject).length },
    byDay: Object.entries(byDay).sort().map(([date, v]) => ({ date, ...v })),
    byModel: Object.entries(byModel).map(([model, v]) => ({ model, ...v })).sort((a, b) => b.cost - a.cost),
    byProject: Object.entries(byProject).map(([name, v]) => ({ name, ...v, sessions: v.sessions.size })).sort((a, b) => b.cost - a.cost),
    byEntrypoint: Object.entries(byEntry).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.requests - a.requests),
    topSessions: sessions.sort((a, b) => b.cost - a.cost).slice(0, 10)
      .map((s) => ({ project: s.project, start: s.start, minutes: Math.round((new Date(s.end) - new Date(s.start)) / 60000), requests: s.requests, cost: s.cost, output: s.output })),
    tools: Object.entries(tools).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    skills: Object.entries(cfg.skillUsage ?? {}).map(([name, v]) => ({ name, count: v.usageCount, last: new Date(v.lastUsedAt).toISOString() })).sort((a, b) => b.count - a.count),
    heat,
    versions: Object.entries(versions).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([v, n]) => ({ version: v, requests: n })),
    unpricedModels: [...unknownPrice],
  };
  // private/ : hors git (dépôt public), embarqué dans worker.js et servi seulement après authentification.
  mkdirSync(new URL('../private/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../private/claude-usage.json', import.meta.url), JSON.stringify(out, null, 1));
  console.log(`${out.total.requests} requêtes, ${out.total.sessions} sessions, ${out.total.cost.toFixed(2)} $ équivalent API → private/claude-usage.json`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
