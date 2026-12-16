'use strict';
/*
 * Serveur de salles de « Bismillah c'est les ténèbres ».
 * Il met les joueurs en relation (codes de salle, échange WebRTC) et relaie les données
 * seulement quand la connexion directe entre deux joueurs est impossible.
 * Aucune dépendance : il suffit de Node 18 ou plus.  Lancement : node server.js
 *
 * Réglages par variables d'environnement :
 *   PORT          port d'écoute (8910)
 *   URL_PUBLIQUE  adresse affichée dans les liens, ex. https://mon-serveur.exemple
 *   TELECHARGEMENT  adresse du zip du jeu, pour le bouton de la page d'accueil
 *   ICE           serveurs STUN/TURN en JSON ; « [] » pour n'en utiliser aucun
 */
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = Number(process.env.PORT) || 8910;
const ICE = process.env.ICE !== undefined ? JSON.parse(process.env.ICE || '[]') : [{ urls: ['stun:stun.l.google.com:19302'] }];
const TELECHARGEMENT = process.env.TELECHARGEMENT || 'https://github.com/ESN09/low-poly-strike/releases/latest/download/Bismillah.zip';
const MAX_JOUEURS = 8;
const MAX_SALLES = 500;
const MAX_CLIENTS = 2000;
const MAX_TRAME = 64 * 1024;
const GRACE = 45000;               // temps laissé pour revenir après une coupure
const DEBIT = 700;                 // messages par seconde et par joueur
const ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789';

const salles = new Map();          // code -> salle
const clients = new Set();

const texte = (v, n) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const entier = (v, a, b) => Math.min(b, Math.max(a, Math.trunc(Number(v)) || 0));

function nouveauCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += ALPHABET[crypto.randomInt(ALPHABET.length)];
    if (!salles.has(c)) return c;
  }
}

function ipLocale() {
  const L = [];
  for (const n of Object.values(os.networkInterfaces())) for (const a of n) if (a.family === 'IPv4' && !a.internal) L.push(a.address);
  return L.find((a) => a.startsWith('192.168.')) || L.find((a) => a.startsWith('10.')) || L[0] || 'localhost';
}

function adresse(req) {
  if (process.env.URL_PUBLIQUE) return process.env.URL_PUBLIQUE.replace(/\/+$/, '');
  const hote = /^[\w.\-:[\]]+$/.test(req.headers.host || '') ? req.headers.host : 'localhost:' + PORT;
  if (/^(localhost|127\.|\[::1\])/.test(hote)) return `http://${ipLocale()}:${PORT}`;
  return `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${hote}`;
}

// ------------------------------------------------------------ WebSocket (RFC 6455)

class Client {
  constructor(sock, base) {
    this.sock = sock;
    this.base = base;
    this.tampon = Buffer.alloc(0);
    this.morceaux = [];
    this.genre = 0;
    this.salle = null;
    this.id = 0;
    this.vu = Date.now();
    this.jetons = DEBIT;
    this.t = Date.now();
    this.ouvert = true;
  }

  trame(op, d) {
    if (!this.ouvert) return;
    const n = d.length;
    const e = n < 126 ? Buffer.alloc(2) : n < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
    e[0] = 0x80 | op;
    if (n < 126) e[1] = n;
    else if (n < 65536) { e[1] = 126; e.writeUInt16BE(n, 2); } else { e[1] = 127; e.writeBigUInt64BE(BigInt(n), 2); }
    if (this.sock.writableLength > 1 << 20) return;      // joueur trop lent : on saute
    this.sock.write(Buffer.concat([e, d]));
  }

  json(o) { this.trame(1, Buffer.from(JSON.stringify(o))); }

  fermer(code = 1000) {
    if (!this.ouvert) return;
    const b = Buffer.alloc(2);
    b.writeUInt16BE(code);
    this.trame(8, b);
    this.ouvert = false;
    this.sock.end();
    setTimeout(() => this.sock.destroy(), 1000).unref();
  }

  debit() {
    const m = Date.now();
    this.jetons = Math.min(DEBIT, this.jetons + ((m - this.t) / 1000) * DEBIT);
    this.t = m;
    this.jetons -= 1;
    return this.jetons >= 0;
  }

  lire(d) {
    this.vu = Date.now();
    this.tampon = this.tampon.length ? Buffer.concat([this.tampon, d]) : d;
    for (;;) {
      const b = this.tampon;
      if (b.length < 2) return;
      const fin = b[0] & 0x80, op = b[0] & 15;
      let n = b[1] & 127, p = 2;
      if (!(b[1] & 128) || (b[0] & 0x70)) return this.fermer(1002);
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); p = 4; } else if (n === 127) {
        if (b.length < 10) return;
        const g = b.readBigUInt64BE(2);
        if (g > BigInt(MAX_TRAME)) return this.fermer(1009);
        n = Number(g); p = 10;
      }
      if (n > MAX_TRAME) return this.fermer(1009);
      if (b.length < p + 4 + n) return;
      const masque = b.subarray(p, p + 4);
      const x = Buffer.from(b.subarray(p + 4, p + 4 + n));
      for (let i = 0; i < n; i++) x[i] ^= masque[i & 3];
      this.tampon = b.subarray(p + 4 + n);
      if (op === 8) return this.fermer(1000);
      if (op === 9) { this.trame(10, x); continue; }
      if (op === 10) continue;
      if (op === 1 || op === 2) { this.genre = op; this.morceaux = [x]; } else if (op === 0 && this.genre) this.morceaux.push(x);
      else return this.fermer(1002);
      if (this.morceaux.reduce((s, m) => s + m.length, 0) > MAX_TRAME) return this.fermer(1009);
      if (!fin) continue;
      const tout = this.morceaux.length === 1 ? this.morceaux[0] : Buffer.concat(this.morceaux);
      const g = this.genre;
      this.genre = 0;
      this.morceaux = [];
      if (!this.debit()) continue;
      if (g === 2) relayer(this, tout);
      else {
        let m = null;
        try { m = JSON.parse(tout.toString('utf8')); } catch { /* message illisible */ }
        if (m && typeof m === 'object' && !Array.isArray(m)) recevoir(this, m);
      }
      if (!this.ouvert) return;
    }
  }
}

// ------------------------------------------------------------ salles

const hoteDe = (s) => s.places.get(1);
const client = (s, id) => { const p = s.places.get(id); return p && p.client; };

function entrer(c, s, id, jeton) {
  c.salle = s;
  c.id = id;
  const p = s.places.get(id) || { jeton };
  if (p.client && p.client !== c) { p.client.salle = null; p.client.fermer(4000); }
  p.client = c;
  p.parti = 0;
  s.places.set(id, p);
}

function fermerSalle(s, raison) {
  for (const p of s.places.values()) {
    if (!p.client) continue;
    p.client.json({ t: 'fermee', m: raison });
    p.client.salle = null;
  }
  salles.delete(s.code);
}

function retirer(s, id, raison) {
  const p = s.places.get(id);
  if (!p) return;
  if (id === 1) return fermerSalle(s, raison || "L'hôte a fermé la salle");
  s.places.delete(id);
  if (p.client) { p.client.salle = null; p.client.json({ t: 'fermee', m: raison || 'Tu as quitté la salle' }); }
  const h = client(s, 1);
  if (h) h.json({ t: 'parti', id });
}

const ACTIONS = {
  creer(c, m) {
    if (c.salle) return;
    if (salles.size >= MAX_SALLES) return c.json({ t: 'erreur', m: 'Le serveur est plein, réessaie plus tard' });
    const s = { code: nouveauCode(), places: new Map(), version: entier(m.version, 0, 9999), publique: !!m.publique, infos: { nom: texte(m.nom, 16), joueurs: 1, mode: 0, carte: 0, en_cours: false } };
    salles.set(s.code, s);
    const jeton = crypto.randomBytes(12).toString('hex');
    entrer(c, s, 1, jeton);
    c.json({ t: 'cree', code: s.code, id: 1, jeton, ice: ICE, lien: `${c.base}/r/${s.code}` });
  },

  rejoindre(c, m) {
    if (c.salle) return;
    const s = salles.get(texte(m.code, 8).toUpperCase());
    if (!s) return c.json({ t: 'erreur', code: 'introuvable', m: 'Aucune salle avec ce code' });
    if (s.version !== entier(m.version, 0, 9999)) return c.json({ t: 'erreur', m: "Cette salle utilise une autre version du jeu" });
    const jeton = texte(m.jeton, 40);
    let id = 0, retour = false;
    if (jeton) for (const [i, p] of s.places) if (p.jeton === jeton) { id = i; retour = true; }
    if (!id) {
      if (s.places.size >= MAX_JOUEURS) return c.json({ t: 'erreur', m: 'Cette salle est complète' });
      id = 2;
      while (s.places.has(id)) id++;
    }
    const j = retour ? jeton : crypto.randomBytes(12).toString('hex');
    entrer(c, s, id, j);
    c.json({ t: id === 1 ? 'cree' : 'rejoint', code: s.code, id, jeton: j, ice: ICE, retour, lien: `${c.base}/r/${s.code}` });
    const h = client(s, 1);
    if (id !== 1 && h) h.json({ t: 'arrive', id });
  },

  liste(c) {
    const L = [];
    for (const s of salles.values()) {
      if (s.publique && client(s, 1) && s.places.size < MAX_JOUEURS) L.push({ code: s.code, version: s.version, ...s.infos });
      if (L.length >= 40) break;
    }
    c.json({ t: 'liste', salles: L });
  },

  infos(c, m) {
    const s = c.salle;
    if (!s || c.id !== 1) return;
    s.publique = !!m.publique;
    s.infos = { nom: texte(m.nom, 16), joueurs: entier(m.joueurs, 1, 8), mode: entier(m.mode, 0, 3), carte: entier(m.carte, 0, 7), en_cours: !!m.en_cours };
  },

  signal(c, m) {
    const s = c.salle;
    if (!s || (c.id !== 1 && m.a !== 1)) return;         // on ne parle qu'à l'hôte, ou depuis lui
    const d = client(s, entier(m.a, 0, 99));
    if (d) d.json({ t: 'signal', de: c.id, d: m.d });
  },

  expulser(c, m) {
    if (c.salle && c.id === 1 && entier(m.id, 0, 99) > 1) retirer(c.salle, entier(m.id, 0, 99), "L'hôte t'a retiré de la salle");
  },

  quitter(c) {
    if (c.salle) retirer(c.salle, c.id);
  },
};

function recevoir(c, m) {
  if (typeof m.t === 'string' && Object.hasOwn(ACTIONS, m.t)) ACTIONS[m.t](c, m);
}

// Secours quand la connexion directe échoue : [destinataire][données] ; 0 = tout le monde.
function relayer(c, d) {
  const s = c.salle;
  if (!s || d.length < 2) return;
  const a = d[0];
  d[0] = c.id;
  if (c.id !== 1) { const h = client(s, 1); if (h) h.trame(2, d); return; }
  if (a) { const x = client(s, a); if (x) x.trame(2, d); return; }
  for (const [id, p] of s.places) if (id !== 1 && p.client) p.client.trame(2, d);
}

function partir(c) {
  if (!clients.delete(c)) return;
  c.ouvert = false;
  const s = c.salle;
  if (!s) return;
  const p = s.places.get(c.id);
  if (!p || p.client !== c) return;
  p.client = null;
  p.parti = Date.now();
  if (c.id !== 1) { const h = client(s, 1); if (h) h.json({ t: 'coupe', id: c.id }); }
}

setInterval(() => {
  const m = Date.now();
  for (const c of clients) {
    if (m - c.vu > 80000) { c.sock.destroy(); partir(c); } else c.trame(9, Buffer.alloc(0));
  }
  for (const s of [...salles.values()]) {
    if (hoteDe(s).parti && m - hoteDe(s).parti > GRACE) { fermerSalle(s, "L'hôte a perdu la connexion"); continue; }
    for (const [id, p] of [...s.places]) if (p.parti && m - p.parti > GRACE) retirer(s, id);
  }
}, 10000).unref();

// ------------------------------------------------------------ pages

// Page d'accueil et ses images, lues une fois au démarrage : seuls ces fichiers sont servis.
const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.ttf': 'font/ttf' };
const fichiers = new Map();
try {
  for (const n of fs.readdirSync(path.join(__dirname, 'public'))) {
    const type = TYPES[path.extname(n)];
    if (type) fichiers.set(n === 'index.html' ? '/' : n === 'jouer.html' ? '/jouer' : '/' + n, { type, d: fs.readFileSync(path.join(__dirname, 'public', n)) });
  }
} catch { /* sans dossier public, la page simple suffit */ }

// Version navigateur (dossier public/jeu) : fichiers déjà compressés, en morceaux, lus sur le disque à la demande.
const JEU = path.join(__dirname, 'public', 'jeu');
let jeu = {};
try { jeu = JSON.parse(fs.readFileSync(path.join(JEU, 'liste.json'), 'utf8')); } catch { /* version navigateur absente */ }
const TYPES_JEU = { '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.pck': 'application/octet-stream' };
// Exigés par les navigateurs pour que le jeu puisse utiliser plusieurs cœurs
const ISOLE = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'same-origin' };

function servirJeu(req, res, nom) {
  const f = Object.hasOwn(jeu, nom) ? jeu[nom] : null;
  if (!f) { res.writeHead(404); return res.end(); }
  const marque = `"${f.marque}"`;
  const e = { ...ISOLE, 'content-type': TYPES_JEU[path.extname(nom)] || 'application/octet-stream', 'x-content-type-options': 'nosniff', etag: marque, 'cache-control': 'public, no-cache, no-transform', vary: 'accept-encoding' };
  if (String(req.headers['if-none-match'] || '').includes(f.marque)) { res.writeHead(304, e); return res.end(); }
  const br = /\bbr\b/.test(req.headers['accept-encoding'] || '');
  if (br) { e['content-encoding'] = 'br'; e['content-length'] = f.taille; } else e['content-length'] = f.brut;
  res.writeHead(200, e);
  if (req.method === 'HEAD') return res.end();
  let sortie = res;
  if (!br) { sortie = zlib.createBrotliDecompress(); sortie.on('error', () => res.destroy()); sortie.pipe(res); }
  let flux = null;
  res.on('close', () => { if (flux) flux.destroy(); if (sortie !== res) sortie.destroy(); });
  const suite = (i) => {
    if (res.destroyed) return;
    if (i >= f.morceaux) return sortie.end();
    flux = fs.createReadStream(path.join(JEU, `${nom}.br${i}`));
    flux.on('error', () => res.destroy());
    flux.on('end', () => suite(i + 1));
    flux.pipe(sortie, { end: false });
  };
  suite(0);
}

const page = (titre, corps) => `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${titre}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0f17;color:#e9edf3;font:18px/1.6 system-ui,sans-serif}main{max-width:34rem;padding:2rem;text-align:center}h1{font-size:1.5rem;color:#edc26b}b.code{display:block;font-size:3.4rem;letter-spacing:.2em;margin:.4em 0;user-select:all}p{color:#b9c2cf}p.p{font-size:.9rem}a.b{display:inline-block;padding:.6em 1.3em;border-radius:8px;background:#edc26b;color:#191204;font-size:1.25rem;font-weight:600;text-decoration:none}</style><main>${corps}</main></html>`;

const serveur = http.createServer((req, res) => {
  const rep = (n, type, t) => { res.writeHead(n, { 'content-type': type + '; charset=utf-8', 'x-content-type-options': 'nosniff' }); res.end(t); };
  const u = (req.url || '/').split('?')[0];
  const r = /^\/r\/([A-Za-z0-9]{5})$/.exec(u);
  if (u === '/etat') return rep(200, 'application/json', JSON.stringify({ salles: salles.size, joueurs: clients.size }));
  if (r) {
    const code = r[1].toUpperCase();
    const jouer = Object.keys(jeu).length ? `<p><a class="b" href="/jouer?code=${code}">Rejoindre la partie</a></p>` : '';
    return rep(200, 'text/html', page('Invitation', `<h1>On t'attend dans la partie</h1><b class="code">${code}</b>${salles.has(code) ? jouer + "<p>Le jeu s'ouvre dans ton navigateur, sur un ordinateur.</p>" : `<p>Cette salle n'est plus ouverte.</p>${jouer ? '<p><a class="b" href="/jouer">Jouer quand même</a></p>' : ''}`}<p class="p">Avec la version Windows : choisis « EN LIGNE », puis colle ce lien ou tape ce code.</p>`));
  }
  if (u.startsWith('/jeu/')) return servirJeu(req, res, u.slice(5));
  if (u === '/telecharger') {
    if (!TELECHARGEMENT) return rep(404, 'text/plain', 'Téléchargement bientôt disponible');
    res.writeHead(302, { location: TELECHARGEMENT });
    return res.end();
  }
  const fi = fichiers.get(u);
  if (fi) {
    res.writeHead(200, { ...(u === '/jouer' ? ISOLE : {}), 'content-type': fi.type, 'content-length': fi.d.length, 'cache-control': u === '/' || u === '/jouer' ? 'no-cache' : 'public, max-age=86400', 'x-content-type-options': 'nosniff' });
    return res.end(req.method === 'HEAD' ? undefined : fi.d);
  }
  if (u === '/') return rep(200, 'text/html', page('Serveur de salles', "<h1>Bismillah c'est les ténèbres</h1><p>Le serveur de salles fonctionne.</p>"));
  return rep(404, 'text/plain', 'Page introuvable');
});

serveur.on('upgrade', (req, sock) => {
  const cle = req.headers['sec-websocket-key'];
  if (!cle || clients.size >= MAX_CLIENTS || String(req.headers.upgrade).toLowerCase() !== 'websocket') return sock.destroy();
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '
    + crypto.createHash('sha1').update(cle + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  sock.setNoDelay(true);
  const c = new Client(sock, adresse(req));
  clients.add(c);
  sock.on('data', (d) => { try { c.lire(d); } catch (e) { console.error('Erreur :', e.message); sock.destroy(); } });
  sock.on('close', () => partir(c));
  sock.on('error', () => sock.destroy());
});

serveur.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Le port ${PORT} est déjà utilisé : le serveur tourne sans doute déjà.` : e.message);
  process.exit(1);
});

serveur.listen(PORT, () => {
  console.log('Serveur de salles prêt.');
  console.log(`  Sur ce PC         : ws://localhost:${PORT}`);
  console.log(`  Sur le même réseau : ws://${ipLocale()}:${PORT}`);
  console.log('Laisse cette fenêtre ouverte pendant les parties. Ctrl+C pour arrêter.');
});
