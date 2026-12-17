// Cagnotte de Noël — serveur sans dépendance (Node >= 23.4 : node:http + node:sqlite)
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'noel.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  simplify INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY AUTOINCREMENT, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL, pin_hash TEXT, UNIQUE(space_id, name));
-- Administrateur de l'espace : la personne qui l'a créé, et elle seule
CREATE TABLE IF NOT EXISTS space_admins (
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE, PRIMARY KEY (space_id, person_id));
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', amount_cents INTEGER NOT NULL,
  created_by INTEGER NOT NULL REFERENCES people(id),
  locked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'all' CHECK (visibility IN ('all', 'except', 'only')));
-- Qui a avancé l'argent, et combien : la somme fait le prix du cadeau
CREATE TABLE IF NOT EXISTS gift_payers (
  gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  PRIMARY KEY (gift_id, person_id));
-- 'except' : gift_audience = personnes à qui le cadeau est masqué ; 'only' : seules personnes qui le voient
CREATE TABLE IF NOT EXISTS gift_audience (
  gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id), PRIMARY KEY (gift_id, person_id));
CREATE TABLE IF NOT EXISTS gift_recipients (
  gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id), PRIMARY KEY (gift_id, person_id));
CREATE TABLE IF NOT EXISTS gift_participants (
  gift_id INTEGER NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id),
  mode TEXT NOT NULL CHECK (mode IN ('amount', 'percent')), value INTEGER NOT NULL,
  PRIMARY KEY (gift_id, person_id));
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  from_id INTEGER NOT NULL REFERENCES people(id), to_id INTEGER NOT NULL REFERENCES people(id),
  amount_cents INTEGER NOT NULL, recorded_by INTEGER NOT NULL REFERENCES people(id), created_at INTEGER NOT NULL);
`);

// ---------- utilitaires ----------
const rid = (n = 16) => crypto.randomBytes(n).toString('base64url');
const now = () => Date.now();

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${h}`;
}
function checkPin(pin, stored) {
  const [salt, h] = stored.split(':');
  const test = crypto.scryptSync(pin, salt, 32);
  return crypto.timingSafeEqual(test, Buffer.from(h, 'hex'));
}

// Les erreurs portent un code (traduit par l'interface) et d'éventuels paramètres, jamais une phrase.
class HttpError extends Error { constructor(status, code, params) { super(code); this.status = status; this.params = params; } }
const bad = (code, params) => { throw new HttpError(400, code, params); };
const forbidden = (code = 'forbidden') => { throw new HttpError(403, code); };
const notFound = (code = 'not_found') => { throw new HttpError(404, code); };

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const cleanName = (s) => {
  if (typeof s !== 'string') bad('name_invalid');
  const n = s.trim().replace(/\s+/g, ' ');
  if (!n || n.length > 40) bad('name_length');
  return n;
};
const cleanPin = (p) => {
  if (typeof p !== 'string' || !/^\d{4}$/.test(p)) bad('pin_format');
  return p;
};
const cleanCents = (v) => {
  if (!Number.isInteger(v) || v <= 0 || v > 100_000_00) bad('amount_invalid');
  return v;
};

// Anti brute-force des codes : 5 essais, puis blocage croissant
const pinFails = new Map();
function pinGuard(personId) {
  const f = pinFails.get(personId);
  if (f && f.until > now()) throw new HttpError(429, 'too_many_tries', { seconds: Math.ceil((f.until - now()) / 1000) });
}
function pinFailed(personId) {
  const f = pinFails.get(personId) || { count: 0, until: 0 };
  f.count++;
  if (f.count >= 5) f.until = now() + Math.min(60_000 * 2 ** (f.count - 5), 3_600_000);
  pinFails.set(personId, f);
}

// ---------- accès ----------
function getSpace(id) {
  const s = db.prepare('SELECT * FROM spaces WHERE id = ?').get(id);
  if (!s) notFound('space_not_found');
  return s;
}
function sessionPerson(req, spaceId) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const p = db.prepare(`SELECT p.* FROM sessions s JOIN people p ON p.id = s.person_id WHERE s.token = ?`).get(m[1]);
  return p && p.space_id === spaceId ? p : null;
}
function auth(req, spaceId) {
  if (!/^Bearer /.test(req.headers.authorization || '')) throw new HttpError(401, 'not_signed_in');
  const p = sessionPerson(req, spaceId);
  if (!p) throw new HttpError(401, 'session_invalid');
  return p;
}
const isAdmin = (spaceId, personId) => !!db.prepare('SELECT 1 FROM space_admins WHERE space_id = ? AND person_id = ?').get(spaceId, personId);
// Seul le créateur de l'espace, identifié avec son code, administre l'espace.
function adminAuth(req, space) {
  const p = sessionPerson(req, space.id);
  if (!p || !isAdmin(space.id, p.id)) forbidden('organizer_only');
  return p;
}
const peopleOf = (spaceId) => db.prepare('SELECT id, name, pin_hash IS NOT NULL AS claimed FROM people WHERE space_id = ? ORDER BY name COLLATE NOCASE').all(spaceId);

function loadGifts(spaceId) {
  const gifts = db.prepare('SELECT * FROM gifts WHERE space_id = ? ORDER BY created_at DESC').all(spaceId);
  const rec = db.prepare('SELECT person_id FROM gift_recipients WHERE gift_id = ?');
  const aud = db.prepare('SELECT person_id FROM gift_audience WHERE gift_id = ? ORDER BY person_id');
  const par = db.prepare('SELECT person_id, mode, value FROM gift_participants WHERE gift_id = ? ORDER BY person_id');
  const pay = db.prepare('SELECT person_id, amount_cents FROM gift_payers WHERE gift_id = ? ORDER BY person_id');
  for (const g of gifts) {
    g.payers = pay.all(g.id).map((r) => ({ id: r.person_id, amountCents: r.amount_cents }));
    g.recipients = rec.all(g.id).map((r) => r.person_id);
    g.audience = aud.all(g.id).map((r) => r.person_id);
    g.participants = par.all(g.id).map((r) => ({ id: r.person_id, mode: r.mode, value: r.value }));
  }
  return gifts;
}

// Chaque participant déclare soit un montant fixe (centimes), soit un pourcentage (en centièmes de %, 2500 = 25 %).
// Ce que personne ne couvre reste à la charge des payeurs, au prorata de ce que chacun a avancé.
const rawShare = (amount, p) => (p.mode === 'amount' ? p.value : Math.round((amount * p.value) / 10000));
const declaredTotal = (amount, participants) => participants.reduce((s, p) => s + rawShare(amount, p), 0);
function shares(amount, participants) {
  // Plafonnement défensif : la somme ne dépasse jamais le prix (les écritures sont déjà validées).
  let left = amount;
  return new Map(participants.map((p) => { const c = Math.min(rawShare(amount, p), left); left -= c; return [p.id, c]; }));
}
// Répartit `total` centimes entre les payeurs au prorata de ce qu'ils ont avancé (plus fort reste, déterministe).
// Une participation est ainsi due à chaque payeur au prorata ; le non-couvert leur revient de la même façon.
function prorata(total, payers) {
  const P = payers.reduce((s, p) => s + p.amountCents, 0);
  if (!P) return new Map();
  const rows = payers.map((p) => {
    const exact = (total * p.amountCents) / P;
    return { id: p.id, cents: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = total - rows.reduce((s, r) => s + r.cents, 0);
  [...rows].sort((a, b) => b.rem - a.rem || a.id - b.id).forEach((r) => { if (left > 0) { r.cents++; left--; } });
  return new Map(rows.map((r) => [r.id, r.cents]));
}
const payerIds = (g) => g.payers.map((p) => p.id);
const isEditor = (g, pid) => g.created_by === pid || payerIds(g).includes(pid);
// Un payeur ne déclare jamais de participation : avoir avancé de l'argent, c'est déjà participer.
// Sa part = ce qu'il a avancé moins ce que les participants lui remboursent (le non-couvert, au prorata).
const isPayerOf = (payers, pid) => payers.some((p) => p.id === pid);
function checkCoverage(amount, participants) {
  const total = declaredTotal(amount, participants);
  if (total > amount) bad('over_coverage', { declaredCents: total, priceCents: amount });
}
function cleanContribution(body) {
  const mode = body.mode;
  if (mode !== 'amount' && mode !== 'percent') bad('contribution_mode');
  const v = body.value;
  if (mode === 'amount') return { mode, value: cleanCents(v) };
  if (!Number.isInteger(v) || v < 1 || v > 10000) bad('percent_range');
  return { mode, value: v };
}

// Dettes brutes : owes[a][b] = ce que a doit à b
function ledger(spaceId, gifts) {
  const owes = new Map();
  const add = (a, b, c) => {
    if (a === b || !c) return;
    if (!owes.has(a)) owes.set(a, new Map());
    owes.get(a).set(b, (owes.get(a).get(b) || 0) + c);
  };
  for (const g of gifts) {
    for (const [pid, c] of shares(g.amount_cents, g.participants)) {
      for (const [payer, part] of prorata(c, g.payers)) add(pid, payer, part);
    }
  }
  const pays = db.prepare('SELECT * FROM payments WHERE space_id = ?').all(spaceId);
  for (const p of pays) add(p.to_id, p.from_id, p.amount_cents); // un remboursement annule une dette
  return { owes, pays };
}
const owed = (owes, a, b) => owes.get(a)?.get(b) || 0;

function balancesFor(space, me, gifts) {
  const { owes, pays } = ledger(space.id, gifts);
  const people = peopleOf(space.id);
  let lines;
  if (!space.simplify) {
    // Mode « entre deux personnes » : on ne compense que ce que je partage réellement avec l'autre.
    lines = people.filter((p) => p.id !== me.id).map((p) => ({
      personId: p.id, net: owed(owes, p.id, me.id) - owed(owes, me.id, p.id), // > 0 : on me doit
    })).filter((l) => l.net !== 0);
  } else {
    // Mode simplifié : solde global, puis appariement glouton plus gros débiteur / plus gros créancier.
    const net = new Map(people.map((p) => [p.id, 0]));
    for (const [a, m] of owes) for (const [b, c] of m) { net.set(a, net.get(a) - c); net.set(b, net.get(b) + c); }
    const deb = [...net].filter(([, v]) => v < 0).map(([id, v]) => ({ id, v: -v })).sort((x, y) => y.v - x.v || x.id - y.id);
    const cre = [...net].filter(([, v]) => v > 0).map(([id, v]) => ({ id, v })).sort((x, y) => y.v - x.v || x.id - y.id);
    lines = [];
    let i = 0, j = 0;
    while (i < deb.length && j < cre.length) {
      const c = Math.min(deb[i].v, cre[j].v);
      if (deb[i].id === me.id) lines.push({ personId: cre[j].id, net: -c });
      if (cre[j].id === me.id) lines.push({ personId: deb[i].id, net: c });
      deb[i].v -= c; cre[j].v -= c;
      if (!deb[i].v) i++;
      if (!cre[j].v) j++;
    }
  }
  const myPayments = pays.filter((p) => p.from_id === me.id || p.to_id === me.id)
    .map((p) => ({ id: p.id, fromId: p.from_id, toId: p.to_id, amountCents: p.amount_cents, recordedBy: p.recorded_by, createdAt: p.created_at }))
    .sort((a, b) => b.createdAt - a.createdAt);
  return { lines, payments: myPayments };
}

// Règle d'or : un cadeau n'existe pas pour ceux qui ne doivent pas le voir. Filtré côté serveur, jamais côté client.
// Destinataires : jamais. Payeurs et créateur : toujours. Les autres : selon la visibilité choisie.
function canSee({ recipients, payerIds, createdBy, visibility, audience }, pid) {
  if (recipients.includes(pid)) return false;
  if (payerIds.includes(pid) || pid === createdBy) return true;
  if (visibility === 'except') return !audience.includes(pid);
  if (visibility === 'only') return audience.includes(pid);
  return true;
}
const asRule = (g) => ({ recipients: g.recipients, payerIds: payerIds(g), createdBy: g.created_by, visibility: g.visibility, audience: g.audience });
const visibleTo = (g, me) => canSee(asRule(g), me.id);

function giftView(g, me) {
  const s = shares(g.amount_cents, g.participants);
  const covered = [...s.values()].reduce((a, b) => a + b, 0);
  const rest = prorata(g.amount_cents - covered, g.payers);
  return {
    id: g.id, title: g.title, note: g.note, amountCents: g.amount_cents,
    payers: g.payers.map((p) => ({ ...p, restCents: rest.get(p.id) })),
    createdBy: g.created_by, locked: !!g.locked, createdAt: g.created_at,
    recipients: g.recipients, visibility: g.visibility, audience: g.audience,
    // owes : ce que la participation de chacun doit à chaque payeur
    participants: g.participants.map((p) => ({ ...p, shareCents: s.get(p.id), owes: Object.fromEntries(prorata(s.get(p.id), g.payers)) })),
    coveredCents: covered, payerRestCents: g.amount_cents - covered,
    canEdit: isEditor(g, me.id),
  };
}

function validateGift(spaceId, me, body, createdBy = me.id) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 80) bad('title_required');
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
  const amount = cleanCents(body.amountCents);
  const ids = new Set(peopleOf(spaceId).map((p) => p.id));
  // Payeurs : un seul (il a tout avancé, montant facultatif) ou plusieurs, avec ce que chacun a avancé
  if (!Array.isArray(body.payers) || !body.payers.length || body.payers.length > 10) bad('payers_required');
  const seen = new Set();
  const payers = body.payers.map((p) => {
    if (!p || !ids.has(p.id) || seen.has(p.id)) bad('payer_invalid');
    seen.add(p.id);
    return { id: p.id, amountCents: body.payers.length === 1 ? amount : cleanCents(p.amountCents) };
  });
  const advanced = payers.reduce((s, p) => s + p.amountCents, 0);
  if (advanced !== amount) bad('payers_sum', { advancedCents: advanced, priceCents: amount });
  const pids = payers.map((p) => p.id);
  if (!Array.isArray(body.recipientIds) || !body.recipientIds.length) bad('recipient_required');
  const recipients = [...new Set(body.recipientIds)];
  if (!recipients.every((id) => ids.has(id))) bad('recipient_unknown');
  if (recipients.includes(me.id)) bad('self_recipient');
  if (recipients.some((id) => pids.includes(id))) bad('payer_recipient');
  // Participation optionnelle de celui qui saisit le cadeau, sauf s'il en est le seul payeur
  let mine = null;
  if (body.myContribution) {
    if (isPayerOf(payers, me.id)) bad('payer_no_join');
    mine = cleanContribution(body.myContribution);
  }
  // Visibilité : on nettoie la liste (destinataires déjà exclus, payeur et créateur toujours inclus)
  let visibility = body.visibility ?? 'all';
  if (!['all', 'except', 'only'].includes(visibility)) bad('visibility_invalid');
  let audience = [];
  if (visibility !== 'all') {
    if (!Array.isArray(body.audienceIds)) bad('people_list_invalid');
    if (!body.audienceIds.every((id) => ids.has(id))) bad('person_unknown');
    audience = [...new Set(body.audienceIds)].filter((id) => !recipients.includes(id));
    const always = [...pids, createdBy];
    if (visibility === 'except') {
      audience = audience.filter((id) => !always.includes(id));
      if (!audience.length) visibility = 'all'; // plus personne à qui masquer : visible par tous
    } else {
      audience = [...new Set([...audience, ...always])];
    }
  }
  return { title, note, amount, payers, payerIds: pids, recipients, mine, createdBy, visibility, audience, locked: body.locked ? 1 : 0 };
}

// Les participations appartiennent à chacun : modifier le cadeau ne les réécrit pas, il vérifie qu'elles restent cohérentes.
function checkGiftAgainstParticipants(v, participants) {
  for (const p of participants) {
    if (v.recipients.includes(p.id)) bad('participant_to_recipient');
    if (isPayerOf(v.payers, p.id)) bad('participant_to_payer');
    if (!canSee(v, p.id)) bad('participant_hidden');
  }
  checkCoverage(v.amount, participants);
}

function writeLinks(gid, v) {
  db.prepare('UPDATE gifts SET visibility = ? WHERE id = ?').run(v.visibility, gid);
  for (const [table, ids] of [['gift_recipients', v.recipients], ['gift_audience', v.audience]]) {
    db.prepare(`DELETE FROM ${table} WHERE gift_id = ?`).run(gid);
    const ins = db.prepare(`INSERT INTO ${table} (gift_id, person_id) VALUES (?, ?)`);
    for (const id of ids) ins.run(gid, id);
  }
  db.prepare('DELETE FROM gift_payers WHERE gift_id = ?').run(gid);
  const pay = db.prepare('INSERT INTO gift_payers (gift_id, person_id, amount_cents) VALUES (?, ?, ?)');
  for (const p of v.payers) pay.run(gid, p.id, p.amountCents);
}
const upsertParticipation = (gid, pid, c) =>
  db.prepare('INSERT INTO gift_participants (gift_id, person_id, mode, value) VALUES (?, ?, ?, ?) ON CONFLICT(gift_id, person_id) DO UPDATE SET mode = excluded.mode, value = excluded.value')
    .run(gid, pid, c.mode, c.value);

function getVisibleGift(space, me, gid) {
  const g = loadGifts(space.id).find((x) => x.id === Number(gid));
  // Même réponse 404 qu'un cadeau inexistant : on ne confirme pas l'existence d'un cadeau caché.
  if (!g || !visibleTo(g, me)) notFound('gift_not_found');
  return g;
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, handler });
};

route('POST', '/api/spaces', (req, body) => {
  const name = cleanName(body.name);
  if (!Array.isArray(body.people)) bad('people_required');
  const names = body.people.map(cleanName);
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) bad('duplicate_names');
  if (names.length < 2 || names.length > 60) bad('people_count');
  const meIdx = body.meIndex;
  if (!Number.isInteger(meIdx) || !names[meIdx]) bad('me_required');
  const pin = cleanPin(body.pin);
  return tx(() => {
    const id = rid(9), token = rid(24);
    db.prepare('INSERT INTO spaces (id, name, created_at) VALUES (?, ?, ?)').run(id, name, now());
    const ins = db.prepare('INSERT INTO people (space_id, name, pin_hash) VALUES (?, ?, ?)');
    let meId;
    names.forEach((n, i) => {
      const r = ins.run(id, n, i === meIdx ? hashPin(pin) : null);
      if (i === meIdx) meId = Number(r.lastInsertRowid);
    });
    db.prepare('INSERT INTO sessions (token, person_id, created_at) VALUES (?, ?, ?)').run(token, meId, now());
    db.prepare('INSERT INTO space_admins (space_id, person_id) VALUES (?, ?)').run(id, meId);
    return { spaceId: id, token, personId: meId };
  });
});

route('GET', '/api/spaces/:id/public', (req, body, { id }) => {
  const s = getSpace(id);
  return { name: s.name, people: peopleOf(id).map((p) => ({ id: p.id, name: p.name, claimed: !!p.claimed })) };
});

route('POST', '/api/spaces/:id/claim', (req, body, { id }) => {
  getSpace(id);
  const p = db.prepare('SELECT * FROM people WHERE id = ? AND space_id = ?').get(body.personId, id);
  if (!p) notFound('person_unknown');
  const pin = cleanPin(body.pin);
  pinGuard(p.id);
  if (!p.pin_hash) {
    db.prepare('UPDATE people SET pin_hash = ? WHERE id = ? AND pin_hash IS NULL').run(hashPin(pin), p.id);
  } else if (!checkPin(pin, p.pin_hash)) {
    pinFailed(p.id);
    throw new HttpError(403, 'pin_wrong');
  }
  pinFails.delete(p.id);
  const token = rid(24);
  db.prepare('INSERT INTO sessions (token, person_id, created_at) VALUES (?, ?, ?)').run(token, p.id, now());
  return { token, personId: p.id };
});

route('POST', '/api/spaces/:id/logout', (req, body, { id }) => {
  auth(req, id);
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.headers.authorization.slice(7));
  return { ok: true };
});

route('GET', '/api/spaces/:id/state', (req, body, { id }) => {
  const space = getSpace(id);
  const me = auth(req, id);
  const all = loadGifts(id);
  return {
    space: { id, name: space.name, simplify: !!space.simplify },
    me: { id: me.id, name: me.name, isAdmin: isAdmin(id, me.id) },
    people: peopleOf(id).map((p) => ({ id: p.id, name: p.name })),
    gifts: all.filter((g) => visibleTo(g, me)).map((g) => giftView(g, me)),
    ...balancesFor(space, me, all),
  };
});

route('POST', '/api/spaces/:id/gifts', (req, body, { id }) => {
  getSpace(id);
  const me = auth(req, id);
  const v = validateGift(id, me, body);
  if (v.mine) checkCoverage(v.amount, [v.mine]);
  return tx(() => {
    const r = db.prepare('INSERT INTO gifts (space_id, title, note, amount_cents, created_by, locked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, v.title, v.note, v.amount, me.id, v.locked, now());
    const gid = Number(r.lastInsertRowid);
    writeLinks(gid, v);
    if (v.mine) upsertParticipation(gid, me.id, v.mine);
    return { id: gid };
  });
});

route('PUT', '/api/spaces/:id/gifts/:gid', (req, body, { id, gid }) => {
  const space = getSpace(id);
  const me = auth(req, id);
  const g = getVisibleGift(space, me, gid);
  if (!isEditor(g, me.id)) forbidden('edit_forbidden');
  const v = validateGift(id, me, { ...body, myContribution: undefined }, g.created_by);
  checkGiftAgainstParticipants(v, g.participants);
  return tx(() => {
    db.prepare('UPDATE gifts SET title = ?, note = ?, amount_cents = ?, locked = ? WHERE id = ?')
      .run(v.title, v.note, v.amount, v.locked, g.id);
    writeLinks(g.id, v);
    return { ok: true };
  });
});

route('DELETE', '/api/spaces/:id/gifts/:gid', (req, body, { id, gid }) => {
  const space = getSpace(id);
  const me = auth(req, id);
  const g = getVisibleGift(space, me, gid);
  if (!isEditor(g, me.id)) forbidden('delete_forbidden');
  db.prepare('DELETE FROM gifts WHERE id = ?').run(g.id);
  return { ok: true };
});

// Déclarer / modifier SA participation (montant ou %). Personne ne peut fixer celle d'un autre.
route('POST', '/api/spaces/:id/gifts/:gid/join', (req, body, { id, gid }) => {
  const space = getSpace(id);
  const me = auth(req, id);
  const g = getVisibleGift(space, me, gid);
  if (g.locked && !isEditor(g, me.id)) forbidden('gift_locked');
  if (isPayerOf(g.payers, me.id)) bad('payer_no_join');
  const c = cleanContribution(body);
  checkCoverage(g.amount_cents, [...g.participants.filter((p) => p.id !== me.id), c]);
  upsertParticipation(g.id, me.id, c);
  return { ok: true };
});

// Se retirer soi-même, ou (payeur / créateur) retirer la participation de quelqu'un d'autre
route('POST', '/api/spaces/:id/gifts/:gid/leave', (req, body, { id, gid }) => {
  const space = getSpace(id);
  const me = auth(req, id);
  const g = getVisibleGift(space, me, gid);
  const editor = isEditor(g, me.id);
  const target = body.personId ?? me.id;
  if (target !== me.id && !editor) forbidden('kick_forbidden');
  if (g.locked && !editor) forbidden('gift_locked_leave');
  db.prepare('DELETE FROM gift_participants WHERE gift_id = ? AND person_id = ?').run(g.id, target);
  return { ok: true };
});

route('POST', '/api/spaces/:id/payments', (req, body, { id }) => {
  getSpace(id);
  const me = auth(req, id);
  const ids = new Set(peopleOf(id).map((p) => p.id));
  const { fromId, toId } = body;
  if (!ids.has(fromId) || !ids.has(toId) || fromId === toId) bad('people_invalid');
  if (fromId !== me.id && toId !== me.id) forbidden('payment_forbidden');
  const amount = cleanCents(body.amountCents);
  db.prepare('INSERT INTO payments (space_id, from_id, to_id, amount_cents, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, fromId, toId, amount, me.id, now());
  return { ok: true };
});

route('DELETE', '/api/spaces/:id/payments/:pid', (req, body, { id, pid }) => {
  getSpace(id);
  const me = auth(req, id);
  const p = db.prepare('SELECT * FROM payments WHERE id = ? AND space_id = ?').get(Number(pid), id);
  if (!p || (p.from_id !== me.id && p.to_id !== me.id)) notFound();
  db.prepare('DELETE FROM payments WHERE id = ?').run(p.id);
  return { ok: true };
});

// ---------- admin : gestion des personnes uniquement (jamais d'accès aux cadeaux) ----------
route('GET', '/api/spaces/:id/admin', (req, body, { id }) => {
  const s = getSpace(id);
  adminAuth(req, s);
  return { name: s.name, simplify: !!s.simplify,
    people: peopleOf(id).map((p) => ({ id: p.id, name: p.name, claimed: !!p.claimed, admin: isAdmin(id, p.id) })) };
});

route('PUT', '/api/spaces/:id/admin', (req, body, { id }) => {
  const s = getSpace(id);
  adminAuth(req, s);
  const name = body.name !== undefined ? cleanName(body.name) : s.name;
  const simplify = body.simplify !== undefined ? (body.simplify ? 1 : 0) : s.simplify;
  db.prepare('UPDATE spaces SET name = ?, simplify = ? WHERE id = ?').run(name, simplify, id);
  return { ok: true };
});

route('POST', '/api/spaces/:id/admin/people', (req, body, { id }) => {
  const s = getSpace(id);
  adminAuth(req, s);
  const name = cleanName(body.name);
  if (db.prepare('SELECT 1 FROM people WHERE space_id = ? AND name = ?').get(id, name)) bad('name_taken');
  // Un nouvel arrivant ne voit aucun cadeau déjà saisi : il est ajouté à la liste « masqué pour » de chacun
  // (« Seulement… » l'exclut déjà). Le créateur ou le payeur d'un cadeau peut ensuite le lui ouvrir.
  return tx(() => {
    const pid = Number(db.prepare('INSERT INTO people (space_id, name) VALUES (?, ?)').run(id, name).lastInsertRowid);
    db.prepare("UPDATE gifts SET visibility = 'except' WHERE space_id = ? AND visibility = 'all'").run(id);
    db.prepare(`INSERT INTO gift_audience (gift_id, person_id)
      SELECT id, ? FROM gifts WHERE space_id = ? AND visibility = 'except'`).run(pid, id);
    // Pas de compteur dans la réponse : l'admin peut être destinataire, il ne doit pas deviner combien de cadeaux existent.
    return { ok: true };
  });
});

route('PUT', '/api/spaces/:id/admin/people/:pid', (req, body, { id, pid }) => {
  const s = getSpace(id);
  adminAuth(req, s);
  const name = cleanName(body.name);
  try {
    const r = db.prepare('UPDATE people SET name = ? WHERE id = ? AND space_id = ?').run(name, Number(pid), id);
    if (!r.changes) notFound();
  } catch (e) { if (e instanceof HttpError) throw e; bad('name_taken'); }
  return { ok: true };
});

// Réinitialise le code : la personne pourra se ré-identifier (et toutes ses sessions sont coupées)
route('POST', '/api/spaces/:id/admin/people/:pid/reset', (req, body, { id, pid }) => {
  const s = getSpace(id);
  const admin = adminAuth(req, s);
  // Sinon le premier venu choisirait ce nom et deviendrait organisateur
  if (admin.id === Number(pid)) bad('self_reset');
  const r = db.prepare('UPDATE people SET pin_hash = NULL WHERE id = ? AND space_id = ?').run(Number(pid), id);
  if (!r.changes) notFound();
  db.prepare('DELETE FROM sessions WHERE person_id = ?').run(Number(pid));
  pinFails.delete(Number(pid));
  return { ok: true };
});

route('DELETE', '/api/spaces/:id/admin/people/:pid', (req, body, { id, pid }) => {
  const s = getSpace(id);
  const admin = adminAuth(req, s);
  const p = Number(pid);
  if (admin.id === p) bad('self_delete');
  const used = db.prepare(`SELECT
    (SELECT COUNT(*) FROM gifts WHERE space_id = ? AND (created_by = ? OR id IN (SELECT gift_id FROM gift_payers WHERE person_id = ?))) +
    (SELECT COUNT(*) FROM gift_recipients WHERE person_id = ?) +
    (SELECT COUNT(*) FROM gift_participants WHERE person_id = ?) +
    (SELECT COUNT(*) FROM payments WHERE from_id = ? OR to_id = ?) AS n`).get(id, p, p, p, p, p, p).n;
  // Message volontairement vague : ne pas révéler à l'admin que la personne reçoit un cadeau caché.
  if (used) bad('person_in_use');
  // Figurer dans une liste de visibilité n'empêche pas la suppression (ex. nom mal tapé, masqué automatiquement partout)
  return tx(() => {
    if (!db.prepare('SELECT 1 FROM people WHERE id = ? AND space_id = ?').get(p, id)) notFound();
    db.prepare('DELETE FROM gift_audience WHERE person_id = ?').run(p);
    db.prepare(`UPDATE gifts SET visibility = 'all' WHERE space_id = ? AND visibility = 'except'
      AND id NOT IN (SELECT gift_id FROM gift_audience)`).run(id);
    db.prepare('DELETE FROM people WHERE id = ?').run(p);
    return { ok: true };
  });
});

// ---------- serveur HTTP ----------
const STATIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer', // le lien admin ne fuit pas via le Referer
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
};

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS });
  res.end(JSON.stringify(data));
}

function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/' || p.startsWith('/s/')) p = '/index.html';
  const file = path.normalize(path.join(STATIC, p));
  if (!file.startsWith(STATIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, SEC_HEADERS); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', ...SEC_HEADERS });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method_not_allowed' });
      return serveStatic(req, res);
    }
    let body = {};
    if (req.method === 'POST' || req.method === 'PUT') {
      let raw = '';
      for await (const chunk of req) { raw += chunk; if (raw.length > 50_000) throw new HttpError(413, 'too_large'); }
      try { body = raw ? JSON.parse(raw) : {}; } catch { bad('json_invalid'); }
      if (typeof body !== 'object' || body === null) bad('json_invalid');
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      return send(res, 200, r.handler(req, body, params));
    }
    send(res, 404, { error: 'route_unknown' });
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, params: e.params });
    console.error(e);
    send(res, 500, { error: 'server_error' });
  }
});

server.listen(PORT, () => console.log(`🎄 Cagnotte de Noël sur http://localhost:${PORT}`));
process.on('SIGTERM', () => { server.close(); db.close(); process.exit(0); });
