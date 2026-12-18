// Joins the two halves: content from data/, look from design/. This is the only file that knows both.
import { applyTokens, loadJSON } from './tokens.js';
import { renderCard, formatMonth } from './card.js';
import { createWorld } from './world.js';

const $ = (id) => document.getElementById(id);

// Language: English by default; ?lang=es (or the last choice) switches to the Spanish file in data/.
const params = new URLSearchParams(location.search);
const lang = (params.get('lang') || localStorage.getItem('lang') || 'en') === 'es' ? 'es' : 'en';
let ui = {};

// Spanish overlays the English content by key; sources and dates always come from the base file.
function withTranslation(base, es) {
  const notes = es.meta?.credit_notes || {};
  return {
    ...base,
    lang: 'es',
    ui: { ...base.ui, ...es.ui },
    meta: { ...base.meta, ...es.meta, credits: base.meta.credits.map((c) => ({ ...c, note: notes[c.url] ?? c.note })) },
    tags: { ...base.tags, ...es.tags },
    glossary: { ...base.glossary, ...es.glossary },
    termLabels: es.terms || {},
    events: base.events.map((e) => ({ ...e, ...(es.events?.[e.id] || {}) })),
  };
}

function applyUi(strings, current) {
  ui = strings;
  document.documentElement.lang = current;
  $('credits-open').textContent = ui.credits;
  $('credits-title').textContent = ui.credits;
  $('credits-close').textContent = ui.close;
  $('view-toggle').textContent = ui.listView;
  document.querySelector('.hint').textContent = ui.hint;
  $('ticks').setAttribute('aria-label', ui.months);
  const sw = $('lang-toggle');
  sw.textContent = ui.langSwitch;
  sw.setAttribute('aria-label', ui.langSwitchLabel);
  sw.title = ui.langSwitchLabel;
}
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

async function main() {
  const [base, tokens] = await Promise.all([loadJSON('data/timeline.json'), loadJSON('design/tokens.json')]);
  applyTokens(tokens);
  const data = lang === 'es' ? withTranslation(base, await loadJSON('data/timeline.es.json')) : { ...base, lang: 'en' };
  applyUi(data.ui, data.lang);

  const { meta, events } = data;
  $('title').textContent = meta.title;
  $('subtitle').textContent = `${meta.subtitle} · ${data.ui.updated} ${meta.updated}`;
  $('tldr').textContent = meta.tldr;
  renderCredits(meta);
  document.title = meta.title;

  // Month ticks at the bottom.
  $('ticks').innerHTML = events.map((e) =>
    `<a href="#${e.id}" style="--tag: var(--tag-${e.tags[0]})" title="${e.title}">${formatMonth(e.date, data.lang)}</a>`).join('');
  const ticks = [...$('ticks').children];

  // The list view gets its own copy of the cards, so both views can live side by side.
  $('list').innerHTML = '<ol></ol>';
  events.forEach((e) => {
    const li = document.createElement('li');
    li.appendChild(renderCard(e, data));
    $('list').firstChild.appendChild(li);
  });

  const startIndex = Math.max(0, events.findIndex((e) => `#${e.id}` === location.hash));
  const wantList = new URLSearchParams(location.search).get('view') === 'list';
  if (!hasWebGL()) { setList(true); $('view-toggle').hidden = true; return; }

  const cards = events.map((e) => renderCard(e, data));
  const colors = events.map((e) => tokens.tags[e.tags[0]]);
  const world = createWorld({ webglHost: $('webgl'), cssHost: $('css'), tokens, cards, colors, reducedMotion });
  world.goTo(startIndex);
  if (wantList) setList(true);

  world.onActive((i) => {
    cards.forEach((c, j) => c.classList.toggle('is-active', i === j));
    ticks.forEach((t, j) => t.classList.toggle('is-active', i === j));
    history.replaceState(null, '', `#${events[i].id}`);
    $('sr').textContent = `${formatMonth(events[i].date, data.lang)}: ${events[i].title}`;
  });

  // ---- Input: wheel, touch, keys, clicks. Wheel and touch glide, then snap to the nearest event. ----
  let snapTimer;
  const glide = (delta) => {
    if (document.body.classList.contains('is-list') || creditsOpen()) return;
    world.nudge(delta);
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => world.snap(), 220);
  };
  addEventListener('wheel', (e) => glide(e.deltaY * 0.00012), { passive: true });
  let touchY = null;
  addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  addEventListener('touchmove', (e) => { glide((touchY - e.touches[0].clientY) * 0.0004); touchY = e.touches[0].clientY; }, { passive: true });

  addEventListener('keydown', (e) => {
    if (document.body.classList.contains('is-list') || creditsOpen()) return;
    const keys = { ArrowDown: 1, ArrowRight: 1, j: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, k: -1, PageUp: -1 };
    if (e.key in keys) { e.preventDefault(); world.goTo(world.active + keys[e.key]); }
    if (e.key === 'Home') world.goTo(0);
    if (e.key === 'End') world.goTo(events.length - 1);
  });

  // Chrome does not hit-test the CSS3D cards (their transforms are tiny-scaled), so clicks never reach
  // the links on the card. Find the link under the pointer by its on-screen box instead.
  const linkAt = (x, y) => [...cards[world.active].querySelectorAll('a')].find((a) => {
    const r = a.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
  let hovered = null;
  addEventListener('pointermove', (e) => {
    if (document.body.classList.contains('is-list') || creditsOpen()) return;
    const a = e.target.closest('header, nav, dialog') ? null : linkAt(e.clientX, e.clientY);
    if (a === hovered) return;
    hovered?.classList.remove('is-hover');
    hovered = a || null;
    hovered?.classList.add('is-hover');
    document.body.style.cursor = hovered ? 'pointer' : '';
  });
  addEventListener('click', (e) => {
    if (document.body.classList.contains('is-list') || creditsOpen() || e.target.closest('a, button, header, nav, dialog')) return;
    const a = linkAt(e.clientX, e.clientY);
    if (a) window.open(a.href, '_blank', 'noopener');
  });

  ticks.forEach((t, i) => t.addEventListener('click', (e) => { e.preventDefault(); setList(false); world.goTo(i); }));
  cards.forEach((c, i) => {
    c.addEventListener('click', (e) => { if (!e.target.closest('a')) world.goTo(i); });
    c.addEventListener('focus', () => world.goTo(i));
  });
}

function renderCredits(meta) {
  const list = $('credits-list');
  for (const c of meta.credits || []) {
    const li = document.createElement('li');
    const a = Object.assign(document.createElement('a'), { href: c.url, target: '_blank', rel: 'noopener', textContent: c.label });
    li.appendChild(a);
    if (c.note) li.append(Object.assign(document.createElement('span'), { textContent: c.note }));
    list.appendChild(li);
  }
  $('credits-note').textContent = meta.credits_note || '';
  $('credits-open').hidden = !(meta.credits || []).length;
}

const creditsOpen = () => $('credits').open;

function setList(on) {
  document.body.classList.toggle('is-list', on);
  $('list').hidden = !on;
  $('view-toggle').textContent = on ? ui.view3d : ui.listView;
  $('view-toggle').setAttribute('aria-pressed', String(on));
}

function hasWebGL() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

$('lang-toggle').addEventListener('click', () => {
  const next = lang === 'es' ? 'en' : 'es';
  localStorage.setItem('lang', next);
  const q = new URLSearchParams(location.search);
  if (next === 'es') q.set('lang', 'es'); else q.delete('lang');
  location.search = q.toString() ? `?${q}` : '';
});
$('credits-open').addEventListener('click', () => $('credits').showModal());
$('credits-close').addEventListener('click', () => $('credits').close());
$('credits').addEventListener('click', (e) => { if (e.target === $('credits')) $('credits').close(); });
$('view-toggle').addEventListener('click', () => setList(!document.body.classList.contains('is-list')));

main().catch((err) => {
  document.body.innerHTML = `<p style="padding:2rem">Could not load the timeline: ${err.message}.<br>
    Serve the folder over http (for example <code>python3 -m http.server</code>); browsers block JSON on file://.</p>`;
});
