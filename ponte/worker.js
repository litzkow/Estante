// Ponte da Estante: entrega os livros guardados no Google Drive do Thiago para o app,
// e recebe livros novos. Grátis (Cloudflare Workers + Google Drive que ele já paga).
//
// Quem pode usar: só quem tem a chave da biblioteca da família (o mesmo token do GitHub
// que o app já usa). A ponte confere a chave perguntando ao GitHub se ela abre o repositório
// litzkow/estante-privado. As automações do GitHub (GITHUB_TOKEN) passam pelo mesmo teste.
//
// Configuração (Settings › Variables do Worker):
//   GOOGLE_CLIENT_ID   (texto)    id do cliente OAuth do projeto Estante no Google Cloud
//   GOOGLE_CLIENT_SECRET (segredo) colado pelo Thiago, ninguém mais vê
//   DONO               (texto)    litzkowthiago@gmail.com: só essa conta pode ligar o Drive
//   REPO               (texto)    litzkow/estante-privado (repositório padrão)
//   RAIZ               (texto)    id da pasta do Drive onde fica a biblioteca
//   OUTROS             (texto)    JSON {"litzkow/tabula": "<id da pasta>"}: outros apps que usam a ponte.
//                                 O pedido diz o app no cabeçalho X-Repo; a chave tem que abrir AQUELE repositório,
//                                 e cada app só enxerga a pasta dele.
//   KV                 (KV)       guarda a autorização do Drive e os ids das pastas
//
// Rotas:
//   GET  /auth/start                 liga o Drive (o Thiago entra com a conta dele uma vez)
//   GET  /auth/callback              volta do Google
//   GET  /estado                     diz se o Drive está ligado (sem dados)
//   GET  /lista?pasta=livros         lista os arquivos de uma pasta (como o GitHub fazia)
//   GET  /arquivo/<caminho>          baixa um arquivo
//   PUT  /arquivo/<caminho>          guarda (ou troca) um arquivo
//   DELETE /arquivo/<caminho>        manda um arquivo para a lixeira do Drive
//   POST /envio/<caminho>            arquivo grande (>90 MB): devolve um endereço de envio direto ao Google
//   GET  /lista?pasta=x&tudo=1       lista também as subpastas (type 'dir'); quem pede desce nelas uma a uma
//                                    (o Worker grátis só pode fazer 50 pedidos ao Google por vez)

const SCOPE = 'https://www.googleapis.com/auth/drive openid email';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Range, X-Repo, X-Tamanho',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, X-Md5',
  'Access-Control-Max-Age': '86400',
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } });
const erro = (msg, status) => json({ erro: msg }, status);

let tokenCache = null; // { token, exp } (vive enquanto o Worker estiver quente)
const okCache = new Map(); // hash da chave -> expira em
// ids das pastas na memória do Worker: cada leitura do KV conta na cota grátis (100 mil por dia), e uma cópia grande
// lia o KV várias vezes por arquivo (07/12/2026: a cópia da Tábula chegou a 50% da cota)
const dirCache = new Map();
let refreshMem = null;

export default {
  async fetch(req, env) {
    try {
      if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
      const url = new URL(req.url);
      const p = url.pathname;
      if (p === '/auth/start') return authStart(url, env);
      if (p === '/auth/callback') return authCallback(url, req, env);
      if (p === '/estado') return json({ drive: !!(await env.KV.get('refresh')), raiz: !!env.RAIZ });
      const app = qualApp(req, env);
      if (!app) return erro('app desconhecido', 400);
      if (!(await autorizado(req, env, app.repo))) return erro('sem acesso', 401);
      env = { ...env, RAIZ: app.raiz, PREFIXO: app.prefixo };
      if (p === '/lista' && req.method === 'GET') return lista(url.searchParams.get('pasta') || 'livros', env, url.searchParams.get('tudo') === '1');
      if (p.startsWith('/envio/') && req.method === 'POST') {
        const caminho = decodeURIComponent(p.slice('/envio/'.length));
        if (!caminhoOk(caminho)) return erro('caminho inválido', 400);
        return envio(caminho, req, env);
      }
      if (p.startsWith('/arquivo/')) {
        const caminho = decodeURIComponent(p.slice('/arquivo/'.length));
        if (!caminhoOk(caminho)) return erro('caminho inválido', 400);
        if (req.method === 'GET') return baixar(caminho, req, env);
        if (req.method === 'PUT') return guardar(caminho, req, env);
        if (req.method === 'DELETE') return apagar(caminho, env);
      }
      return erro('não encontrado', 404);
    } catch (e) {
      return erro(String(e && e.message || e), 500);
    }
  },
};

// só recusa pedaço '..' ou '.' (um nome como 'Stage-1..png' é válido)
function caminhoOk(c) { return !!c && !c.split('/').some((p) => p === '..' || p === '.'); }

// ---------- KV: se a cota grátis do dia acabar, a ponte segue funcionando (só sem guardar atalhos) ----------
async function kvGet(env, k, tipo) { try { return await env.KV.get(k, tipo); } catch (e) { return null; } }
async function kvPut(env, k, v, o) { try { await env.KV.put(k, v, o); } catch (e) { /* segue */ } }

// ---------- qual app (cada um com a sua pasta) ----------
function qualApp(req, env) {
  const pedido = (req.headers.get('X-Repo') || '').trim().toLowerCase();
  if (!pedido || pedido === String(env.REPO).toLowerCase()) return { repo: env.REPO, raiz: env.RAIZ, prefixo: 'dir:' };
  let outros = {};
  try { outros = JSON.parse(env.OUTROS || '{}'); } catch (e) { outros = {}; }
  for (const [repo, raiz] of Object.entries(outros)) if (repo.toLowerCase() === pedido) return { repo, raiz, prefixo: 'dir:' + repo + ':' };
  return null;
}

// ---------- quem pode usar ----------
async function autorizado(req, env, repo) {
  const h = req.headers.get('Authorization') || '';
  const tok = h.replace(/^Bearer\s+/i, '').trim();
  if (!tok) return false;
  const k = await hash(repo + ' ' + tok);
  const ate = okCache.get(k);
  if (ate && ate > Date.now()) return true;
  const kv = await kvGet(env, 'ok:' + k);
  if (kv && +kv > Date.now()) { okCache.set(k, +kv); return true; }
  const r = await fetch('https://api.github.com/repos/' + repo, { headers: { Authorization: 'Bearer ' + tok, 'User-Agent': 'estante-ponte', Accept: 'application/vnd.github+json' } });
  if (!r.ok) return false;
  const exp = Date.now() + 6 * 3600e3;
  okCache.set(k, exp);
  await kvPut(env, 'ok:' + k, String(exp), { expirationTtl: 6 * 3600 });
  return true;
}
async function hash(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- ligar o Drive (uma vez) ----------
function authStart(url, env) {
  const state = crypto.randomUUID();
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: url.origin + '/auth/callback', response_type: 'code',
    scope: SCOPE, access_type: 'offline', prompt: 'consent', login_hint: env.DONO, state,
  });
  return new Response(null, { status: 302, headers: { Location: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, 'Set-Cookie': `st=${state}; Path=/auth; Secure; HttpOnly; SameSite=Lax; Max-Age=900` } });
}
async function authCallback(url, req, env) {
  const st = ((req.headers.get('Cookie') || '').match(/(?:^|;\s*)st=([^;]+)/) || [])[1];
  if (!st || st !== url.searchParams.get('state')) return pagina('Link vencido. Abra o link de ligar o Drive de novo.');
  const code = url.searchParams.get('code');
  if (!code) return pagina('O Google não mandou a autorização. Tente de novo.');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: url.origin + '/auth/callback', grant_type: 'authorization_code' }),
  });
  const j = await r.json();
  if (!r.ok || !j.refresh_token) return pagina('Não deu certo (' + (j.error || r.status) + '). Tente de novo.');
  // só a conta do Thiago pode ligar a biblioteca
  const info = await (await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + j.access_token } })).json();
  if (!info.email || info.email.toLowerCase() !== String(env.DONO).toLowerCase()) return pagina('Essa conta não é a dona da biblioteca.');
  await env.KV.put('refresh', j.refresh_token);
  tokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  return pagina('Pronto! O Google Drive está ligado à Estante. Pode fechar esta página.');
}
function pagina(msg) {
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Estante</title><body style="font-family:-apple-system,system-ui,sans-serif;padding:40px 24px;font-size:19px;line-height:1.5;max-width:520px;margin:auto">${msg}</body>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
async function acesso(env) {
  if (tokenCache && tokenCache.exp > Date.now()) return tokenCache.token;
  const kv = await kvGet(env, 'access', 'json');
  if (kv && kv.exp > Date.now()) { tokenCache = kv; return kv.token; }
  const refresh = refreshMem || (refreshMem = await kvGet(env, 'refresh'));
  if (!refresh) throw new Error('o Drive ainda não foi ligado');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error('Drive: ' + (j.error || r.status));
  tokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in - 120) * 1000 };
  await kvPut(env, 'access', JSON.stringify(tokenCache), { expirationTtl: Math.max(60, j.expires_in - 120) });
  return tokenCache.token;
}
async function gd(env, path, opts = {}) {
  const tok = await acesso(env);
  return fetch(path.startsWith('http') ? path : DRIVE + path, { ...opts, headers: { Authorization: 'Bearer ' + tok, ...(opts.headers || {}) } });
}

// ---------- pastas ----------
const q = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function filho(env, pai, nome, tipo) {
  const cond = `'${pai}' in parents and name = '${q(nome)}' and trashed = false` + (tipo === 'pasta' ? ` and mimeType = '${FOLDER}'` : tipo === 'arquivo' ? ` and mimeType != '${FOLDER}'` : '');
  const r = await gd(env, '/files?' + new URLSearchParams({ q: cond, fields: 'files(id,name,size,md5Checksum,mimeType)', pageSize: '10', supportsAllDrives: 'true' }));
  const j = await r.json();
  if (!r.ok) throw new Error('Drive: ' + JSON.stringify(j.error || j));
  // a busca do Drive não diferencia maiúsculas (Bm2.png x BM2.png): escolhe o nome exato
  return (j.files || []).find((f) => f.name === nome) || null;
}
async function pasta(env, partes, criar) {
  let id = env.RAIZ;
  for (let i = 0; i < partes.length; i++) {
    const chave = env.PREFIXO + partes.slice(0, i + 1).join('/');
    const mem = dirCache.get(chave);
    if (mem) { id = mem; continue; }
    // só a Estante guarda as pastas no KV (gravações grátis: 1000 por dia; a Tábula tem quase mil pastas)
    const guarda = env.PREFIXO === 'dir:';
    const salvo = guarda ? await kvGet(env, chave) : null;
    if (salvo) { dirCache.set(chave, salvo); id = salvo; continue; }
    let f = await filho(env, id, partes[i], 'pasta');
    if (!f) {
      if (!criar) return null;
      const r = await gd(env, '/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: partes[i], mimeType: FOLDER, parents: [id] }) });
      f = await r.json(); if (!r.ok) throw new Error('Drive: ' + JSON.stringify(f.error || f));
    }
    // a cota grátis de gravações do KV é 1000 por dia: se acabar, a pasta funciona do mesmo jeito (só não fica guardada)
    if (guarda) await kvPut(env, chave, f.id);
    dirCache.set(chave, f.id);
    id = f.id;
  }
  return id;
}
function separa(caminho) { const partes = caminho.split('/').filter(Boolean); return { dirs: partes.slice(0, -1), nome: partes[partes.length - 1] }; }

// ---------- rotas ----------
async function lista(nomePasta, env, tudo) {
  const partes = nomePasta.split('/').filter(Boolean);
  const id = await pasta(env, partes, false);
  if (!id) return json([]);
  const out = []; let page = '';
  do {
    const cond = `'${id}' in parents and trashed = false` + (tudo ? '' : ` and mimeType != '${FOLDER}'`);
    const r = await gd(env, '/files?' + new URLSearchParams({ q: cond, fields: 'nextPageToken,files(id,name,size,md5Checksum,modifiedTime,mimeType)', pageSize: '1000', ...(page ? { pageToken: page } : {}) }));
    const j = await r.json(); if (!r.ok) throw new Error('Drive: ' + JSON.stringify(j.error || j));
    for (const f of j.files || []) {
      const caminho = partes.join('/') + '/' + f.name;
      if (f.mimeType === FOLDER) out.push({ type: 'dir', name: f.name, path: caminho, id: f.id });
      else out.push({ type: 'file', name: f.name, path: caminho, size: +f.size || 0, sha: f.md5Checksum || f.id, id: f.id, modified: f.modifiedTime });
    }
    page = j.nextPageToken || '';
  } while (page);
  return json(out);
}
async function baixar(caminho, req, env) {
  const { dirs, nome } = separa(caminho);
  const pid = await pasta(env, dirs, false); if (!pid) return erro('não encontrado', 404);
  const f = await filho(env, pid, nome, 'arquivo'); if (!f) return erro('não encontrado', 404);
  const range = req.headers.get('Range');
  const r = await gd(env, `/files/${f.id}?alt=media`, { headers: range ? { Range: range } : {} });
  if (!r.ok && r.status !== 206) return erro('Drive ' + r.status, 502);
  const h = new Headers(cors);
  for (const k of ['Content-Length', 'Content-Range', 'Content-Type']) { const v = r.headers.get(k); if (v) h.set(k, v); }
  if (f.md5Checksum) h.set('X-Md5', f.md5Checksum);
  h.set('Cache-Control', 'private, no-store');
  return new Response(r.body, { status: r.status, headers: h });
}
async function guardar(caminho, req, env) {
  const { dirs, nome } = separa(caminho);
  const pid = await pasta(env, dirs, true);
  const tipo = req.headers.get('Content-Type') || 'application/octet-stream';
  const tam = req.headers.get('Content-Length');
  const velho = await filho(env, pid, nome, 'arquivo');
  // sessão de envio (aguenta arquivos grandes, o corpo passa direto, sem ficar na memória)
  const ini = await gd(env, velho ? `${UPLOAD}/files/${velho.id}?uploadType=resumable&fields=id,name,size,md5Checksum` : `${UPLOAD}/files?uploadType=resumable&fields=id,name,size,md5Checksum`, {
    method: velho ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': tipo, ...(tam ? { 'X-Upload-Content-Length': tam } : {}) },
    body: JSON.stringify(velho ? {} : { name: nome, parents: [pid] }),
  });
  if (!ini.ok) return erro('Drive ' + ini.status + ': ' + (await ini.text()).slice(0, 300), 502);
  const sessao = ini.headers.get('Location');
  const up = await fetch(sessao, { method: 'PUT', headers: { 'Content-Type': tipo, ...(tam ? { 'Content-Length': tam } : {}) }, body: req.body });
  const j = await up.json().catch(() => ({}));
  if (!up.ok) return erro('Drive ' + up.status + ': ' + JSON.stringify(j).slice(0, 300), 502);
  return json({ ok: true, path: caminho, size: +j.size || 0, sha: j.md5Checksum || j.id, id: j.id });
}
// arquivo grande: a ponte abre a sessão no Drive e devolve o endereço; quem envia manda os bytes direto ao Google
// (o Worker grátis só aceita pedidos de até 100 MB)
async function envio(caminho, req, env) {
  const { dirs, nome } = separa(caminho);
  const pid = await pasta(env, dirs, true);
  const tipo = req.headers.get('Content-Type') || 'application/octet-stream';
  const tam = req.headers.get('X-Tamanho');
  const velho = await filho(env, pid, nome, 'arquivo');
  const ini = await gd(env, velho ? `${UPLOAD}/files/${velho.id}?uploadType=resumable&fields=id,name,size,md5Checksum` : `${UPLOAD}/files?uploadType=resumable&fields=id,name,size,md5Checksum`, {
    method: velho ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': tipo, ...(tam ? { 'X-Upload-Content-Length': tam } : {}) },
    body: JSON.stringify(velho ? {} : { name: nome, parents: [pid] }),
  });
  if (!ini.ok) return erro('Drive ' + ini.status + ': ' + (await ini.text()).slice(0, 300), 502);
  return json({ url: ini.headers.get('Location') });
}
async function apagar(caminho, env) {
  const { dirs, nome } = separa(caminho);
  const pid = await pasta(env, dirs, false); if (!pid) return json({ ok: true });
  const f = await filho(env, pid, nome, 'arquivo'); if (!f) return json({ ok: true });
  const r = await gd(env, `/files/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
  if (!r.ok) return erro('Drive ' + r.status, 502);
  return json({ ok: true });
}
