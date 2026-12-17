// Test de bout en bout : BASE=http://localhost:3000 node test.js
import assert from 'node:assert/strict';
const BASE = process.env.BASE || 'http://localhost:3000';

async function api(method, path, body, { token, admin } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (admin) headers['X-Admin-Token'] = admin;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const ok = async (...a) => { const r = await api(...a); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
let n = 0; const step = (m) => console.log(`✔ ${++n}. ${m}`);

// Traductions : mêmes clés et mêmes variables en français, anglais et espagnol ;
// chaque texte utilisé par l'interface et chaque code d'erreur du serveur est traduit.
{
  const fs = await import('node:fs');
  const here = (f) => new URL(f, import.meta.url);
  const i18n = await import(here('./public/i18n.js'));
  assert.deepEqual(i18n.audit(), []);
  const keys = [...fs.readFileSync(here('./public/app.js'), 'utf8').matchAll(/'((?:app|lang|common|home|created|space|pick|header|summary|tab|gifts|confirm|card|join|form|vis|toast|money|admin|err)\.[\w.]+)'/g)].map((m) => m[1]);
  assert.ok(keys.length > 100);
  assert.deepEqual(keys.filter((k) => !i18n.has(k)), []);
  const codes = [...fs.readFileSync(here('./server.js'), 'utf8').matchAll(/(?:bad|forbidden|notFound)\('(\w+)'|HttpError\(\d+, '(\w+)'|error: '(\w+)'|code = '(\w+)'/g)].map((m) => m[1] || m[2] || m[3] || m[4]);
  assert.ok(codes.length > 40);
  assert.deepEqual(codes.filter((c) => !i18n.has(`err.${c}`)), []);
  step('traductions FR / EN / ES complètes et cohérentes, codes d’erreur tous traduits');
}
// Le serveur renvoie un code et des paramètres, jamais une phrase
{
  const r = await api('POST', '/api/spaces', { name: 'x', people: ['A'], meIndex: 0, pin: '1111' });
  assert.deepEqual([r.status, r.data.error], [400, 'people_count']);
}

const c = await ok('POST', '/api/spaces', { name: 'Noël test', people: ['Alice', 'Bob', 'Carol', 'Dan'], meIndex: 0, pin: '1111' });
const sp = `/api/spaces/${c.spaceId}`;
const pub = await ok('GET', `${sp}/public`);
const id = Object.fromEntries(pub.people.map((p) => [p.name, p.id]));
const tok = { Alice: c.token };
for (const [who, pin] of [['Bob', '2222'], ['Carol', '3333'], ['Dan', '4444']]) tok[who] = (await ok('POST', `${sp}/claim`, { personId: id[who], pin })).token;
step('espace créé, 4 personnes identifiées');

assert.equal((await api('POST', `${sp}/claim`, { personId: id.Bob, pin: '9999' })).status, 403);
assert.equal((await api('POST', '/api/spaces', { name: 'x', people: ['A', 'B'], meIndex: 0, pin: '12345' })).status, 400);
assert.equal((await api('POST', '/api/spaces', { name: 'x', people: ['A', 'B'], meIndex: 0, pin: '123' })).status, 400);
step('mauvais code refusé (impossible de se faire passer pour Bob) ; code de 4 chiffres exactement');

const st = (who) => ok('GET', `${sp}/state`, null, { token: tok[who] });
const join = (who, gid, mode, value) => api('POST', `${sp}/gifts/${gid}/join`, { mode, value }, { token: tok[who] });
const gift = { amountCents: 6000, payers: [{ id: id.Alice }], recipientIds: [id.Dan] };
const g1 = await ok('POST', `${sp}/gifts`, { title: 'Pull pour Dan', ...gift }, { token: tok.Alice });
const g2 = await ok('POST', `${sp}/gifts`, { title: 'Livre pour Alice', amountCents: 3000, payers: [{ id: id.Bob }], recipientIds: [id.Alice] }, { token: tok.Bob });
assert.equal((await join('Bob', g1.id, 'amount', 2000)).status, 200);
assert.equal((await join('Carol', g1.id, 'percent', 2500)).status, 200); // 25 % de 60 € = 15 €
assert.equal((await join('Carol', g2.id, 'amount', 1000)).status, 200);
assert.equal((await join('Dan', g2.id, 'amount', 1000)).status, 200);
step('chacun déclare sa participation : 20 € pour Bob, 25 % pour Carol');

const dan = await st('Dan');
assert.deepEqual(dan.gifts.map((g) => g.title), ['Livre pour Alice']);
assert.ok(!JSON.stringify(dan).includes('Pull'));
const alice = await st('Alice');
assert.deepEqual(alice.gifts.map((g) => g.title), ['Pull pour Dan']);
assert.ok(!JSON.stringify(alice).includes('Livre'));
step('chaque destinataire ne reçoit même pas son cadeau dans la réponse API');

assert.equal((await join('Alice', g2.id, 'amount', 100)).status, 404);
assert.equal((await api('PUT', `${sp}/gifts/${g1.id}`, { title: 'x' }, { token: tok.Dan })).status, 404);
assert.equal((await api('DELETE', `${sp}/gifts/${g1.id}`, null, { token: tok.Dan })).status, 404);
assert.equal((await api('PUT', `${sp}/gifts/99999`, { title: 'x' }, { token: tok.Dan })).status, 404);
step('cadeau caché = même 404 qu’un cadeau inexistant (pas de fuite d’existence)');

const g1v = alice.gifts[0];
assert.equal(g1v.coveredCents, 3500);
assert.equal(g1v.payerRestCents, 2500);
const lines = (s) => Object.fromEntries(s.lines.map((l) => [pub.people.find((p) => p.id === l.personId).name, l.net]));
assert.deepEqual(lines(alice), { Bob: 2000, Carol: 1500 });
assert.deepEqual(lines(await st('Bob')), { Alice: -2000, Carol: 1000, Dan: 1000 });
assert.deepEqual(lines(await st('Carol')), { Alice: -1500, Bob: -1000 });
assert.deepEqual(lines(dan), { Bob: -1000 });
step('le non-couvert (25 €) reste au payeur ; soldes corrects');

assert.equal((await join('Dan', g2.id, 'amount', 2100)).status, 400); // il ne reste que 20 € pour Dan
assert.equal((await join('Dan', g2.id, 'percent', 10001)).status, 400);
assert.equal((await join('Alice', g1.id, 'amount', 100)).status, 400); // le payeur ne « participe » pas
await ok('POST', `${sp}/gifts/${g2.id}/join`, { mode: 'amount', value: 2000 }, { token: tok.Dan }); // pile le reste
assert.equal((await st('Bob')).gifts.find((g) => g.id === g2.id).payerRestCents, 0);
await ok('POST', `${sp}/gifts/${g2.id}/join`, { mode: 'amount', value: 1000 }, { token: tok.Dan });
step('impossible de dépasser le prix, le payeur ne déclare rien');

const base1 = { title: 'Pull pour Dan', payers: [{ id: id.Alice }], recipientIds: [id.Dan] };
assert.equal((await api('PUT', `${sp}/gifts/${g1.id}`, { ...base1, amountCents: 2500 }, { token: tok.Alice })).status, 400); // 20 + 25 % > 25
assert.equal((await api('PUT', `${sp}/gifts/${g1.id}`, { ...base1, amountCents: 6000, recipientIds: [id.Dan, id.Bob] }, { token: tok.Alice })).status, 400);
assert.equal((await api('PUT', `${sp}/gifts/${g1.id}`, { ...base1, amountCents: 6000, payers: [{ id: id.Bob }] }, { token: tok.Alice })).status, 400);
await ok('PUT', `${sp}/gifts/${g1.id}`, { ...base1, amountCents: 8000 }, { token: tok.Alice });
assert.equal((await st('Carol')).gifts.find((g) => g.id === g1.id).participants.find((p) => p.id === id.Carol).shareCents, 2000);
step('modifier le prix : un % suit le prix, un dépassement est refusé ; un participant ne devient ni destinataire ni payeur');

const r = await api('POST', `${sp}/gifts`, { title: 'Pour moi', amountCents: 100, payers: [{ id: id.Bob }], recipientIds: [id.Alice] }, { token: tok.Alice });
assert.equal(r.status, 400);
const g4 = await ok('POST', `${sp}/gifts`, { title: 'Écharpe', amountCents: 5000, payers: [{ id: id.Carol }], recipientIds: [id.Alice],
  myContribution: { mode: 'amount', value: 2000 } }, { token: tok.Dan });
assert.equal((await st('Carol')).gifts.find((g) => g.id === g4.id).participants[0].shareCents, 2000);
assert.equal((await api('POST', `${sp}/gifts`, { title: 'Y', amountCents: 5000, payers: [{ id: id.Dan }], recipientIds: [id.Alice],
  myContribution: { mode: 'amount', value: 2000 } }, { token: tok.Dan })).status, 400);
await ok('DELETE', `${sp}/gifts/${g4.id}`, null, { token: tok.Dan });
step('saisir un cadeau payé par un autre en déclarant sa propre participation');

const g3 = await ok('POST', `${sp}/gifts`, { title: 'Jeu', amountCents: 1000, payers: [{ id: id.Carol }], recipientIds: [id.Bob] }, { token: tok.Carol });
await ok('POST', `${sp}/gifts/${g3.id}/join`, { mode: 'percent', value: 3333 }, { token: tok.Alice });
await ok('POST', `${sp}/gifts/${g3.id}/join`, { mode: 'percent', value: 3333 }, { token: tok.Dan });
const g3v = (await st('Carol')).gifts.find((g) => g.id === g3.id);
assert.deepEqual(g3v.participants.map((p) => p.shareCents), [333, 333]);
assert.equal(g3v.payerRestCents, 334);
step('pourcentages arrondis au centime : 2 × 33,33 % de 10 € = 3,33 + 3,33, reste 3,34');

assert.equal((await api('POST', `${sp}/gifts/${g3.id}/leave`, { personId: id.Alice }, { token: tok.Dan })).status, 403);
await ok('PUT', `${sp}/gifts/${g3.id}`, { title: 'Jeu', amountCents: 1000, payers: [{ id: id.Carol }], recipientIds: [id.Bob], locked: true }, { token: tok.Carol });
assert.equal((await api('POST', `${sp}/gifts/${g3.id}/leave`, {}, { token: tok.Alice })).status, 403);
assert.equal((await join('Alice', g3.id, 'amount', 100)).status, 403);
await ok('POST', `${sp}/gifts/${g3.id}/leave`, { personId: id.Dan }, { token: tok.Carol });
step('verrouillage ; seul le payeur peut retirer la participation d’un autre');

// Payé à plusieurs : Alice a avancé 60 €, Carol 40 € d'une console à 100 € pour Dan
const baseM = { title: 'Console', amountCents: 10000, recipientIds: [id.Dan] };
const twoPayers = [{ id: id.Alice, amountCents: 6000 }, { id: id.Carol, amountCents: 4000 }];
assert.equal((await api('POST', `${sp}/gifts`, { ...baseM, payers: [{ id: id.Alice, amountCents: 6000 }, { id: id.Carol, amountCents: 3000 }] }, { token: tok.Alice })).status, 400);
assert.equal((await api('POST', `${sp}/gifts`, { ...baseM, payers: [{ id: id.Alice, amountCents: 5000 }, { id: id.Alice, amountCents: 5000 }] }, { token: tok.Alice })).status, 400);
assert.equal((await api('POST', `${sp}/gifts`, { ...baseM, payers: [...twoPayers.slice(0, 1), { id: id.Dan, amountCents: 4000 }] }, { token: tok.Alice })).status, 400);
const gM = await ok('POST', `${sp}/gifts`, { ...baseM, payers: twoPayers }, { token: tok.Alice });
const bobBefore = lines(await st('Bob'));
await ok('POST', `${sp}/gifts/${gM.id}/join`, { mode: 'amount', value: 2000 }, { token: tok.Bob });
// Un payeur ne « participe » jamais en plus : avoir avancé, c'est déjà participer (bug du vase)
assert.equal((await join('Carol', gM.id, 'percent', 5000)).status, 400);
assert.equal((await api('POST', `${sp}/gifts`, { ...baseM, payers: twoPayers, myContribution: { mode: 'percent', value: 5000 } }, { token: tok.Alice })).status, 400);
const gMv = (await st('Carol')).gifts.find((g) => g.id === gM.id);
const bobP = gMv.participants.find((p) => p.id === id.Bob);
assert.deepEqual([bobP.owes[id.Alice], bobP.owes[id.Carol]], [1200, 800]); // 20 € répartis 60/40
assert.deepEqual(gMv.payers.map((p) => p.restCents), [4800, 3200]); // 80 € non couverts, au prorata 60/40
const bobAfter = lines(await st('Bob'));
assert.equal((bobBefore.Alice ?? 0) - bobAfter.Alice, 1200);
assert.equal((bobBefore.Carol ?? 0) - bobAfter.Carol, 800);
// Carol, co-payeuse, peut modifier le cadeau ; Dan, destinataire, ne le voit pas
await ok('PUT', `${sp}/gifts/${gM.id}`, { ...baseM, payers: twoPayers, note: 'modifié par Carol' }, { token: tok.Carol });
assert.ok(!(await st('Dan')).gifts.some((g) => g.id === gM.id));
// Bob participe : il ne peut pas devenir payeur
assert.equal((await api('PUT', `${sp}/gifts/${gM.id}`, { ...baseM, payers: [twoPayers[0], { id: id.Bob, amountCents: 4000 }] }, { token: tok.Alice })).status, 400);
await ok('DELETE', `${sp}/gifts/${gM.id}`, null, { token: tok.Carol });
// Le cas du vase : compte commun, 35 € / 35 €, personne d'autre ne participe → 35 € chacun, aucune dette entre eux
const aliceBefore = lines(await st('Alice'));
const gV = await ok('POST', `${sp}/gifts`, { title: 'Vase', amountCents: 7000, recipientIds: [id.Dan],
  payers: [{ id: id.Alice, amountCents: 3500 }, { id: id.Carol, amountCents: 3500 }] }, { token: tok.Alice });
assert.deepEqual((await st('Alice')).gifts.find((g) => g.id === gV.id).payers.map((p) => p.restCents), [3500, 3500]);
assert.deepEqual(lines(await st('Alice')), aliceBefore);
await ok('DELETE', `${sp}/gifts/${gV.id}`, null, { token: tok.Alice });
step('payé à plusieurs : dettes et non-couvert au prorata ; un payeur ne participe pas en plus (cas du vase)');

// Visibilité « tout le monde sauf » : Carol (la sœur) ne doit rien voir du cadeau pour la belle-famille
const gE = await ok('POST', `${sp}/gifts`, { title: 'Vin belle-mère', amountCents: 4000, payers: [{ id: id.Alice }], recipientIds: [id.Dan],
  visibility: 'except', audienceIds: [id.Carol, id.Alice] }, { token: tok.Alice }); // Alice (payeuse) est ignorée
const carolState = await st('Carol');
assert.ok(!JSON.stringify(carolState).includes('belle-mère'));
assert.equal((await join('Carol', gE.id, 'amount', 100)).status, 404);
const gEv = (await st('Bob')).gifts.find((g) => g.id === gE.id);
assert.deepEqual([gEv.visibility, gEv.audience], ['except', [id.Carol]]);
await ok('POST', `${sp}/gifts/${gE.id}/join`, { mode: 'amount', value: 1000 }, { token: tok.Bob });
const baseE = { title: 'Vin belle-mère', amountCents: 4000, payers: [{ id: id.Alice }], recipientIds: [id.Dan] };
assert.equal((await api('PUT', `${sp}/gifts/${gE.id}`, { ...baseE, visibility: 'except', audienceIds: [id.Bob] }, { token: tok.Alice })).status, 400);
step('« tout le monde sauf » : masqué côté serveur, impossible de masquer un participant');

// Visibilité « seulement » : Bob paie pour Carol, visible seulement par Dan (+ Bob, automatiquement)
const gO = await ok('POST', `${sp}/gifts`, { title: 'Pipe beau-père', amountCents: 3000, payers: [{ id: id.Bob }], recipientIds: [id.Carol],
  visibility: 'only', audienceIds: [id.Dan] }, { token: tok.Bob });
assert.ok(!(await st('Alice')).gifts.some((g) => g.id === gO.id));
assert.equal((await join('Alice', gO.id, 'amount', 100)).status, 404);
assert.ok((await st('Dan')).gifts.some((g) => g.id === gO.id));
assert.deepEqual((await st('Bob')).gifts.find((g) => g.id === gO.id).audience, [id.Bob, id.Dan].sort((a, b) => a - b));
await ok('POST', `${sp}/admin/people`, { name: 'Frank' }, { token: tok.Alice });
const frankId = (await ok('GET', `${sp}/public`)).people.find((p) => p.name === 'Frank').id;
tok.Frank = (await ok('POST', `${sp}/claim`, { personId: frankId, pin: '5555' })).token;
assert.ok(!(await st('Frank')).gifts.some((g) => g.id === gO.id));
step('« seulement » : invisible pour les autres, y compris une personne ajoutée plus tard');

// Nouvel arrivant : aucun cadeau déjà saisi ne lui est visible, quel que soit le mode
assert.deepEqual((await st('Frank')).gifts, []);
const g1after = (await st('Bob')).gifts.find((g) => g.id === g1.id);
assert.deepEqual([g1after.visibility, g1after.audience], ['except', [frankId]]);
// Le créateur lui ouvre un cadeau en le décochant ; « sauf Carol » reste en place
await ok('PUT', `${sp}/gifts/${gE.id}`, { ...baseE, visibility: 'except', audienceIds: [id.Carol] }, { token: tok.Alice });
assert.deepEqual((await st('Frank')).gifts.map((g) => g.id), [gE.id]);
assert.ok(!(await st('Carol')).gifts.some((g) => g.id === gE.id));
// Plus personne à qui masquer : le cadeau repasse en « tout le monde »
await ok('PUT', `${sp}/gifts/${gE.id}`, { ...baseE, visibility: 'except', audienceIds: [] }, { token: tok.Alice });
assert.equal((await st('Bob')).gifts.find((g) => g.id === gE.id).visibility, 'all');
// Un nom mal tapé se supprime même s'il a été masqué partout ; les cadeaux retrouvent leur visibilité
await ok('POST', `${sp}/admin/people`, { name: 'Zoé-typo' }, { token: tok.Alice });
const zoeId = (await ok('GET', `${sp}/public`)).people.find((p) => p.name === 'Zoé-typo').id;
await ok('DELETE', `${sp}/admin/people/${zoeId}`, null, { token: tok.Alice });
assert.equal((await st('Bob')).gifts.find((g) => g.id === gE.id).visibility, 'all');
assert.deepEqual((await st('Bob')).gifts.find((g) => g.id === g1.id).audience, [frankId]);
step('nouvel arrivant : cadeaux existants masqués d’office, ouvrables un par un ; nom mal tapé supprimable');

await ok('DELETE', `${sp}/gifts/${gE.id}`, null, { token: tok.Alice });
await ok('DELETE', `${sp}/gifts/${gO.id}`, null, { token: tok.Bob });

await ok('POST', `${sp}/payments`, { fromId: id.Bob, toId: id.Alice, amountCents: 2000 }, { token: tok.Bob });
assert.equal((await api('POST', `${sp}/payments`, { fromId: id.Carol, toId: id.Dan, amountCents: 1 }, { token: tok.Bob })).status, 403);
assert.ok(!('Bob' in lines(await st('Alice'))));
step('remboursement enregistré, et on ne peut pas en inventer pour les autres');

assert.equal((await api('GET', `${sp}/admin`, null, { token: tok.Bob })).status, 403);
await ok('PUT', `${sp}/admin`, { simplify: true }, { token: tok.Alice });
const all = await Promise.all(['Alice', 'Bob', 'Carol', 'Dan'].map(st));
const total = all.reduce((s, x) => s + x.lines.reduce((t, l) => t + l.net, 0), 0);
assert.equal(total, 0);
await ok('PUT', `${sp}/admin`, { simplify: false }, { token: tok.Alice });
step('mode simplifié : la somme des soldes est nulle');

// Seule la créatrice (Alice) administre ; il n'existe plus de lien admin
assert.equal(c.adminToken, undefined);
assert.equal((await st('Alice')).me.isAdmin, true);
assert.equal((await ok('GET', `${sp}/admin`, null, { token: tok.Alice })).adminToken, undefined);
assert.equal((await st('Bob')).me.isAdmin, false);
assert.equal((await api('GET', `${sp}/admin`, null, { token: tok.Bob, admin: 'nimporte' })).status, 403);
assert.equal((await api('GET', `${sp}/admin`, null, {})).status, 403);
assert.equal((await api('POST', `${sp}/admin/people/${id.Alice}/reset`, {}, { token: tok.Alice })).status, 400);
assert.equal((await api('DELETE', `${sp}/admin/people/${id.Alice}`, null, { token: tok.Alice })).status, 400);
step('admin : la créatrice seule, sans lien ; elle ne peut ni réinitialiser son code ni se supprimer');

await ok('POST', `${sp}/admin/people`, { name: 'Eve' }, { token: tok.Alice });
assert.equal((await api('POST', `${sp}/admin/people`, { name: 'Zed' }, { token: tok.Bob })).status, 403);
assert.equal((await api('DELETE', `${sp}/admin/people/${id.Dan}`, null, { token: tok.Alice })).status, 400);
await ok('POST', `${sp}/admin/people/${id.Bob}/reset`, {}, { token: tok.Alice });
assert.equal((await api('GET', `${sp}/state`, null, { token: tok.Bob })).status, 401);
step('admin : ajout de personne réservé, reset de code coupe les sessions');

for (let i = 0; i < 5; i++) await api('POST', `${sp}/claim`, { personId: id.Carol, pin: '0000' });
assert.equal((await api('POST', `${sp}/claim`, { personId: id.Carol, pin: '3333' })).status, 429);
step('anti brute-force : blocage après 5 mauvais codes');

console.log('\nTous les tests passent 🎄');
