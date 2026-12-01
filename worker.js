// Sert les données Claude sur /api/claude derrière une authentification Basic. Le reste du site est servi par les assets.
// Les données sont dans le bundle du Worker, pas dans dist/ : même si les assets répondent sans passer par ici, rien ne fuit.
// Identifiants : secret Cloudflare CLAUDE_AUTH au format "identifiant:motdepasse" (`npx wrangler secret put CLAUDE_AUTH`).
import data from './private/claude-usage.json';

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/claude') return env.ASSETS.fetch(request);
    const expected = env.CLAUDE_AUTH && `Basic ${btoa(env.CLAUDE_AUTH)}`;
    if (!expected || request.headers.get('Authorization') !== expected) {
      return new Response('Authentification requise', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Claude", charset="UTF-8"', 'Cache-Control': 'no-store' } });
    }
    return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  },
};
