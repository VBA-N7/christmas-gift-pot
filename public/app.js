// Cagnotte de Noël — front sans framework. Tous les textes passent par t() (voir i18n.js).
import { t, has, lang, setLang, locale, LANGS } from './i18n.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const eur = (c) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format(c / 100);
// Accepte « 12,50 » comme « 12.50 », quelle que soit la langue
const parseEur = (s) => {
  const n = Number(String(s).replace(/[\s€]/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};
const names = (ids, people) => ids.map((id) => people.find((p) => p.id === id)?.name ?? '?').join(', ');

// ---------- stockage local ----------
const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
  del: (k) => localStorage.removeItem(k),
};
const sessKey = (id) => `noel:s:${id}`;
function rememberSpace(id, name) {
  const list = (store.get('noel:spaces') || []).filter((s) => s.id !== id);
  list.unshift({ id, name });
  store.set('noel:spaces', list.slice(0, 20));
}

// ---------- API ----------
// Le serveur renvoie un code d'erreur et des paramètres ; les montants (…Cents) sont mis en forme ici.
function errorText(data, status) {
  const key = `err.${data.error}`;
  if (!data.error || !has(key)) return t('err.generic', { status });
  const p = { ...data.params };
  for (const [k, v] of Object.entries(p)) if (k.endsWith('Cents')) p[k.slice(0, -5)] = eur(v);
  return t(key, p);
}
async function api(method, url, body, { token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(errorText(data, r.status)); e.status = r.status; e.code = data.error; throw e; }
  return data;
}

let toastTimer;
function toast(msg, err = false) {
  const el = $('#toast');
  el.textContent = msg; el.className = err ? 'err' : ''; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (el.hidden = true), 3500);
}
const fail = (e) => toast(e.message, true);

// ---------- langue ----------
let view = () => {}; // fonction qui redessine l'écran courant, rappelée quand la langue change
function drawChrome() {
  document.documentElement.lang = lang;
  document.title = t('app.title');
  $('.brand').textContent = `🎁 ${t('app.title')}`;
  $('#lang').innerHTML = LANGS.map((l) => `<button type="button" class="${l === lang ? 'on' : ''}" data-lang="${l}" aria-pressed="${l === lang}">${l.toUpperCase()}</button>`).join('');
  $('#lang').setAttribute('aria-label', t('lang.label'));
  $$('[data-lang]').forEach((b) => (b.onclick = () => { setLang(b.dataset.lang); drawChrome(); view(); }));
}

// ---------- routeur ----------
function route() {
  drawChrome();
  const m = /^\/s\/([\w-]+)\/?$/.exec(location.pathname);
  if (m) return spacePage(m[1]);
  homePage();
}

// ================= ACCUEIL / CRÉATION =================
const homeForm = { names: ['', '', ''], me: 0, space: '' };
function homePage() {
  view = homePage;
  $('#who').textContent = '';
  const known = store.get('noel:spaces') || [];
  const f = homeForm;
  app.innerHTML = `
    <h1>${t('home.h1')}</h1>
    <p class="muted">${t('home.intro')}</p>
    ${known.length ? `<div class="card"><strong>${t('home.mySpaces')}</strong><div class="row" style="margin-top:8px">${known.map((s) => `<a class="btn" href="/s/${esc(s.id)}">${esc(s.name)}</a>`).join('')}</div></div>` : ''}
    <form class="card" id="create">
      <h2 style="margin-top:0">${t('home.create.h2')}</h2>
      <label for="sname">${t('home.create.name')}</label>
      <input id="sname" maxlength="40" value="${esc(f.space)}" placeholder="${esc(t('home.create.namePh'))}" required>
      <label>${t('home.create.people')} <span class="muted small">${t('home.create.peopleHint')}</span></label>
      <div class="namelist" id="names"></div>
      <button type="button" class="link" id="addname">${t('home.create.addPerson')}</button>
      <label for="me">${t('home.create.me')}</label>
      <select id="me"></select>
      <label for="pin">${t('home.create.pin')}</label>
      <input id="pin" type="password" inputmode="numeric" pattern="\\d{4}" minlength="4" maxlength="4" required>
      <p class="muted small">${t('home.create.pinHint')}</p>
      <button class="primary" type="submit">${t('home.create.submit')}</button>
    </form>`;

  const drawNames = () => {
    $('#names').innerHTML = f.names.map((n, i) => `
      <div class="row"><input data-i="${i}" maxlength="40" value="${esc(n)}" placeholder="${esc(t('home.create.firstName', { n: i + 1 }))}">
      ${f.names.length > 2 ? `<button type="button" class="link" data-del="${i}" aria-label="${esc(t('common.remove'))}">✕</button>` : ''}</div>`).join('');
    drawMe();
  };
  const drawMe = () => {
    const opts = f.names.map((n, i) => [n.trim(), i]).filter(([n]) => n);
    if (!opts.some(([, i]) => i === f.me)) f.me = opts[0]?.[1] ?? 0;
    $('#me').innerHTML = opts.map(([n, i]) => `<option value="${i}" ${i === f.me ? 'selected' : ''}>${esc(n)}</option>`).join('');
  };
  $('#sname').addEventListener('input', (e) => (f.space = e.target.value));
  $('#names').addEventListener('input', (e) => { if (e.target.dataset.i) { f.names[+e.target.dataset.i] = e.target.value; drawMe(); } });
  $('#names').addEventListener('click', (e) => { if (e.target.dataset.del) { f.names.splice(+e.target.dataset.del, 1); drawNames(); } });
  $('#me').addEventListener('change', (e) => (f.me = +e.target.value));
  $('#addname').onclick = () => { f.names.push(''); drawNames(); $$('#names input').at(-1).focus(); };
  drawNames();

  $('#create').onsubmit = async (e) => {
    e.preventDefault();
    const list = f.names.map((n, i) => [n.trim(), i]).filter(([n]) => n);
    const meIndex = list.findIndex(([, i]) => i === f.me);
    try {
      const r = await api('POST', '/api/spaces', { name: f.space, people: list.map(([n]) => n), meIndex, pin: $('#pin').value });
      store.set(sessKey(r.spaceId), { token: r.token, personId: r.personId });
      rememberSpace(r.spaceId, f.space.trim());
      Object.assign(f, { names: ['', '', ''], me: 0, space: '' });
      createdPage(r);
    } catch (err) { fail(err); }
  };
}

function createdPage(r) {
  view = () => createdPage(r);
  const share = `${location.origin}/s/${r.spaceId}`;
  app.innerHTML = `
    <h1>${t('created.h1')}</h1>
    <div class="card">
      <label>${t('created.share')}</label>
      <div class="copy"><input readonly value="${esc(share)}"><button data-copy="${esc(share)}">${t('common.copy')}</button></div>
      <p class="muted small">${t('created.shareHint')}</p>
      <p class="muted small">${t('created.organizer')}</p>
      <p class="hint">${t('created.pinWarn')}</p>
    </div>
    <a class="btn primary" href="/s/${esc(r.spaceId)}" style="background:var(--green);color:#fff">${t('created.enter')}</a>`;
  bindCopy();
}

function bindCopy() {
  $$('[data-copy]').forEach((b) => (b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast(t('common.copied')); }
    catch { b.previousElementSibling.select(); toast(t('common.copyFallback')); }
  }));
}

// ================= ESPACE =================
let S = null; // { id, token, state, tab, editing, joining }
let pollTimer;
const notFoundPage = (detail = '') => {
  view = () => notFoundPage(detail);
  app.innerHTML = `<h1>${t('space.notFound')}</h1>${detail ? `<p class="muted">${esc(detail)}</p>` : ''}<p><a href="/">${t('common.back')}</a></p>`;
};

async function spacePage(id) {
  const sess = store.get(sessKey(id));
  S = { id, token: sess?.token, tab: 'gifts', editing: null, joining: null, joinMode: null, state: null };
  if (!S.token) return pickPage();
  try { await refresh(); } catch (e) {
    if (e.status === 401) { store.del(sessKey(id)); S.token = null; return pickPage(); }
    if (e.status === 404) return notFoundPage();
    return fail(e);
  }
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (!S.editing && !S.joining && !document.hidden) refresh().catch(() => {}); }, 15000);
}

async function pickPage() {
  view = pickPage;
  $('#who').textContent = '';
  let pub;
  try { pub = await api('GET', `/api/spaces/${S.id}/public`); }
  catch (e) { return notFoundPage(e.code === 'space_not_found' ? '' : e.message); }
  rememberSpace(S.id, pub.name);
  app.innerHTML = `
    <h1>${esc(pub.name)}</h1>
    <p class="muted">${t('pick.who')}</p>
    <div class="people-pick">${pub.people.map((p) => `<button data-p="${p.id}">${esc(p.name)}${p.claimed ? ' <span class="small muted">🔒</span>' : ''}</button>`).join('')}</div>
    <p class="muted small">${t('pick.notListed')}</p>
    <div id="pinbox"></div>`;
  $$('[data-p]').forEach((b) => (b.onclick = () => {
    const p = pub.people.find((x) => x.id === +b.dataset.p);
    $('#pinbox').innerHTML = `
      <form class="card" id="pinf">
        <strong>${esc(p.name)}</strong>
        <label for="pin">${t(p.claimed ? 'pick.pinExisting' : 'pick.pinNew')}</label>
        <input id="pin" type="password" inputmode="numeric" pattern="\\d{4}" minlength="4" maxlength="4" autocomplete="off" required>
        <p class="muted small">${t(p.claimed ? 'pick.pinForgot' : 'pick.pinNewHint')}</p>
        <button class="primary">${t(p.claimed ? 'pick.enter' : 'pick.itsMe')}</button>
      </form>`;
    $('#pin').focus();
    $('#pinf').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await api('POST', `/api/spaces/${S.id}/claim`, { personId: p.id, pin: $('#pin').value });
        store.set(sessKey(S.id), { token: r.token, personId: r.personId });
        spacePage(S.id);
      } catch (err) { fail(err); }
    };
  }));
}

async function refresh() {
  S.state = await api('GET', `/api/spaces/${S.id}/state`, null, { token: S.token });
  if (!S.state.me.isAdmin && S.tab === 'admin') S.tab = 'gifts';
  rememberSpace(S.id, S.state.space.name);
  render();
}

const call = async (method, path, body, opts = {}) => {
  try {
    await api(method, `/api/spaces/${S.id}${path}`, body, { token: S.token, ...opts });
    await refresh();
    return true;
  } catch (e) { fail(e); return false; }
};

function render() {
  view = render;
  const st = S.state;
  $('#who').innerHTML = `${t('header.youAre', { name: esc(st.me.name) })} · <button class="link" id="logout">${t('header.notMe')}</button>`;
  $('#logout').onclick = async () => {
    await api('POST', `/api/spaces/${S.id}/logout`, null, { token: S.token }).catch(() => {});
    store.del(sessKey(S.id)); spacePage(S.id);
  };
  const owe = st.lines.filter((l) => l.net < 0).reduce((s, l) => s - l.net, 0);
  const get = st.lines.filter((l) => l.net > 0).reduce((s, l) => s + l.net, 0);
  app.innerHTML = `
    <h1>${esc(st.space.name)}</h1>
    <div class="row muted small">
      ${owe ? `<span>${t('summary.owe', { amount: eur(owe) })}</span>` : ''}
      ${get ? `<span>${t('summary.get', { amount: eur(get) })}</span>` : ''}
      ${!owe && !get ? `<span>${t('summary.even')}</span>` : ''}
    </div>
    <nav class="tabs">
      <button data-tab="gifts" class="${S.tab === 'gifts' ? 'on' : ''}">${t('tab.gifts')}</button>
      <button data-tab="money" class="${S.tab === 'money' ? 'on' : ''}">${t('tab.money')}</button>
      ${st.me.isAdmin ? `<button data-tab="admin" class="${S.tab === 'admin' ? 'on' : ''}">${t('tab.admin')}</button>` : ''}
    </nav>
    <section id="tab"></section>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; S.editing = null; S.joining = null; render(); }));
  ({ gifts: giftsTab, money: moneyTab, admin: adminTab })[S.tab]($('#tab'));
}

// ---------- onglet Cadeaux ----------
const parsePct = (s) => {
  const n = Number(String(s).replace(/[\s%]/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 100) : null;
};
const decimalSep = () => (lang === 'en' ? '.' : ',');
const fmtEur = (c) => (c / 100).toFixed(2).replace('.', decimalSep()); // pour pré-remplir un champ
const pct = (bp) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 2 }).format(bp / 10000);
// Valeur saisie → { mode, value } pour l'API, ou null si invalide
const readContribution = (mode, raw) => {
  const value = mode === 'amount' ? parseEur(raw) : parsePct(raw);
  return value ? { mode, value } : null;
};
const contribCents = (amount, c) => (c.mode === 'amount' ? c.value : Math.round((amount * c.value) / 10000));
// « A, B et C » dans la langue courante
const andList = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ${t('common.and')} ${parts.at(-1)}` : parts[0]);

function giftsTab(el) {
  const st = S.state, me = st.me.id;
  if (S.editing) return giftForm(el);
  const gifts = st.gifts;
  el.innerHTML = `
    <div class="row spread"><span class="muted small">${t('gifts.count', { n: gifts.length })}
    <span title="${esc(t('gifts.countHint'))}">ⓘ</span></span>
    <button class="primary" id="add">${t('gifts.add')}</button></div>
    ${gifts.length ? '' : `<div class="card muted">${t('gifts.empty')}</div>`}
    ${gifts.map((g) => giftCard(g, st, me)).join('')}`;

  $('#add').onclick = () => { S.editing = { id: null, title: '', amount: '', payers: [{ id: me, amount: '' }], recipients: new Set(), note: '', locked: false, myMode: '', myValue: '',
    createdBy: me, visibility: 'all', audience: new Set() }; render(); };
  $$('[data-join]').forEach((b) => (b.onclick = () => { S.joining = +b.dataset.join; S.joinMode = null; render(); }));
  $$('[data-leave]').forEach((b) => (b.onclick = () => call('POST', `/gifts/${b.dataset.leave}/leave`, {})));
  $$('[data-kick]').forEach((b) => (b.onclick = () => {
    const [gid, pid] = b.dataset.kick.split(':').map(Number);
    if (confirm(t('confirm.kick', { name: names([pid], st.people) }))) call('POST', `/gifts/${gid}/leave`, { personId: pid });
  }));
  $$('[data-delete]').forEach((b) => (b.onclick = () => { if (confirm(t('confirm.deleteGift'))) call('DELETE', `/gifts/${b.dataset.delete}`); }));
  $$('[data-edit]').forEach((b) => (b.onclick = () => {
    const g = gifts.find((x) => x.id === +b.dataset.edit);
    S.editing = { id: g.id, title: g.title, amount: fmtEur(g.amountCents),
      payers: g.payers.map((p) => ({ id: p.id, amount: fmtEur(p.amountCents) })),
      recipients: new Set(g.recipients), note: g.note, locked: g.locked, participants: g.participants,
      createdBy: g.createdBy, visibility: g.visibility, audience: new Set(g.audience) };
    render();
  }));
  if (S.joining) bindJoinForm(gifts.find((g) => g.id === S.joining), me);
}

function giftCard(g, st, me) {
  const mine = g.participants.find((p) => p.id === me);
  const myPay = g.payers.find((p) => p.id === me); // j'ai avancé de l'argent : ma part est déjà comptée
  const canChange = !g.locked || g.canEdit;
  const who = (id) => (id === me ? t('common.you') : esc(names([id], st.people)));
  const multi = g.payers.length > 1;
  const payers = andList(g.payers.map((p) => `${who(p.id)}${multi ? ` (${eur(p.amountCents)})` : ''}`));
  // Barre : ce que remboursent les participants (vert) + la part qui reste aux payeurs (doré) = 100 % du prix
  const pctCovered = Math.round((100 * g.coveredCents) / g.amountCents);
  return `
  <article class="card">
    <div class="row spread">
      <span class="gift-title">${esc(g.title)}</span>
      <span class="amount">${eur(g.amountCents)}</span>
    </div>
    <div class="muted small">${t('card.for', { names: esc(names(g.recipients, st.people)) })} · ${t('card.paidBy', { payers })}
      ${g.locked ? ` · <span class="tag">${t('card.locked')}</span>` : ''}</div>
    ${g.visibility === 'except' ? `<div class="muted small">${t('card.alsoHidden', { names: esc(names(g.audience, st.people)) })}</div>` : ''}
    ${g.visibility === 'only' ? `<div class="muted small">${t('card.onlyVisible', { names: esc(names(g.audience, st.people)) })}</div>` : ''}
    ${g.note ? `<p class="small" style="margin:8px 0 0">${esc(g.note)}</p>` : ''}
    <div class="bar" title="${esc(t('card.barTitle', { covered: eur(g.coveredCents), rest: eur(g.payerRestCents) }))}">
      <span style="width:${pctCovered}%"></span><span class="payers" style="width:${100 - pctCovered}%"></span>
    </div>
    <div class="small muted">${t('card.whoPays')}</div>
    <div class="chips" style="margin-top:6px">
      ${g.payers.map((p) => `
        <span class="chip payer ${p.id === me ? 'on' : ''}" style="cursor:default" title="${esc(multi ? t('card.advanced', { amount: eur(p.amountCents) }) : t('card.advancedAll'))}">💳 ${esc(names([p.id], st.people))}
          <span class="w">${eur(p.restCents)}</span></span>`).join('')}
      ${g.participants.map((p) => `
        <span class="chip ${p.id === me ? 'on' : ''}" style="cursor:default">${esc(names([p.id], st.people))}
          <span class="w">${p.mode === 'percent' ? `${pct(p.value)} · ` : ''}${eur(p.shareCents)}</span>
          ${g.canEdit && p.id !== me ? `<button class="link" data-kick="${g.id}:${p.id}" aria-label="${esc(t('common.remove'))}" style="padding:0 0 0 6px">✕</button>` : ''}
        </span>`).join('')}
    </div>
    <p class="small muted" style="margin:6px 0 0">${t(multi ? 'card.payerLegendMulti' : 'card.payerLegend')}</p>
    ${S.joining === g.id ? joinForm(g, mine) : `
    <div class="row spread" style="margin-top:12px">
      <span class="small">${myPay
        ? `<span class="mine">${t('card.myPay', { advanced: eur(myPay.amountCents), share: eur(myPay.restCents) })}</span>`
          + (mine ? ` <span class="owe">${t('card.extra', { amount: eur(mine.shareCents) })}</span>` : '')
        : mine ? `<span class="mine">${t('card.myShare', { amount: eur(mine.shareCents) })}</span>`
        : `<span class="muted">${t('card.notIn')}</span>`}</span>
      <span class="row">
        ${myPay ? (mine ? `<button class="link" data-leave="${g.id}">${t('card.removeMine')}</button>` : '')
          : canChange ? (mine
            ? `<button class="link" data-join="${g.id}">${t('card.editMine')}</button><button class="link" data-leave="${g.id}">${t('card.leave')}</button>`
            : `<button data-join="${g.id}">${t('card.join')}</button>`) : ''}
        ${g.canEdit ? `<button class="link" data-edit="${g.id}">${t('common.edit')}</button><button class="link danger" data-delete="${g.id}">${t('common.delete')}</button>` : ''}
      </span>
    </div>`}
  </article>`;
}

function joinForm(g, mine) {
  const mode = S.joinMode || mine?.mode || 'amount';
  const val = mine && mine.mode === mode
    ? (mode === 'amount' ? fmtEur(mine.value) : String(mine.value / 100).replace('.', decimalSep()))
    : '';
  return `
  <form class="join" id="jf">
    <strong class="small">${t('join.title')}</strong>
    <div class="row" style="margin-top:8px">
      <span class="seg">
        <button type="button" class="${mode === 'amount' ? 'on' : ''}" data-mode="amount">${t('join.amount')}</button>
        <button type="button" class="${mode === 'percent' ? 'on' : ''}" data-mode="percent">${t('join.percent')}</button>
      </span>
      <input id="jv" inputmode="decimal" value="${esc(val)}" placeholder="${mode === 'amount' ? '20' : '25'}" style="width:110px" required>
      <span>${mode === 'amount' ? '€' : '%'}</span>
      <span class="small muted" id="jprev"></span>
    </div>
    <div class="row" style="margin-top:10px">
      <button class="primary">${t('join.submit')}</button><button type="button" id="jcancel">${t('common.cancel')}</button>
    </div>
  </form>`;
}

function bindJoinForm(g, me) {
  if (!g) { S.joining = null; return; }
  const mine = g.participants.find((p) => p.id === me);
  const othersCents = g.coveredCents - (mine?.shareCents || 0);
  const free = g.amountCents - othersCents;
  const mode = S.joinMode || mine?.mode || 'amount';
  const preview = () => {
    const c = readContribution(mode, $('#jv').value);
    const cents = c ? contribCents(g.amountCents, c) : 0;
    $('#jprev').innerHTML = !c ? t('join.free', { amount: eur(free) })
      : cents > free ? `<span class="owe">${t('join.tooMuch', { amount: eur(free) })}</span>`
      : `${mode === 'percent' ? t('join.ie', { amount: eur(cents) }) : ''}${t('join.left', { amount: eur(free - cents) })}`;
  };
  $$('[data-mode]').forEach((b) => (b.onclick = () => { S.joinMode = b.dataset.mode; render(); }));
  $('#jv').oninput = preview; preview(); $('#jv').focus();
  $('#jcancel').onclick = () => { S.joining = null; S.joinMode = null; render(); };
  $('#jf').onsubmit = async (e) => {
    e.preventDefault();
    const c = readContribution(mode, $('#jv').value);
    if (!c) return toast(t(mode === 'amount' ? 'toast.amountInvalid' : 'join.badPercent'), true);
    S.joining = null; S.joinMode = null;
    if (await call('POST', `/gifts/${g.id}/join`, c)) toast(t('join.saved'));
    else { S.joining = g.id; S.joinMode = mode; render(); }
  };
}

function giftForm(el) {
  const st = S.state, me = st.me.id, f = S.editing;
  const others = st.people.filter((p) => p.id !== me);
  const participating = new Set((f.participants || []).map((p) => p.id));
  const draw = () => {
    const hidden = [...f.recipients];
    const isPayer = (id) => f.payers.some((p) => p.id === id);
    const multi = f.payers.length > 1;
    const iAmPayer = isPayer(me); // un payeur ne déclare pas de participation : avoir avancé, c'est déjà participer
    // Personnes possibles pour la ligne i : pas destinataire, pas déjà payeur ailleurs, pas déjà participant
    const candidates = (i) => st.people.filter((p) => !f.recipients.has(p.id)
      && (p.id === f.payers[i]?.id || !isPayer(p.id)) && !participating.has(p.id));
    const spare = st.people.filter((p) => !f.recipients.has(p.id) && !isPayer(p.id) && !participating.has(p.id));
    // Même règle que le serveur (canSee) pour annoncer qui verra le cadeau
    const sees = (id) => !f.recipients.has(id) && (isPayer(id) || id === f.createdBy || participating.has(id)
      || (f.visibility === 'except' ? !f.audience.has(id) : f.visibility === 'only' ? f.audience.has(id) : true));
    const watchers = st.people.filter((p) => p.id !== me && sees(p.id));
    const alsoHidden = st.people.filter((p) => p.id !== me && !f.recipients.has(p.id) && !sees(p.id));
    const seg = (active, attr, value, label) => `<button type="button" class="${active ? 'on' : ''}" ${attr}="${value}">${label}</button>`;
    el.innerHTML = `
      <form class="card" id="gf">
        <h2 style="margin-top:0">${t(f.id ? 'form.edit' : 'form.new')}</h2>
        <label for="t">${t('form.what')}</label>
        <input id="t" maxlength="80" value="${esc(f.title)}" placeholder="${esc(t('form.whatPh'))}" required>
        <label for="a">${t('form.howMuch')}</label>
        <input id="a" inputmode="decimal" value="${esc(f.amount)}" placeholder="${fmtEur(5990)}" required>
        <label>${t('form.forWho')} <span class="muted small">${t('form.forWhoHint')}</span></label>
        <div class="chips">${others.map((p) => {
          const off = isPayer(p.id) || participating.has(p.id);
          return `<button type="button" class="chip rec ${f.recipients.has(p.id) ? 'on' : ''} ${off ? 'off' : ''}" data-rec="${p.id}" aria-pressed="${f.recipients.has(p.id)}"
            title="${esc(isPayer(p.id) ? t('form.payerNoRecipient') : participating.has(p.id) ? t('form.alreadyIn') : '')}">${esc(p.name)}</button>`;
        }).join('')}</div>
        <label>${t('form.whoPaid')}${multi ? ` <span class="muted small">${t('form.whoPaidMulti')}</span>` : ''}</label>
        ${f.payers.map((py, i) => `
          <div class="row" style="margin-bottom:6px">
            <select data-pi="${i}" style="flex:1">${candidates(i).map((p) => `<option value="${p.id}" ${p.id === py.id ? 'selected' : ''}>${esc(p.name)}${p.id === me ? ` ${t('form.me')}` : ''}</option>`).join('')}</select>
            ${multi ? `<input data-pa="${i}" inputmode="decimal" value="${esc(py.amount)}" placeholder="${esc(t('form.amountPh'))}" style="width:110px"> €
              <button type="button" class="link" data-prm="${i}" aria-label="${esc(t('form.removePayer'))}">✕</button>` : ''}
          </div>`).join('')}
        ${spare.length ? `<button type="button" class="link" id="addpayer">${t('form.addPayer')}</button>` : ''}
        ${multi ? '<p class="small" id="paysum" style="margin:4px 0 0"></p>' : ''}
        <label>${t('form.whoSees')}</label>
        <span class="seg">
          ${seg(f.visibility === 'all', 'data-vis', 'all', t('vis.all'))}
          ${seg(f.visibility === 'except', 'data-vis', 'except', t('vis.except'))}
          ${seg(f.visibility === 'only', 'data-vis', 'only', t('vis.only'))}
        </span>
        ${f.visibility !== 'all' ? `<div class="chips" style="margin-top:8px">${st.people.filter((p) => !f.recipients.has(p.id) && p.id !== me).map((p) => {
          // Payeur, créateur et participants doivent forcément voir le cadeau
          const forced = isPayer(p.id) || p.id === f.createdBy || participating.has(p.id);
          const on = f.visibility === 'only' ? forced || f.audience.has(p.id) : !forced && f.audience.has(p.id);
          const why = t(isPayer(p.id) ? 'form.payerSees' : p.id === f.createdBy ? 'form.creatorSees' : 'form.participantSees');
          return `<button type="button" class="chip ${f.visibility === 'except' ? 'rec' : ''} ${on ? 'on' : ''} ${forced ? 'off' : ''}" data-aud="${p.id}" aria-pressed="${on}" title="${forced ? esc(why) : ''}">${esc(p.name)}</button>`;
        }).join('')}</div>
        <p class="muted small" style="margin:6px 0 0">${t(f.visibility === 'except' ? 'form.exceptHint' : 'form.onlyHint')}</p>` : ''}
        ${!f.id && !iAmPayer ? `
          <label>${t('form.myPart')} <span class="muted small">${t('form.optional')}</span></label>
          <div class="row">
            <span class="seg">
              ${seg(!f.myMode, 'data-my', '', t('form.none'))}
              ${seg(f.myMode === 'amount', 'data-my', 'amount', t('join.amount'))}
              ${seg(f.myMode === 'percent', 'data-my', 'percent', t('join.percent'))}
            </span>
            ${f.myMode ? `<input id="myv" inputmode="decimal" value="${esc(f.myValue)}" style="width:110px" required> ${f.myMode === 'amount' ? '€' : '%'}` : ''}
          </div>` : ''}
        <p class="muted small" style="margin-top:12px">${t(multi ? 'form.explainMulti' : 'form.explainSolo')}</p>
        <label for="n">${t('form.note')} <span class="muted small">${t('form.noteHint')}</span></label>
        <textarea id="n" maxlength="300">${esc(f.note)}</textarea>
        <label class="row" style="font-weight:500"><input type="checkbox" id="lk" ${f.locked ? 'checked' : ''}>
          ${t('form.lock')}</label>
        ${hidden.length ? `<div class="hint">${t('form.hiddenFrom', { n: hidden.length, names: esc(names(hidden, st.people)) })}
          ${alsoHidden.length ? `<br>${t('form.alsoHidden', { names: esc(alsoHidden.map((p) => p.name).join(', ')) })}` : ''}
          <br><span class="small">${watchers.length ? t('form.visibleTo', { names: esc(watchers.map((p) => p.name).join(', ')) }) : t('form.visibleToOnlyYou')}</span></div>`
          : `<div class="hint">${t('form.needRecipient')}</div>`}
        <div class="row" style="margin-top:16px">
          <button class="primary">${t(f.id ? 'common.save' : 'common.add')}</button>
          <button type="button" id="cancel">${t('common.cancel')}</button>
        </div>
      </form>`;
    const keep = () => {
      f.title = $('#t').value; f.amount = $('#a').value; f.note = $('#n').value; f.locked = $('#lk').checked;
      if ($('#myv')) f.myValue = $('#myv').value;
      $$('[data-pa]').forEach((i) => (f.payers[+i.dataset.pa].amount = i.value));
    };
    // Total avancé par les payeurs, comparé au prix (mis à jour à la frappe, sans tout redessiner)
    const paySum = () => {
      if (!$('#paysum')) return;
      const price = parseEur($('#a').value), sum = f.payers.reduce((s, p) => s + (parseEur(p.amount) || 0), 0);
      $('#paysum').innerHTML = `${t('form.paySum', { sum: eur(sum) })}${price ? ` ${t('form.payOf', { price: eur(price) })}` : ''}
        ${price && sum !== price ? ` <span class="owe">· ${sum < price ? t('form.payMissing', { amount: eur(price - sum) }) : t('form.payOver', { amount: eur(sum - price) })}</span>` : price ? ' ✔' : ''}`;
    };
    $$('[data-pi]').forEach((s) => (s.onchange = () => {
      keep(); f.payers[+s.dataset.pi].id = +s.value;
      if (isPayer(me)) f.myMode = '';
      draw();
    }));
    $$('[data-pa]').forEach((i) => (i.oninput = () => { f.payers[+i.dataset.pa].amount = i.value; paySum(); }));
    $$('[data-prm]').forEach((b) => (b.onclick = () => { keep(); f.payers.splice(+b.dataset.prm, 1); draw(); }));
    if ($('#addpayer')) $('#addpayer').onclick = () => { keep(); f.payers.push({ id: spare[0].id, amount: '' }); if (isPayer(me)) f.myMode = ''; draw(); };
    $('#a').addEventListener('input', paySum);
    paySum();
    $$('[data-rec]').forEach((c) => (c.onclick = () => {
      const id = +c.dataset.rec; if (isPayer(id) || participating.has(id)) return;
      keep(); f.recipients.has(id) ? f.recipients.delete(id) : f.recipients.add(id); draw();
    }));
    $$('[data-my]').forEach((b) => (b.onclick = () => { keep(); if (f.myMode !== b.dataset.my) f.myValue = ''; f.myMode = b.dataset.my; draw(); }));
    // Changer de mode vide la liste : « masquer à X » et « montrer à X » sont des choix opposés
    $$('[data-vis]').forEach((b) => (b.onclick = () => { keep(); if (f.visibility !== b.dataset.vis) f.audience = new Set(); f.visibility = b.dataset.vis; draw(); }));
    $$('[data-aud]').forEach((c) => (c.onclick = () => {
      const id = +c.dataset.aud;
      if (isPayer(id) || id === f.createdBy || participating.has(id)) return;
      keep(); f.audience.has(id) ? f.audience.delete(id) : f.audience.add(id); draw();
    }));
    $('#cancel').onclick = () => { S.editing = null; render(); };
    $('#gf').onsubmit = async (e) => {
      e.preventDefault(); keep();
      const amountCents = parseEur(f.amount);
      if (!amountCents) return toast(t('toast.amountInvalid'), true);
      if (!f.recipients.size) return toast(t('form.needRecipient'), true);
      if (f.visibility === 'except' && !alsoHidden.length) f.visibility = 'all'; // plus personne à masquer
      // Un seul payeur : il a tout avancé. Plusieurs : chacun son montant, le total doit faire le prix.
      const payers = multi ? f.payers.map((p) => ({ id: p.id, amountCents: parseEur(p.amount) })) : [{ id: f.payers[0].id }];
      if (multi) {
        if (payers.some((p) => !p.amountCents)) return toast(t('toast.payerAmounts'), true);
        const sum = payers.reduce((s, p) => s + p.amountCents, 0);
        if (sum !== amountCents) return toast(t('toast.payersSum', { advanced: eur(sum), price: eur(amountCents) }), true);
      }
      const body = { title: f.title, amountCents, payers, recipientIds: [...f.recipients], note: f.note, locked: f.locked,
        visibility: f.visibility, audienceIds: [...f.audience] };
      if (!f.id && f.myMode && !iAmPayer) {
        body.myContribution = readContribution(f.myMode, f.myValue);
        if (!body.myContribution) return toast(t('toast.myPartInvalid'), true);
      }
      const editing = S.editing;
      S.editing = null;
      const ok = await call(f.id ? 'PUT' : 'POST', f.id ? `/gifts/${f.id}` : '/gifts', body);
      if (ok) toast(t(f.id ? 'toast.giftEdited' : 'toast.giftAdded'));
      else { S.editing = editing; render(); }
    };
  };
  draw();
}

// ---------- onglet Comptes ----------
function moneyTab(el) {
  const st = S.state, me = st.me.id;
  const who = (id) => esc(names([id], st.people));
  // Détail par personne (mode « entre deux ») à partir des cadeaux que je vois
  const detail = (other) => {
    const rows = [];
    for (const g of st.gifts) {
      // owes : part de chaque participation due à chaque payeur (au prorata de ce qu'il a avancé)
      const pOther = g.participants.find((p) => p.id === other), pMe = g.participants.find((p) => p.id === me);
      if (pOther?.owes[me]) rows.push(t('money.d.owesYou', { gift: esc(g.title), name: who(other), amount: eur(pOther.owes[me]) }));
      if (pMe?.owes[other]) rows.push(t('money.d.youOwe', { gift: esc(g.title), name: who(other), amount: eur(pMe.owes[other]) }));
    }
    for (const p of st.payments) {
      if (p.fromId === me && p.toId === other) rows.push(t('money.d.youPaid', { amount: eur(p.amountCents) }));
      if (p.fromId === other && p.toId === me) rows.push(t('money.d.youGot', { amount: eur(p.amountCents) }));
    }
    return rows;
  };
  el.innerHTML = `
    <p class="muted small">${t(st.space.simplify ? 'money.modeSimple' : 'money.modePair')}</p>
    ${st.lines.length ? st.lines.map((l) => {
      const d = st.space.simplify ? [] : detail(l.personId);
      return `
      <div class="card">
        <div class="row spread">
          <span>${l.net < 0 ? t('money.youOwe', { amount: eur(-l.net), name: who(l.personId) })
                            : t('money.owesYou', { amount: eur(l.net), name: who(l.personId) })}</span>
          <button data-settle="${l.personId}" data-net="${l.net}">${t(l.net < 0 ? 'money.paid' : 'money.received')}</button>
        </div>
        ${d.length ? `<details class="small muted" style="margin-top:6px"><summary>${t('money.detail')}</summary><ul style="margin:6px 0">${d.map((r) => `<li>${r}</li>`).join('')}</ul></details>` : ''}
      </div>`;
    }).join('') : `<div class="card ok">${t('money.none')}</div>`}
    <h2>${t('money.payments')}</h2>
    ${st.payments.length ? st.payments.map((p) => `
      <div class="card row spread small">
        <span>${p.fromId === me ? t('money.youPaid', { amount: eur(p.amountCents), name: who(p.toId) }) : t('money.paidYou', { amount: eur(p.amountCents), name: who(p.fromId) })}
        <span class="muted">· ${new Date(p.createdAt).toLocaleDateString(locale())} · ${t('money.recordedBy', { name: p.recordedBy === me ? t('common.you') : who(p.recordedBy) })}</span></span>
        <button class="link danger" data-unpay="${p.id}">${t('common.cancel')}</button>
      </div>`).join('') : `<p class="muted small">${t('money.noPayments')}</p>`}`;
  $$('[data-settle]').forEach((b) => (b.onclick = () => {
    const other = +b.dataset.settle, net = +b.dataset.net;
    const v = prompt(t(net < 0 ? 'money.promptPaid' : 'money.promptGot', { name: names([other], st.people) }), fmtEur(Math.abs(net)));
    if (v === null) return;
    const amountCents = parseEur(v);
    if (!amountCents) return toast(t('toast.amountInvalid'), true);
    call('POST', '/payments', net < 0 ? { fromId: me, toId: other, amountCents } : { fromId: other, toId: me, amountCents });
  }));
  $$('[data-unpay]').forEach((b) => (b.onclick = () => { if (confirm(t('confirm.unpay'))) call('DELETE', `/payments/${b.dataset.unpay}`); }));
}

// ---------- onglet Admin ----------
async function adminTab(el) {
  let a;
  try { a = await api('GET', `/api/spaces/${S.id}/admin`, null, { token: S.token }); }
  catch (e) {
    if (e.status === 403) { S.tab = 'gifts'; render(); }
    return fail(e);
  }
  const me = S.state.me.id;
  const share = `${location.origin}/s/${S.id}`;
  const acall = async (m, p, b) => {
    try { await api(m, `/api/spaces/${S.id}/admin${p}`, b, { token: S.token }); await refresh(); } catch (e) { fail(e); }
  };
  el.innerHTML = `
    <div class="card">
      <label style="margin-top:0">${t('admin.share')}</label>
      <div class="copy"><input readonly value="${esc(share)}"><button data-copy="${esc(share)}">${t('common.copy')}</button></div>
      <p class="muted small">${t('admin.you')}</p>
    </div>
    <h2>${t('admin.people')}</h2>
    ${a.people.map((p) => `
      <div class="card row spread">
        <span><strong>${esc(p.name)}</strong>${p.admin ? ` <span class="tag">${t('admin.organizer')}</span>` : ''} <span class="muted small">${t(p.claimed ? 'admin.claimed' : 'admin.notYet')}</span></span>
        <span class="row">
          <button class="link" data-ren="${p.id}">${t('admin.rename')}</button>
          ${p.claimed && p.id !== me ? `<button class="link" data-reset="${p.id}">${t('admin.reset')}</button>` : ''}
          ${p.id !== me ? `<button class="link danger" data-rm="${p.id}">${t('common.delete')}</button>` : ''}
        </span>
      </div>`).join('')}
    <form class="row" id="addp"><input id="np" maxlength="40" placeholder="${esc(t('admin.newName'))}" style="flex:1"><button class="primary">${t('common.add')}</button></form>
    <h2>${t('admin.calc')}</h2>
    <div class="card">
      <label class="row" style="font-weight:500;margin-top:0"><input type="radio" name="mode" value="0" ${a.simplify ? '' : 'checked'}>
        <span>${t('admin.modePair')}</span></label>
      <label class="row" style="font-weight:500"><input type="radio" name="mode" value="1" ${a.simplify ? 'checked' : ''}>
        <span>${t('admin.modeSimple')}</span></label>
    </div>`;
  bindCopy();
  $$('[data-ren]').forEach((b) => (b.onclick = () => {
    const p = a.people.find((x) => x.id === +b.dataset.ren);
    const n = prompt(t('admin.promptRename'), p.name); if (n) acall('PUT', `/people/${p.id}`, { name: n });
  }));
  $$('[data-reset]').forEach((b) => (b.onclick = () => { if (confirm(t('confirm.reset'))) acall('POST', `/people/${b.dataset.reset}/reset`); }));
  $$('[data-rm]').forEach((b) => (b.onclick = () => { if (confirm(t('confirm.removePerson'))) acall('DELETE', `/people/${b.dataset.rm}`); }));
  $('#addp').onsubmit = async (e) => {
    e.preventDefault();
    const n = $('#np').value.trim(); if (!n) return;
    if (!confirm(t('confirm.addPerson', { name: n }))) return;
    await acall('POST', '/people', { name: n });
  };
  $$('[name=mode]').forEach((r) => (r.onchange = () => acall('PUT', '', { simplify: r.value === '1' })));
}

route();
