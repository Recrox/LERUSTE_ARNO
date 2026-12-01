import { useEffect, useState } from 'react';
import { Bot, RefreshCw, Check, X, Lock } from 'lucide-react';
import { Card, CardTitle } from '../components/Card.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Tabs, { TabPanel } from '../components/Tabs.jsx';
import usePersisted from '../usePersisted.js';
import { money, isoDate } from '../format.js';
import { field, btnPrimary } from '../ui.js';

const usd = (n) => money(n, 'USD');
const compact = (n) => n.toLocaleString('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });
const int = (n) => n.toLocaleString('fr-FR');
const date = (iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => (iso ? new Date(iso).toLocaleDateString('fr-FR', opts) : '—');
const when = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const model = (id) => id.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-(\d)-(\d)$/, ' $1.$2').replace(/-(\d)$/, ' $1').replace(/^./, (c) => c.toUpperCase());

const plans = { claude_team: 'Claude Team', claude_enterprise: 'Claude Enterprise', claude_max: 'Claude Max', claude_pro: 'Claude Pro' };
const seats = { team_standard: 'siège Standard', team_premium: 'siège Premium' };
const limitNames = { session: 'Session (5 h)', weekly_all: 'Semaine, tous modèles', weekly_opus: 'Semaine, Opus', weekly_sonnet: 'Semaine, Sonnet' };
const restrictionNames = {
  allow_remote_control: 'Contrôle à distance', allow_routines: 'Routines', allow_quick_web_setup: 'Configuration web rapide',
  allow_connector_file_downloads: 'Téléchargement de fichiers via connecteurs', allow_connector_file_uploads: 'Envoi de fichiers via connecteurs',
  allow_computer_use: 'Computer use', enforce_web_search_mcp_isolation: 'Isolation recherche web / MCP',
};
const entryNames = { 'claude-vscode': 'VS Code', 'claude-desktop': 'Claude Desktop', cli: 'Terminal' };
const days = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

// Données chargées une fois derrière l'authentification du Worker, puis lues par tous les sous-composants.
let data, lic, t, cacheRate, activeDays;
function setData(json) {
  data = json;
  ({ license: lic, total: t } = data);
  cacheRate = t.cacheRead / (t.cacheRead + t.cacheWrite + t.input);
  activeDays = data.byDay.filter((d) => d.requests > 0).length;
}

// Le navigateur affiche sa fenêtre identifiant / mot de passe sur le 401 du Worker (worker.js).
export default function Claude() {
  const [state, setState] = useState(data ? 'ok' : 'loading');
  useEffect(() => {
    if (data) return;
    fetch('/api/claude', { method: 'POST' }) // POST : les assets ne répondent qu'au GET, donc toujours le Worker
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((json) => { setData(json); setState('ok'); })
      .catch((status) => setState(status === 401 ? 'denied' : 'error'));
  }, []);
  if (state === 'ok') return <Dashboard />;
  return (
    <>
      <PageHeader title="Claude" subtitle="Utilisation de Claude Code" />
      <Card className="text-center">
        <Lock size={28} className="mx-auto text-muted" aria-hidden="true" />
        <p className="mt-2 text-sm" role="status">
          {state === 'loading' ? 'Connexion…' : state === 'denied' ? 'Accès refusé : identifiant ou mot de passe incorrect' : 'Données indisponibles : lance npm run claude puis redéploie'}
        </p>
        {state === 'denied' && <button onClick={() => location.reload()} className={`${btnPrimary} mt-4`}>Réessayer</button>}
      </Card>
    </>
  );
}

function Bars({ rows, value, label, format }) {
  const max = Math.max(1, ...rows.map(value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={label(r)}>
          <div className="flex justify-between gap-3 text-sm"><span className="truncate">{label(r)}</span><span className="shrink-0 tabular-nums">{format(value(r))}</span></div>
          <div className="mt-1 h-1.5 rounded-full bg-canvas" aria-hidden="true"><div className="h-full rounded-full bg-data" style={{ width: `${(value(r) / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

function Daily() {
  const [metric, setMetric] = useState('cost');
  const map = Object.fromEntries(data.byDay.map((d) => [d.date, d]));
  const last = Array.from({ length: 30 }, (_, i) => isoDate(new Date(Date.now() - (29 - i) * 86400000)));
  const val = (d) => map[d]?.[metric] ?? 0;
  const max = Math.max(1e-9, ...last.map(val));
  const fmt = metric === 'cost' ? usd : compact;
  return (
    <Card>
      <CardTitle aside={
        <select value={metric} onChange={(e) => setMetric(e.target.value)} className={field} aria-label="Mesure affichée">
          <option value="cost">Valeur API ($)</option><option value="requests">Requêtes</option><option value="prompts">Messages envoyés</option><option value="output">Tokens générés</option>
        </select>
      }>30 derniers jours</CardTitle>
      <ol className="flex h-44 items-end gap-0.5 border-b border-line sm:gap-1">
        {last.map((d) => (
          <li key={d} className="flex h-full flex-1 flex-col justify-end">
            <span className="w-full rounded-t-sm bg-data" style={{ height: `${(val(d) / max) * 100}%` }} title={`${date(d, { day: 'numeric', month: 'short' })} : ${fmt(val(d))}`} />
          </li>
        ))}
      </ol>
      <div className="mt-1 flex justify-between text-[10px] text-muted"><span>{date(last[0], { day: 'numeric', month: 'short' })}</span><span>Aujourd’hui</span></div>
    </Card>
  );
}

function Heatmap() {
  const max = Math.max(1, ...Object.values(data.heat));
  return (
    <Card className="overflow-x-auto">
      <CardTitle>Quand tu utilises Claude</CardTitle>
      <table className="w-full min-w-[520px] table-fixed border-separate border-spacing-0.5 text-[10px] text-muted">
        <thead><tr><th className="w-8" />{Array.from({ length: 24 }, (_, h) => <th key={h} className="font-normal">{h % 3 === 0 ? `${h}h` : ''}</th>)}</tr></thead>
        <tbody>
          {days.map((d, i) => (
            <tr key={d}>
              <th className="pr-1 text-left font-normal">{d}</th>
              {Array.from({ length: 24 }, (_, h) => {
                const n = data.heat[`${i}-${h}`] ?? 0;
                return <td key={h} title={`${d} ${h}h : ${n} requêtes`} className="h-4 rounded-sm bg-canvas"><div className="h-full rounded-sm bg-data" style={{ opacity: n ? 0.15 + (n / max) * 0.85 : 0 }} /></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Overview() {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Daily />
      <Heatmap />
      <Card>
        <CardTitle>Où partent les tokens</CardTitle>
        <Bars rows={[['Relus depuis le cache', t.cacheRead], ['Écrits en cache', t.cacheWrite], ['Générés (dont réflexion)', t.output], ['Réflexion', t.thinking], ['Entrée non cachée', t.input]]}
          label={(r) => r[0]} value={(r) => r[1]} format={compact} />
        <p className="mt-4 text-xs text-muted">Le contexte est relu depuis le cache à {Math.round(cacheRate * 100)} % : c’est ce qui rend les longues sessions abordables.</p>
      </Card>
      <Card>
        <CardTitle>Depuis</CardTitle>
        <Bars rows={data.byEntrypoint} label={(r) => entryNames[r.name] ?? r.name} value={(r) => r.requests} format={(n) => `${int(n)} req.`} />
        <h3 className="mt-6 mb-3 text-xs font-medium text-muted">Versions de Claude Code</h3>
        <ul className="flex flex-wrap gap-2 text-xs tabular-nums">{data.versions.map((v) => <li key={v.version} className="rounded-lg bg-canvas px-2 py-1">{v.version} · {int(v.requests)}</li>)}</ul>
      </Card>
    </div>
  );
}

function Models() {
  return (
    <Card className="overflow-x-auto">
      <CardTitle>Par modèle</CardTitle>
      <table className="w-full min-w-[640px] text-sm">
        <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="pb-2 font-medium">Modèle</th><th className="pb-2 text-right font-medium">Requêtes</th><th className="pb-2 text-right font-medium">Générés</th><th className="pb-2 text-right font-medium">Cache lu</th><th className="pb-2 text-right font-medium">Valeur API</th><th className="pb-2 text-right font-medium">Part</th></tr></thead>
        <tbody className="divide-y divide-line tabular-nums">
          {data.byModel.map((m) => (
            <tr key={m.model}>
              <td className="py-2">{model(m.model)}</td>
              <td className="py-2 text-right">{int(m.requests)}</td>
              <td className="py-2 text-right">{compact(m.output)}</td>
              <td className="py-2 text-right">{compact(m.cacheRead)}</td>
              <td className="py-2 text-right">{usd(m.cost)}</td>
              <td className="py-2 text-right">{Math.round((m.cost / t.cost) * 100)} %</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.unpricedModels.length > 0 && <p className="mt-3 text-xs text-down">Sans tarif connu (compté à 0 $) : {data.unpricedModels.join(', ')}</p>}
    </Card>
  );
}

function Projects() {
  return (
    <div className="space-y-4">
      <Card className="overflow-x-auto">
        <CardTitle>Par projet</CardTitle>
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="pb-2 font-medium">Projet</th><th className="pb-2 text-right font-medium">Sessions</th><th className="pb-2 text-right font-medium">Requêtes</th><th className="pb-2 text-right font-medium">Générés</th><th className="pb-2 text-right font-medium">Valeur API</th><th className="pb-2 text-right font-medium">Dernière fois</th></tr></thead>
          <tbody className="divide-y divide-line tabular-nums">
            {data.byProject.map((p) => (
              <tr key={p.name}>
                <td className="py-2">{p.name}</td>
                <td className="py-2 text-right">{p.sessions}</td>
                <td className="py-2 text-right">{int(p.requests)}</td>
                <td className="py-2 text-right">{compact(p.output)}</td>
                <td className="py-2 text-right">{usd(p.cost)}</td>
                <td className="py-2 text-right whitespace-nowrap">{date(p.last, { day: 'numeric', month: 'short' })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card className="overflow-x-auto">
        <CardTitle>Les 10 sessions les plus lourdes</CardTitle>
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="pb-2 font-medium">Début</th><th className="pb-2 font-medium">Projet</th><th className="pb-2 text-right font-medium">Durée</th><th className="pb-2 text-right font-medium">Requêtes</th><th className="pb-2 text-right font-medium">Valeur API</th></tr></thead>
          <tbody className="divide-y divide-line tabular-nums">
            {data.topSessions.map((s) => (
              <tr key={s.start}>
                <td className="py-2 whitespace-nowrap">{when(s.start)}</td>
                <td className="py-2">{s.project}</td>
                <td className="py-2 text-right">{s.minutes >= 60 ? `${Math.floor(s.minutes / 60)} h ${String(s.minutes % 60).padStart(2, '0')}` : `${s.minutes} min`}</td>
                <td className="py-2 text-right">{int(s.requests)}</td>
                <td className="py-2 text-right">{usd(s.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function Tools() {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Outils appelés par Claude</CardTitle>
        <Bars rows={data.tools.slice(0, 15)} label={(r) => r.name.replace(/^mcp__/, 'MCP · ').replace(/__/g, ' · ')} value={(r) => r.count} format={int} />
      </Card>
      <Card>
        <CardTitle>Skills</CardTitle>
        {data.skills.length === 0 ? <p className="text-sm text-muted">Aucune skill utilisée</p> : (
          <ul className="divide-y divide-line text-sm">
            {data.skills.map((s) => (
              <li key={s.name} className="flex justify-between gap-3 py-2"><span className="truncate">{s.name}</span><span className="shrink-0 text-muted tabular-nums">{s.count}× · {date(s.last, { day: 'numeric', month: 'short' })}</span></li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-muted">{int(t.subagentRequests)} requêtes faites par des sous-agents ({((t.subagentRequests / t.requests) * 100).toFixed(1)} %)</p>
      </Card>
    </div>
  );
}

function License() {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>Contrat</CardTitle>
        <dl className="divide-y divide-line text-sm">
          {[
            ['Offre', `${plans[lic.organizationType] ?? lic.organizationType}, ${seats[lic.seatTier] ?? lic.seatTier}`],
            ['Facturation', lic.billingType === 'stripe_subscription' ? 'Abonnement (Stripe)' : lic.billingType],
            ['Rôle dans l’organisation', lic.role === 'user' ? 'Membre' : lic.role],
            ['Abonnement de l’organisation depuis', date(lic.subscriptionCreatedAt)],
            ['Ton compte créé le', date(lic.accountCreatedAt)],
            ['Premier token Claude Code', date(lic.firstTokenDate)],
            ['Palier de débit', lic.rateLimitTier],
            ['Crédits au-delà des limites', lic.extraUsage ? 'Activés' : lic.extraUsageDisabledReason === 'org_level_disabled' ? 'Désactivés par l’organisation' : 'Désactivés'],
          ].map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-muted">{k}</dt><dd className="text-right">{v}</dd></div>)}
        </dl>
      </Card>
      <Card>
        <CardTitle>Ce que l’organisation autorise</CardTitle>
        <ul className="divide-y divide-line text-sm">
          {Object.entries(lic.restrictions).map(([k, on]) => (
            <li key={k} className="flex items-center justify-between gap-3 py-2">
              <span>{restrictionNames[k] ?? k}</span>
              {on ? <span className="flex items-center gap-1 text-up"><Check size={14} aria-hidden="true" />Autorisé</span> : <span className="flex items-center gap-1 text-muted"><X size={14} aria-hidden="true" />Bloqué</span>}
            </li>
          ))}
        </ul>
        <h3 className="mt-6 mb-3 text-xs font-medium text-muted">Modèles accessibles ({lic.models.length})</h3>
        <ul className="flex flex-wrap gap-2 text-xs">{lic.models.map((m) => <li key={m} className="rounded-lg bg-canvas px-2 py-1">{model(m)}</li>)}</ul>
      </Card>
    </div>
  );
}

function Dashboard() {
  const [tab, setTab] = useState('overview');
  const [seatPrice, setSeatPrice] = usePersisted('claude-seat-price', '');
  const months = Math.max(1, (Date.now() - new Date(lic.firstTokenDate)) / (30.44 * 86400000));
  const paid = Number(String(seatPrice).replace(',', '.')) * Math.ceil(months);
  const limits = lic.limits.filter((l) => l.is_active || l.percent > 0);

  return (
    <>
      <PageHeader title="Claude" subtitle={`Utilisation de Claude Code sur ce PC · relevé du ${when(data.generatedAt)}`}>
        <span className="flex items-center gap-1.5 text-xs text-muted"><RefreshCw size={12} aria-hidden="true" />npm run claude pour rafraîchir</span>
      </PageHeader>

      <div className="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Card dark>
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-lime text-night"><Bot size={20} aria-hidden="true" /></span>
            <div>
              <p className="font-semibold">{plans[lic.organizationType] ?? lic.organizationType}</p>
              <p className="text-xs text-white/70">{seats[lic.seatTier] ?? lic.seatTier} · depuis le {date(lic.firstTokenDate)}</p>
            </div>
          </div>
          <ul className="mt-5 space-y-4">
            {limits.map((l) => (
              <li key={l.kind}>
                <div className="flex justify-between text-sm"><span>{limitNames[l.kind] ?? l.kind}</span><span className="tabular-nums">{l.percent} %</span></div>
                <div className="mt-1 h-2 rounded-full bg-white/15" role="meter" aria-valuenow={l.percent} aria-valuemin={0} aria-valuemax={100} aria-label={limitNames[l.kind] ?? l.kind}>
                  <div className={`h-full rounded-full ${l.percent >= 80 ? 'bg-down' : 'bg-lime'}`} style={{ width: `${Math.min(100, l.percent)}%` }} />
                </div>
                {l.resets_at && <p className="mt-1 text-xs text-white/60">Remise à zéro {when(l.resets_at)}</p>}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-white/50">Limites au {when(lic.limitsFetchedAt)}, d’après le dernier contrôle de Claude Code</p>
        </Card>

        <Card>
          <CardTitle aside={
            <label className="flex items-center gap-2 text-xs text-muted">Prix du siège / mois
              <input value={seatPrice} onChange={(e) => setSeatPrice(e.target.value)} inputMode="decimal" placeholder="$" className={`${field} w-20 text-right`} />
            </label>
          }>Ce que vaut ta licence</CardTitle>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
            {[
              ['Valeur au tarif API', usd(t.cost), `${usd(t.cost / months)} par mois`],
              ['Rentabilité', paid > 0 ? `× ${(t.cost / paid).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}` : '—', paid > 0 ? `pour ${usd(paid)} payés` : 'Saisis le prix du siège'],
              ['Par jour actif', usd(t.cost / activeDays), `${activeDays} jours actifs`],
              ['Requêtes', int(t.requests), `${Math.round(t.requests / t.prompts)} par message envoyé`],
              ['Messages envoyés', int(t.prompts), `${t.sessions} sessions, ${t.projects} projets`],
              ['Tokens générés', compact(t.output), `${compact(t.cacheRead + t.cacheWrite + t.input)} lus`],
            ].map(([k, v, note]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{v}</dd><dd className="text-xs text-muted">{note}</dd></div>)}
          </dl>
          <p className="mt-5 text-xs text-muted">Valeur API = ce que ces requêtes coûteraient payées au token, aux tarifs que Claude Code connaît pour chaque modèle. Ton abonnement est forfaitaire.</p>
        </Card>
      </div>

      <Tabs id="claude" label="Détails de l’utilisation" value={tab} onChange={setTab} tabs={[
        { id: 'overview', label: 'Activité' }, { id: 'models', label: `Modèles (${data.byModel.length})` }, { id: 'projects', label: `Projets (${t.projects})` },
        { id: 'tools', label: 'Outils et skills' }, { id: 'license', label: 'Licence' },
      ]} />
      <TabPanel id="claude" value={tab}>
        {tab === 'overview' && <Overview />}
        {tab === 'models' && <Models />}
        {tab === 'projects' && <Projects />}
        {tab === 'tools' && <Tools />}
        {tab === 'license' && <License />}
      </TabPanel>
    </>
  );
}
