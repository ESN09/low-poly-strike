'use strict';
// Essai automatique du serveur de salles : node test_serveur.js  (Node 22 ou plus : WebSocket integre)
const { spawn } = require('child_process');
const path = require('path');
const PORT = 8933;
let echecs = 0;
const v = (nom, ok, d = '') => { console.log(ok ? 'OK   ' : 'ECHEC', nom, d); if (!ok) echecs++; };
const att = (ms) => new Promise((r) => setTimeout(r, ms));

function ouvrir() {
  return new Promise((ok, ko) => {
    const w = new WebSocket(`ws://localhost:${PORT}`);
    w.binaryType = 'arraybuffer';
    w.recus = [];
    w.onmessage = (e) => w.recus.push(typeof e.data === 'string' ? JSON.parse(e.data) : new Uint8Array(e.data));
    w.dire = (o) => w.send(JSON.stringify(o));
    w.lire = async (t) => {
      for (let i = 0; i < 100; i++) {
        const k = w.recus.findIndex((m) => (t === 'bin' ? m instanceof Uint8Array : m.t === t));
        if (k >= 0) return w.recus.splice(k, 1)[0];
        await att(10);
      }
      return null;
    };
    w.onopen = () => ok(w);
    w.onerror = ko;
  });
}

(async () => {
  const p = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, PORT, ICE: '[]', URL_PUBLIQUE: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => p.stdout.once('data', r));
  try {
    const h = await ouvrir();
    h.dire({ t: 'creer', nom: 'Hôte', publique: true, version: 1 });
    const s = await h.lire('cree');
    v('creation de salle', s && /^[A-Z0-9]{5}$/.test(s.code) && s.id === 1, s && s.code + ' ' + s.lien);
    const a = await ouvrir();
    a.dire({ t: 'liste' });
    const L = await a.lire('liste');
    v('salle publique listee', L.salles.length === 1 && L.salles[0].code === s.code);
    a.dire({ t: 'rejoindre', code: 'ZZZZZ', version: 1 });
    v('code inconnu refuse', (await a.lire('erreur'))?.code === 'introuvable');
    a.dire({ t: 'rejoindre', code: s.code, version: 2 });
    v('autre version refusee', !!(await a.lire('erreur')));
    a.dire({ t: 'rejoindre', code: s.code.toLowerCase(), version: 1 });
    const ra = await a.lire('rejoint');
    v('rejoindre', ra && ra.id === 2 && (await h.lire('arrive'))?.id === 2);
    const b = await ouvrir();
    b.dire({ t: 'rejoindre', code: s.code, version: 1 });
    const rb = await b.lire('rejoint');
    a.dire({ t: 'signal', a: 1, d: { x: 5 } });
    const sg = await h.lire('signal');
    v('signal vers l hote', sg && sg.de === 2 && sg.d.x === 5);
    a.dire({ t: 'signal', a: 3, d: { x: 6 } });
    await att(80);
    v('pas de signal entre invites', !b.recus.some((m) => m.t === 'signal'));
    h.send(new Uint8Array([0, 9, 8, 7]));
    const da = await a.lire('bin'), db = await b.lire('bin');
    v('relais a tous', da && db && da[0] === 1 && da[3] === 7);
    b.send(new Uint8Array([2, 42]));
    const dh = await h.lire('bin');
    v('relais vers l hote seulement', dh && dh[0] === 3 && dh[1] === 42 && !a.recus.some((m) => m instanceof Uint8Array));
    h.send(new Uint8Array(40000).fill(3));
    const gros = await b.lire('bin');
    v('gros message', gros && gros.length === 40000);
    b.dire({ t: 'infos', publique: false });
    b.dire({ t: 'expulser', id: 2 });
    await att(80);
    v('un invite ne peut rien regler', !a.recus.some((m) => m.t === 'fermee'));
    for (const x of ['null', '[]', '{', '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":5}']) b.send(x);
    a.close();
    v('coupure signalee', (await h.lire('coupe'))?.id === 2);
    const a2 = await ouvrir();
    a2.dire({ t: 'rejoindre', code: s.code, version: 1, jeton: ra.jeton });
    const r2 = await a2.lire('rejoint');
    v('reconnexion avec la meme place', r2 && r2.id === 2 && r2.retour === true);
    const tous = [];
    for (let i = 0; i < 6; i++) { const c = await ouvrir(); c.dire({ t: 'rejoindre', code: s.code, version: 1 }); tous.push(c); }
    const n = (await Promise.all(tous.map((c) => c.lire('rejoint')))).filter(Boolean).length;
    v('8 joueurs au plus', n === 5 && !!tous[5].recus.find((m) => m.t === 'erreur'), `${n} entres`);
    h.dire({ t: 'expulser', id: 3 });
    v('expulsion', !!(await b.lire('fermee')));
    const e = await (await fetch(`http://localhost:${PORT}/r/${s.code}`)).text();
    v('page d invitation', e.includes(s.code) && !e.includes('plus ouverte'));
    h.dire({ t: 'quitter' });
    v('fin de salle annoncee', !!(await a2.lire('fermee')));
    const et = await (await fetch(`http://localhost:${PORT}/etat`)).json();
    v('salle supprimee', et.salles === 0);
    const f = await ouvrir();
    f.send(new Uint8Array(70000));
    await att(150);
    v('message trop gros : coupe', f.readyState >= 2);
    v('serveur toujours debout', p.exitCode === null && rb.id === 3);
  } catch (e) { v('deroulement', false, e.stack || e); }
  p.kill();
  console.log(`FIN : ${echecs} echec(s)`);
  process.exit(echecs);
})();
