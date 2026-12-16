// SyncParty server — rooms, playback sync, chat, emoji reactions,
// WebRTC signaling for video calls & screen share, and the web room app.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(__dirname, 'public');

// STUN finds direct routes; TURN relays video when networks block direct connections
// (very common between countries / mobile ISPs). Cloudflare TURN: free 1,000 GB/month.
//   CF_TURN_KEY_ID + CF_TURN_API_TOKEN  -> short-lived Cloudflare credentials (recommended)
//   TURN_URL + TURN_USER + TURN_PASS    -> any other TURN server
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const STATIC_TURN = process.env.TURN_URL ? [{ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER, credential: process.env.TURN_PASS }] : [];
const CF_ID = (process.env.CF_TURN_KEY_ID || '').trim(), CF_TOKEN = String(process.env.CF_TURN_API_TOKEN || '').replace(/[^A-Za-z0-9_\-.]/g, '');
let cfCache = { servers: null, until: 0, error: null };

// ---- Free-tier guard: never let relay usage reach Cloudflare's paid zone ----
// Reads this billing period's TURN egress from Cloudflare analytics. At WARN_GB everyone
// sees a warning; at STOP_GB the relay is switched off until the next billing period.
const CF_ACCOUNT = (process.env.CF_ACCOUNT_ID || '').trim();
// keep only characters a Cloudflare token can contain (drops stray spaces, quotes, line breaks from pasting)
const cleanTok = (v) => String(v || '').replace(/^\s*bearer\s+/i, '').replace(/[^A-Za-z0-9_\-.]/g, '');
const CF_ANALYTICS = cleanTok(process.env.CF_ANALYTICS_TOKEN);
const BILLING_DAY = Math.min(28, Math.max(1, +process.env.CF_BILLING_DAY || 1));
const WARN_GB = +process.env.WARN_GB || 700, STOP_GB = +process.env.STOP_GB || 850;
let usage = { gb: null, checkedAt: 0, periodStart: null, error: null };
function periodStart(d = new Date()) {
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (d.getUTCDate() < BILLING_DAY) { m -= 1; if (m < 0) { m = 11; y -= 1; } }
  return new Date(Date.UTC(y, m, BILLING_DAY));
}
const isoDay = (d) => d.toISOString().slice(0, 10);
async function refreshUsage(force) {
  if (!CF_ACCOUNT || !CF_ANALYTICS) return usage;
  if (!force && Date.now() - usage.checkedAt < 5 * 60e3) return usage;
  const start = periodStart();
  const query = `query($acct: string!, $from: Date!, $to: Date!) { viewer { accounts(filter: { accountTag: $acct }) {
      callsTurnUsageAdaptiveGroups(filter: { date_geq: $from, date_leq: $to }, limit: 1) { sum { egressBytes } } } } }`;
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST', headers: { Authorization: `Bearer ${CF_ANALYTICS}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { acct: CF_ACCOUNT, from: isoDay(start), to: isoDay(new Date()) } }),
    });
    const j = await r.json();
    if (j.errors && j.errors.length) {
      let why = j.errors[0].message;
      try { // diagnose: is the token itself valid?
        const v = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { Authorization: `Bearer ${CF_ANALYTICS}` } }).then((x) => x.json());
        why += ` | token check: ${v.success ? 'token valid (' + (v.result && v.result.status) + ')' : 'token INVALID: ' + ((v.errors || [])[0] || {}).message}` + ` | token length ${CF_ANALYTICS.length}`;
      } catch {}
      throw new Error(why);
    }
    const groups = j.data.viewer.accounts[0].callsTurnUsageAdaptiveGroups;
    const bytes = groups.reduce((a, g) => a + (g.sum.egressBytes || 0), 0);
    const prev = usage.gb;
    usage = { gb: bytes / 1e9, checkedAt: Date.now(), periodStart: isoDay(start), error: null };
    if (usage.gb >= STOP_GB && (prev === null || prev < STOP_GB)) { cfCache.until = 0; announce(); }
    else if (usage.gb >= WARN_GB && (prev === null || prev < WARN_GB)) announce();
  } catch (e) { usage.error = e.message; usage.checkedAt = Date.now(); console.error('usage check failed:', e.message); }
  return usage;
}
const relayBlocked = () => usage.gb !== null && usage.gb >= STOP_GB;
function usageNotice() {
  if (usage.gb === null) return null;
  const gb = Math.round(usage.gb);
  if (usage.gb >= STOP_GB) return `⚠️ Video-call relay switched off: ${gb} GB used this month (limit ${STOP_GB} GB) so Cloudflare never charges you. It turns back on automatically next billing period. Calls may not connect on some networks until then.`;
  if (usage.gb >= WARN_GB) return `⚠️ Heads-up: video-call relay has used ${gb} GB of the free 1,000 GB this month. It will switch off at ${STOP_GB} GB so you are never charged. Tip: Netflix/Prime via the extension uses far less than screen sharing.`;
  return null;
}
function usageReport() {
  if (!CF_ID || !CF_TOKEN) return '📊 Relay data: relay not configured.';
  if (!CF_ACCOUNT || !CF_ANALYTICS) return '📊 Data tracking is not switched on yet (the usage-reader key is missing on the server).';
  if (usage.gb === null) return '📊 Data usage: could not read it from Cloudflare yet' + (usage.error ? ` (${usage.error})` : '') + '.';
  const gb = usage.gb, fmt = gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb.toFixed(2)} GB`;
  const pct = Math.min(100, (gb / 1000) * 100);
  const bar = '▓'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
  const since = new Date(usage.periodStart + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `📊 Relay data since ${since}: ${fmt} of 1,000 GB free ${bar} ${pct.toFixed(1)}% · auto-off at ${STOP_GB} GB` + (relayBlocked() ? ' · RELAY OFF' : '');
}
// While people are in a call, post the usage to the chat every 30 minutes
setInterval(async () => {
  const active = [...rooms.values()].filter((r) => [...r.clients.values()].some((c) => c.inCall));
  if (!active.length || !CF_ACCOUNT || !CF_ANALYTICS) return;
  await refreshUsage(true);
  for (const r of active) system(r, usageReport());
}, 30 * 60e3).unref?.();

function announce() { const n = usageNotice(); if (n) for (const room of rooms.values()) if (room.clients.size) system(room, n); }
setInterval(() => refreshUsage(), 10 * 60e3).unref?.();
refreshUsage();

async function getIceServers() {
  if (!CF_ID || !CF_TOKEN) return [...STUN, ...STATIC_TURN];
  await refreshUsage();
  if (relayBlocked()) return [...STUN];
  if (cfCache.servers && Date.now() < cfCache.until) return cfCache.servers;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${CF_ID}/credentials/generate-ice-servers`, {
      method: 'POST', headers: { Authorization: `Bearer ${CF_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: 4 * 3600 }),
    });
    if (!r.ok) throw new Error('Cloudflare TURN HTTP ' + r.status);
    const j = await r.json();
    const list = (Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers]).map((s) => ({
      ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)), // port 53 is often blocked
    }));
    cfCache = { servers: [...STUN, ...list, ...STATIC_TURN], until: Date.now() + 2 * 3600e3, error: null };
    return cfCache.servers;
  } catch (e) {
    console.error('TURN credentials failed:', e.message);
    cfCache.error = e.message;
    return [...STUN, ...STATIC_TURN];
  }
}

const rooms = new Map();
const now = () => Date.now();
const newId = (n = 8) => crypto.randomBytes(n).toString('base64url').replace(/[-_]/g, 'x').slice(0, n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function makeRoom({ url = '', hostOnly = false, kind = 'web' } = {}) {
  let id;
  do { id = newId(8); } while (rooms.has(id));
  const room = {
    id, kind, url: String(url), hostOnly: !!hostOnly, hostId: null,
    state: { playing: false, time: 0, at: now(), by: null },
    clients: new Map(), history: [], emptySince: now(), screens: new Map(),
  };
  rooms.set(id, room);
  return room;
}

const pub = (c, room) => ({ id: c.id, name: c.name, avatar: c.avatar, host: c.id === room.hostId, inCall: c.inCall, callOnly: c.callOnly, owner: c.owner || null });
const userList = (room) => [...room.clients.values()].map((c) => pub(c, room));

function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ ...msg, now: now() })); }
function broadcast(room, msg, exceptWs) { for (const c of room.clients.values()) if (c.ws !== exceptWs) send(c.ws, msg); }
function pushHistory(room, msg) { room.history.push(msg); if (room.history.length > 100) room.history.shift(); }
function system(room, text) { const m = { t: 'system', text, ts: now() }; pushHistory(room, m); broadcast(room, m); }
const users = (room) => broadcast(room, { t: 'users', users: userList(room), hostId: room.hostId });

async function sendJoined(client, room, resumed) {
  const iceServers = await getIceServers();
  if (client.room !== room) return false;
  send(client.ws, {
    t: 'joined', resumed, resume: client.secret, room: room.id, kind: room.kind, you: client.id, hostId: room.hostId, hostOnly: room.hostOnly,
    url: room.url, state: room.state, users: userList(room), history: resumed ? [] : room.history, iceServers,
    screens: [...room.screens.entries()].map(([from, streamId]) => ({ from, streamId })),
  });
  return true;
}

async function joinRoom(client, room) {
  client.room = room;
  room.clients.set(client.id, client);
  room.emptySince = null;
  if (!room.hostId && !client.callOnly) room.hostId = client.id;
  if (!(await sendJoined(client, room, false))) return;
  if (!client.callOnly) system(room, `${client.name} joined the party`);
  const notice = usageNotice();
  if (notice && !client.callOnly) send(client.ws, { t: 'system', text: notice, ts: now() });
  users(room);
}

function leaveCall(client) {
  const room = client.room;
  if (!room || !client.inCall) return;
  client.inCall = false;
  room.screens.delete(client.id);
  for (const c of room.clients.values()) if (c.inCall) send(c.ws, { t: 'call-gone', id: client.id });
}

function leaveRoom(client) {
  const room = client.room;
  if (!room) return;
  leaveCall(client);
  room.clients.delete(client.id);
  client.room = null;
  if (room.hostId === client.id) {
    const next = [...room.clients.values()].find((c) => !c.callOnly);
    room.hostId = next ? next.id : null;
  }
  if (room.clients.size === 0) { room.emptySince = now(); return; }
  if (!client.callOnly) system(room, `${client.name} left the party`);
  users(room);
}

setInterval(() => {
  for (const [id, r] of rooms) if (r.emptySince && now() - r.emptySince > 60 * 60e3) rooms.delete(id);
}, 60e3);

// ---------------- HTTP ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.zip': 'application/zip', '.json': 'application/json' };
function serveFile(res, file, status = 200) {
  fs.readFile(path.join(PUBLIC, file), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(status, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
}
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0d12;color:#eee;font:16px system-ui,sans-serif}.card{max-width:460px;padding:32px;border-radius:18px;background:#181822;text-align:center}
h1{margin:6px 0 8px;font-size:26px}.logo{font-size:44px}p{color:#aab;line-height:1.5}a.btn{display:inline-block;margin-top:12px;padding:12px 22px;border-radius:10px;background:#7c5cff;color:#fff;text-decoration:none;font-weight:600}</style></head><body><div class="card">${body}</div></body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  if (p === '/' ) return serveFile(res, 'index.html');
  if (p === '/health') { res.writeHead(200); return res.end('ok'); }
  if (p === '/turn-status') {
    return refreshUsage(true).then(getIceServers).then((list) => {
      const relay = list.some((s) => [].concat(s.urls).some((u) => /^turns?:/.test(u)));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ relayConfigured: relay, cloudflareKeySet: !!(CF_ID && CF_TOKEN), error: cfCache.error,
        usageGuard: !!(CF_ACCOUNT && CF_ANALYTICS), usedGB: usage.gb === null ? null : +usage.gb.toFixed(3), periodStart: usage.periodStart,
        warnAtGB: WARN_GB, stopAtGB: STOP_GB, relayBlocked: relayBlocked(), usageError: usage.error }));
    });
  }
  if (p === '/new') {
    const r = makeRoom({ kind: 'web' });
    res.writeHead(302, { location: `/r/${r.id}` });
    return res.end();
  }
  let m = p.match(/^\/r\/(\w{4,32})$/);
  if (m) return rooms.has(m[1]) ? serveFile(res, 'room.html') :
    (res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }), res.end(page('Room not found', `<div class="logo">🛋️</div><h1>Room not found</h1><p>This room has closed.</p><a class="btn" href="/new">Create a new room</a>`)));
  if (p === '/version.json' || p === '/SyncParty.zip') return serveFile(res, p.slice(1));
  m = p.match(/^\/stickers\/([a-z0-9]+\.png)$/);
  if (m) return serveFile(res, 'stickers/' + m[1]);
  m = p.match(/^\/static\/([\w.-]+)$/);
  if (m) return serveFile(res, m[1]);

  // Invite link for extension parties: sends friends to the same video page.
  m = p.match(/^\/join\/(\w{4,32})$/);
  if (m) {
    const room = rooms.get(m[1]);
    res.writeHead(room ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    if (!room) return res.end(page('Party not found', `<div class="logo">🎬</div><h1>Party not found</h1><p>This party has ended or the link is wrong.</p>`));
    if (room.kind === 'web' || !room.url) { res.writeHead(302, { location: `/r/${room.id}` }); return res.end(); }
    let target;
    try { target = new URL(room.url); target.searchParams.set('syncparty', room.id); } catch { return res.end('Bad party URL'); }
    const href = target.toString();
    return res.end(page('Join SyncParty', `<div class="logo">🍿</div><h1>You're invited to a watch party</h1>
<p>Install the <b>SyncParty</b> extension and sign in to the site, then press join.</p>
<a class="btn" href="${esc(href)}">Join the party</a><p style="font-size:13px">Redirecting in 3 seconds…</p>
<script>setTimeout(()=>location.href=${JSON.stringify(href)},3000)</script>`));
  }
  res.writeHead(404); res.end('Not found');
});

// ---------------- WebSocket ----------------
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  let client = { id: newId(10), secret: newId(16), ws, name: 'Guest', avatar: '🙂', room: null, lastChat: 0, inCall: false, callOnly: false };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const room = client.room;
    const setProfile = () => {
      client.name = String(msg.name || 'Guest').slice(0, 24);
      client.avatar = String(msg.avatar || '🙂').slice(0, 8);
      client.callOnly = !!msg.callOnly;
      client.owner = msg.owner ? String(msg.owner).slice(0, 16) : null; // links a call window to its extension user
    };

    switch (msg.t) {
      case 'ping': return send(ws, { t: 'pong' });

      // A browser whose internet dropped for a few seconds takes its old seat back,
      // so the video call (which keeps flowing peer-to-peer) isn't torn down.
      case 'resume': {
        let found = null;
        for (const r of rooms.values()) { const c = r.clients.get(String(msg.id)); if (c && c.secret === msg.secret) { found = c; break; } }
        if (!found) return send(ws, { t: 'error', code: 'no_resume' });
        clearTimeout(found.grace); found.grace = null;
        if (found.ws && found.ws !== ws) { try { found.ws.terminate(); } catch {} }
        if (client.room) leaveRoom(client);
        client = found; client.ws = ws;
        return sendJoined(client, client.room, true);
      }

      case 'create': {
        if (room) leaveRoom(client);
        setProfile();
        const r = makeRoom({ url: msg.url, hostOnly: msg.hostOnly, kind: msg.kind === 'web' ? 'web' : 'ext' });
        if (msg.state) r.state = { playing: !!msg.state.playing, time: +msg.state.time || 0, at: now(), by: client.id };
        return joinRoom(client, r);
      }
      case 'join': {
        const r = rooms.get(String(msg.room || ''));
        if (!r) return send(ws, { t: 'error', code: 'no_room', msg: 'That party no longer exists.' });
        if (room) leaveRoom(client);
        setProfile();
        return joinRoom(client, r);
      }
      case 'leave': return leaveRoom(client);

      case 'profile': {
        client.name = String(msg.name || client.name).slice(0, 24);
        client.avatar = String(msg.avatar || client.avatar).slice(0, 8);
        if (room) users(room);
        return;
      }

      // ---- playback sync ----
      case 'state': {
        if (!room) return;
        if (room.hostOnly && client.id !== room.hostId) return send(ws, { t: 'state', ...room.state, rejected: true });
        const prev = room.state;
        room.state = { playing: !!msg.playing, time: Math.max(0, +msg.time || 0), at: now(), by: client.id };
        broadcast(room, { t: 'state', ...room.state, name: client.name }, ws);
        if (msg.reason === 'seek') system(room, `${client.name} jumped to ${fmt(room.state.time)}`);
        else if (prev.playing !== room.state.playing) system(room, `${client.name} ${room.state.playing ? 'played' : 'paused'} the video`);
        return;
      }
      case 'media': { // web room: change what everyone watches / host changed episode
        if (!room) return;
        if (room.hostOnly && client.id !== room.hostId) return;
        room.url = String(msg.url || '').slice(0, 2000);
        room.state = { playing: false, time: 0, at: now(), by: client.id };
        broadcast(room, { t: 'media', url: room.url, state: room.state, name: client.name }, ws);
        system(room, room.url ? `${client.name} changed the video` : `${client.name} cleared the video`);
        return;
      }
      case 'hostOnly': {
        if (!room || client.id !== room.hostId) return;
        room.hostOnly = !!msg.on;
        broadcast(room, { t: 'hostOnly', on: room.hostOnly });
        system(room, room.hostOnly ? 'Only the host can control playback now' : 'Everyone can control playback now');
        return;
      }

      // ---- chat & reactions ----
      case 'usage': {
        return refreshUsage(true).then(() => send(ws, { t: 'system', text: usageReport(), ts: now(), usage: { gb: usage.gb, stopAt: STOP_GB } }));
      }
      case 'chat': {
        if (!room) return;
        const text = String(msg.text || '').trim().slice(0, 500);
        if (/^\/(data|usage)$/i.test(text)) return refreshUsage(true).then(() => send(ws, { t: 'system', text: usageReport(), ts: now() }));
        if (!text || now() - client.lastChat < 250) return;
        client.lastChat = now();
        const out = { t: 'chat', id: newId(6), user: { id: client.id, name: client.name, avatar: client.avatar }, text, ts: now() };
        pushHistory(room, out);
        return broadcast(room, out);
      }
      case 'react': {
        if (!room || now() - (client.lastReact || 0) < 200) return;
        client.lastReact = now();
        const emoji = String(msg.emoji || '').slice(0, 20);
        if (emoji) broadcast(room, { t: 'react', emoji, x: Math.random(), user: { id: client.id, name: client.name } });
        return;
      }
      case 'typing': { if (room) broadcast(room, { t: 'typing', user: { id: client.id, name: client.name } }, ws); return; }

      // ---- video call signaling (mesh WebRTC) ----
      case 'call-join': {
        if (!room || client.inCall) return;
        client.inCall = true;
        const peers = [...room.clients.values()].filter((c) => c.inCall && c !== client).map((c) => pub(c, room));
        send(ws, { t: 'call-peers', peers });
        for (const c of room.clients.values()) if (c.inCall && c !== client) send(c.ws, { t: 'call-peer', peer: pub(client, room) });
        users(room);
        return;
      }
      case 'call-leave': { leaveCall(client); if (room) users(room); return; }
      case 'rtc': {
        if (!room) return;
        const target = room.clients.get(String(msg.to));
        if (target && target.inCall && client.inCall) send(target.ws, { t: 'rtc', from: client.id, data: msg.data });
        return;
      }
      case 'screen': {
        if (!room || !client.inCall) return;
        if (msg.on) room.screens.set(client.id, String(msg.streamId)); else room.screens.delete(client.id);
        broadcast(room, { t: 'screen', from: client.id, name: client.name, on: !!msg.on, streamId: msg.streamId }, ws);
        if (msg.on) system(room, `${client.name} is sharing their screen`);
        return;
      }
      case 'media-state': { // mic/cam on-off indicators
        if (room) broadcast(room, { t: 'media-state', from: client.id, mic: !!msg.mic, cam: !!msg.cam }, ws);
        return;
      }
    }
  });

  ws.on('close', () => {
    if (client.ws !== ws) return; // this seat was already taken over by a resumed connection
    if (!client.room) return;
    client.ws = null;
    clearTimeout(client.grace);
    client.grace = setTimeout(() => { if (!client.ws) leaveRoom(client); }, 25000); // 25 s to come back
  });
});

function fmt(s) {
  s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
}

setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 30e3);

server.listen(PORT, () => console.log(`SyncParty server on http://localhost:${PORT}`));
