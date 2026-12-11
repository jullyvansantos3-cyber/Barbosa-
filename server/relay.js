#!/usr/bin/env node
// relay.js — Servidor relay OPCIONAL para o QR Code (sem dependências, só Node 16+).
//
// Use quando a TV e o celular NÃO estão na mesma rede, ou para testar no navegador do PC.
// No Android TV o app já tem um servidor local embutido e NÃO precisa deste relay.
//
// Fluxo:  TV  --POST /api/session-->  relay  (devolve um código)
//         TV  --GET  /api/poll/CODE--> (long-poll aguardando)
//         celular abre  /p/CODE  (página phone.html)  e faz  POST /api/send/CODE
//         relay entrega os dados à TV, que salva a lista automaticamente.
//
// Uso:  node server/relay.js            (porta 8787)   |   PORT=3000 node server/relay.js
// Em produção, coloque atrás de HTTPS (Render, Fly.io, Railway, Nginx...). As listas trafegam
// somente pela memória do relay e são apagadas assim que a TV as recebe (ou após 15 minutos).

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = +process.env.PORT || 8787;
const TTL_MS = 15 * 60 * 1000;
const POLL_MS = 25 * 1000;
const MAX_BODY = 64 * 1024;
const PHONE_HTML = path.join(__dirname, '..', 'www', 'phone.html');

const sessions = new Map(); // code -> { created, data, waiter }
const hits = new Map();     // ip -> { n, t } (limite simples de requisições)

const newCode = () => crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 7);

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}
function json(res, status, obj) {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function limited(ip) {
  const now = Date.now();
  const h = hits.get(ip) || { n: 0, t: now };
  if (now - h.t > 60000) { h.n = 0; h.t = now; }
  h.n++; hits.set(ip, h);
  return h.n > 120;
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('payload')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
function clean(d) {
  const s = (v, n = 2000) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const type = d.type === 'xtream' ? 'xtream' : 'm3u';
  return type === 'xtream'
    ? { type, name: s(d.name, 80), server: s(d.server), user: s(d.user, 200), pass: s(d.pass, 200), epgUrl: s(d.epgUrl) }
    : { type, name: s(d.name, 80), url: s(d.url), epgUrl: s(d.epgUrl) };
}
function deliver(code, data) {
  const s = sessions.get(code);
  if (!s) return false;
  if (s.waiter) { const w = s.waiter; s.waiter = null; clearTimeout(w.timer); json(w.res, 200, data); sessions.delete(code); }
  else s.data = data;
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = req.socket.remoteAddress;
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
  if (limited(ip)) return json(res, 429, { error: 'muitas requisições' });

  try {
    if (req.method === 'POST' && url.pathname === '/api/session') {
      const code = newCode();
      sessions.set(code, { created: Date.now(), data: null, waiter: null });
      return json(res, 200, { code });
    }

    let m;
    if (req.method === 'GET' && (m = /^\/api\/poll\/([A-Za-z0-9]+)$/.exec(url.pathname))) {
      const s = sessions.get(m[1]);
      if (!s) return json(res, 404, { error: 'sessão inexistente' });
      if (s.data) { const d = s.data; sessions.delete(m[1]); return json(res, 200, d); }
      if (s.waiter) { clearTimeout(s.waiter.timer); json(s.waiter.res, 204, {}); }
      const timer = setTimeout(() => { s.waiter = null; cors(res); res.writeHead(204); res.end(); }, POLL_MS);
      s.waiter = { res, timer };
      req.on('close', () => { if (s.waiter && s.waiter.res === res) { clearTimeout(timer); s.waiter = null; } });
      return;
    }

    if (req.method === 'POST' && (m = /^\/api\/send\/([A-Za-z0-9]+)$/.exec(url.pathname))) {
      if (!sessions.has(m[1])) return json(res, 404, { error: 'QR Code expirado' });
      const d = clean(JSON.parse((await readBody(req)) || '{}'));
      if ((d.type === 'm3u' && !d.url) || (d.type === 'xtream' && !(d.server && d.user && d.pass))) return json(res, 400, { error: 'dados incompletos' });
      deliver(m[1], d);
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && /^\/p\/[A-Za-z0-9]+$/.test(url.pathname)) {
      cors(res);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return fs.createReadStream(PHONE_HTML).pipe(res);
    }

    if (url.pathname === '/' || url.pathname === '/health') return json(res, 200, { app: 'jullyn-br-relay', ok: true });
    json(res, 404, { error: 'não encontrado' });
  } catch (e) {
    json(res, 400, { error: e.message === 'payload' ? 'payload muito grande' : 'requisição inválida' });
  }
});

// Limpeza de sessões antigas
setInterval(() => {
  const now = Date.now();
  for (const [c, s] of sessions) if (now - s.created > TTL_MS) { if (s.waiter) { clearTimeout(s.waiter.timer); try { s.waiter.res.writeHead(204); s.waiter.res.end(); } catch {} } sessions.delete(c); }
  for (const [ip, h] of hits) if (now - h.t > 120000) hits.delete(ip);
}, 60000).unref();

server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`Jullyn Br relay rodando na porta ${PORT}`);
  ips.forEach((ip) => console.log(`  http://${ip}:${PORT}   <- use esta URL em Configurações > Avançado > Servidor relay`));
});

module.exports = { server };
