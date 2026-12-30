import { SECTIONS, filter, mapsLink, reachable, seekLinks, showPhone } from './filters.js';
import { notes, pick, tr } from './i18n.js';
import { readFile } from './importer.js';

const $ = (id) => document.getElementById(id);
const RADII = [100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10_000, 15_000, 20_000, 30_000, 40_000, 50_000];
const PAGE = 100;
// Langue choisie ici, sinon celle du navigateur.
const saved = (() => {
  try {
    return localStorage.getItem('lang');
  } catch {
    return '';
  }
})();
const LANG = pick([...(saved ? [saved] : []), ...navigator.languages]);
const t = (key, values) => tr(LANG, key, values);
const nf = new Intl.NumberFormat(LANG === 'fr' ? 'fr-FR' : 'en-GB');
const km = (m) => (m < 1000 ? `${nf.format(m)} m` : `${nf.format(Math.round(m / 100) / 10)} km`);
const plural = (n) => t((LANG === 'fr' ? n > 1 : n !== 1) ? '{n} entreprises' : '{n} entreprise', { n });

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== '' && c !== null && c !== undefined && c !== false));
  return e;
}

/** Traduit les textes fixes de la page, écrits en français dans index.html. */
function localize() {
  document.documentElement.lang = LANG;
  for (const s of document.querySelectorAll('.lang')) {
    s.value = LANG;
    s.onchange = () => {
      try {
        localStorage.setItem('lang', s.value);
      } catch {}
      location.reload();
    };
  }
  if (LANG === 'fr') return;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const n = walk.currentNode;
    const key = n.data.trim();
    if (key && !n.parentElement.closest('.lang')) n.data = n.data.replace(key, t(key));
  }
  for (const a of ['placeholder', 'title', 'aria-label']) for (const e of document.querySelectorAll(`[${a}]`)) e.setAttribute(a, t(e.getAttribute(a)));
}

// Adresses relatives : tout marche aussi derrière un sous-dossier.
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`api/${path}`, {
      method, headers: { 'X-Lang': LANG, ...(method === 'POST' && { 'Content-Type': 'application/json' }) }, ...(method === 'POST' && { body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new Error(t('Knockador ne répond pas. Vérifiez votre connexion.'));
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && !$('app').hidden && path !== 'motdepasse') location.reload();
  throw Object.assign(new Error(data.error || t('Erreur {n}', { n: res.status })), { status: res.status });
}

// ---- Connexion ----

async function start() {
  const state = await api('etat');
  $('version').textContent = t('Version {v} · Données : Recherche d’entreprises (data.gouv.fr), ADEME, Agence Bio, Annuaire Santé, Acceslibre, Koumoul, Données SITG, registres et portails publics de plusieurs pays, © OpenStreetMap, Overture Maps, Foursquare', { v: state.version });
  $('door').hidden = state.connected;
  $('app').hidden = !state.connected;
  if (state.connected) return openApp();
  const first = !state.configured;
  const form = $('door-form');
  $('door-code').hidden = !first;
  form.code.required = first;
  form.password.autocomplete = first ? 'new-password' : 'current-password';
  form.password.minLength = first ? 10 : 0;
  $('door-text').textContent = t(first
    ? 'Premier lancement : saisissez le code affiché dans les journaux du conteneur, puis choisissez un mot de passe de 10 caractères ou plus.'
    : 'Saisissez votre mot de passe.');
  form.querySelector('button').textContent = t(first ? 'Créer l’accès' : 'Se connecter');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    $('door-error').textContent = '';
    try {
      await api(first ? 'installation' : 'connexion', { method: 'POST', body: { code: form.code.value, password: form.password.value } });
      form.reset();
      await start();
    } catch (err) {
      $('door-error').textContent = err.message;
    }
    button.disabled = false;
  };
  form[first ? 'code' : 'password'].focus();
}

// ---- Carte ----

let map, circle, center, dots, canvas;
let place = null; // { lat, lon, label, country }
const markers = new Map();

function openMap() {
  map = L.map('map', { zoomControl: false }).setView([46.7, 2.5], 6);
  L.control.zoom({ position: 'topright', zoomInTitle: t('Agrandir'), zoomOutTitle: t('Réduire') }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
  canvas = L.canvas({ padding: 0.3 });
  dots = L.layerGroup().addTo(map);
  map.on('click', async (e) => {
    const { lat, lng } = e.latlng.wrap();
    setPlace({ lat, lon: lng, label: '', country: '' });
    const here = place;
    $('place').value = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const found = await api(`lieu?lat=${lat}&lon=${lng}`).catch(() => null);
    if (place === here && found) {
      Object.assign(place, { label: found.label, country: found.country });
      $('place').value = found.label;
    }
  });
  new ResizeObserver(() => map.invalidateSize()).observe($('map'));
}

function setPlace(p, fit = false) {
  place = p;
  $('search-error').textContent = '';
  draw(p.lat, p.lon, radius(), fit);
}

function draw(lat, lon, r, fit) {
  if (!circle) {
    circle = L.circle([lat, lon], { radius: r, color: '#1d4a3e', weight: 2, fillOpacity: 0.06, interactive: false }).addTo(map);
    center = L.circleMarker([lat, lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#1d4a3e', fillOpacity: 1, interactive: false }).addTo(map);
  }
  circle.setLatLng([lat, lon]).setRadius(r);
  center.setLatLng([lat, lon]);
  if (fit) map.fitBounds(circle.getBounds(), { padding: [16, 16] });
}

const PICKED = { fillColor: '#a8321f' };
const DOT = { radius: 5, color: '#fff', weight: 1, fillColor: '#b67d1c', fillOpacity: 0.95 };

function drawDots(list) {
  dots.clearLayers();
  markers.clear();
  for (const c of list) {
    const m = L.circleMarker([c.lat, c.lon], { ...DOT, renderer: canvas });
    m.bindTooltip(() => el('span', {}, el('b', { textContent: c.name }), el('br'), c.activity || c.address || ''));
    m.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      select(c.key, false);
    });
    markers.set(c.key, m);
    dots.addLayer(m);
  }
}

// ---- Formulaire ----

const radius = () => RADII[$('radius').value];
let suggestions = [];
let active = -1;
let asked = 0;
let typing; // attente avant de demander des suggestions

function openForm() {
  const showRadius = () => ($('radius-text').textContent = km(radius()));
  showRadius();
  $('radius').oninput = () => {
    showRadius();
    if (place) draw(place.lat, place.lon, radius(), false);
  };
  $('radius').onchange = () => place && draw(place.lat, place.lon, radius(), true);

  for (const [k, name] of Object.entries(SECTIONS)) {
    if (k === 'T' || k === 'U') continue;
    $('sections').append(el('label', {}, el('input', { type: 'checkbox', value: k }), t(name)));
  }
  $('sections').onchange = () => {
    const n = chosen().length;
    $('sections-text').textContent = n ? t(n > 1 ? '{n} choisies' : '{n} choisie', { n }) : t('toutes');
  };

  $('place').oninput = () => {
    place = null;
    clearTimeout(typing);
    typing = setTimeout(() => suggest($('place').value).catch((e) => ($('search-error').textContent = e.status === 502 ? t('Les suggestions ne répondent pas. Écrivez le lieu en entier, puis lancez la recherche.') : e.message)), 280);
  };
  $('place').onkeydown = (e) => {
    if (e.key === 'Escape') return show([]);
    if (!suggestions.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
      mark();
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      choose(suggestions[active]);
    }
  };
  $('place').onblur = () => setTimeout(() => show([]), 150);

  $('locate').onclick = () => {
    if (!navigator.geolocation) return ($('search-error').textContent = t('Votre navigateur ne donne pas votre position.'));
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        setPlace({ lat: coords.latitude, lon: coords.longitude, label: '', country: '' }, true);
        const here = place;
        $('place').value = t('Ma position');
        const found = await api(`lieu?lat=${here.lat}&lon=${here.lon}`).catch(() => null);
        if (place === here && found) {
          Object.assign(place, { label: found.label, country: found.country });
          $('place').value = found.label;
        }
      },
      () => ($('search-error').textContent = t('Position refusée ou introuvable. Saisissez une adresse.')),
      { timeout: 10_000 },
    );
  };

  $('search').onsubmit = async (e) => {
    e.preventDefault();
    const button = e.submitter ?? $('search').querySelector('.primary');
    button.disabled = true;
    $('search-error').textContent = '';
    try {
      if (!place && $('place').value.trim()) {
        const [best] = await suggest($('place').value, false);
        if (!best) throw new Error(t('Lieu introuvable. Précisez la ville ou le pays.'));
        choose(best);
      }
      if (!place) throw new Error(t('Indiquez un lieu ou cliquez sur la carte.'));
      const s = await api('recherches', { method: 'POST', body: { ...place, radius: radius(), sections: chosen(), goal: Number($('goal').value) || 0 } });
      await refresh();
      await openSearch(s.id);
      if (matchMedia('(max-width: 860px)').matches) $('results').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      $('search-error').textContent = err.message;
    }
    button.disabled = false;
  };
}

const chosen = () => [...$('sections').querySelectorAll('input:checked')].map((i) => i.value);

async function suggest(text, display = true) {
  const n = ++asked;
  const list = text.trim().length < 2 ? [] : await api(`lieux?q=${encodeURIComponent(text.trim())}${display ? '' : '&valider=1'}`);
  if (display && n === asked && document.activeElement === $('place')) show(list);
  return list;
}

function show(list) {
  suggestions = list;
  active = -1;
  $('suggestions').replaceChildren(...list.map((p, i) => el('li', { id: `s${i}`, role: 'option', textContent: p.label, onmousedown: (e) => (e.preventDefault(), choose(p)) })));
  $('suggestions').hidden = !list.length;
  $('place').setAttribute('aria-expanded', String(!!list.length));
  mark();
}

function mark() {
  [...$('suggestions').children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
  if (active >= 0) $('place').setAttribute('aria-activedescendant', `s${active}`);
  else $('place').removeAttribute('aria-activedescendant');
}

function choose(p) {
  clearTimeout(typing);
  asked++;
  $('place').value = p.label;
  show([]);
  setPlace({ ...p }, true);
}

// ---- Recherches ----

let searches = [];
let current = null; // recherche affichée
let all = [];
let shown = [];
let limit = PAGE;
let selected = '';
let poll;

const listing = (s) => s.status === 'attente' || s.status === 'encours'; // la liste n'est pas encore là
const busy = (s) => listing(s) || s.status === 'contacts';

function state(s) {
  if (s.status === 'attente') return t('en attente');
  if (s.status === 'encours') return s.found ? t('{n} trouvées…', { n: s.found }) : t('recherche en cours…');
  if (s.status === 'contacts') return t('{list}, contacts en cours…', { list: plural(s.total) });
  if (s.status === 'erreur') return t('échec');
  return plural(s.total);
}

let loaded = { found: 0, at: 0 }; // ce que contient la liste affichée

async function refresh() {
  clearTimeout(poll);
  try {
    searches = await api('recherches');
    drawHistory();
    const now = current && searches.find((s) => s.id === current.id);
    if (now) {
      const changed = current.status !== now.status || current.radius !== now.radius;
      const first = listing(current);
      const old = current.radius;
      current = now;
      // Le rayon s'est élargi : la carte suit, sauf si une autre recherche se prépare dans le formulaire.
      if (old !== now.radius && radius() === old && place?.lat === now.lat && place.lon === now.lon) {
        setRadius(now.radius);
        draw(now.lat, now.lon, now.radius, true);
      }
      // Deux arrivées : la liste, puis les contacts. La seconde ne déplace pas le lecteur.
      // Entre les deux, la liste se complète à mesure que les sites sont lus, sans gêner une sélection de texte.
      const more = now.status === 'contacts' && now.found > loaded.found && Date.now() - loaded.at > 8000 && getSelection().isCollapsed;
      if ((changed && !listing(now)) || more) await loadList(!first || more || all.length > 0); // une liste déjà affichée ne saute pas
      else drawHead();
    }
  } finally {
    if (searches.some(busy)) poll = setTimeout(() => refresh().catch(() => (poll = setTimeout(refresh, 5000))), 1200);
    else if (searches.some((x) => x.later)) poll = setTimeout(() => refresh().catch(() => (poll = setTimeout(refresh, 60_000))), 60_000); // un nouvel essai est prévu
  }
}

function drawHistory() {
  $('history').replaceChildren(
    ...(searches.length
      ? searches.map((s) =>
          el('li', { className: s.id === current?.id ? 'on' : '' },
            el('button', { className: 'open', type: 'button', title: s.label, onclick: () => openSearch(s.id) }, el('b', { textContent: s.label }), el('small', { textContent: `${km(s.radius)} · ${state(s)}` })),
            el('button', { className: 'delete', type: 'button', textContent: '×', title: t('Supprimer'), ariaLabel: t('Supprimer la recherche {name}', { name: s.label }), onclick: () => remove(s) })))
      : [el('li', { className: 'none', textContent: t('Aucune recherche pour l’instant.') })]),
  );
}

async function remove(s) {
  if (!confirm(t('Supprimer la recherche « {name} » et sa liste ?', { name: s.label }))) return;
  await api(`recherches/${s.id}`, { method: 'DELETE' }).catch((e) => alert(e.message));
  if (current?.id === s.id) closeSearch();
  await refresh();
}

function closeSearch() {
  current = null;
  all = shown = [];
  dots.clearLayers();
  $('results').hidden = true;
  document.querySelector('.stage').classList.remove('split');
}

async function openSearch(id) {
  current = searches.find((s) => s.id === id);
  if (!current) return;
  drawHistory();
  $('results').hidden = false;
  document.querySelector('.stage').classList.add('split');
  map.invalidateSize();
  const r = RADII.indexOf(current.radius);
  if (r >= 0) {
    $('radius').value = r;
    $('radius-text').textContent = km(current.radius);
  }
  place = { lat: current.lat, lon: current.lon, label: current.label, country: current.country };
  $('place').value = current.label;
  draw(current.lat, current.lon, current.radius, true);
  await loadList();
}

async function loadList(keepView = false) {
  const id = current.id;
  const found = current.status === 'contacts' ? current.found : 0;
  const list = await api(`recherches/${id}/entreprises`);
  if (current?.id !== id) return;
  loaded = { found, at: Date.now() };
  all = list;
  const counts = {};
  for (const c of all) counts[c.section] = (counts[c.section] ?? 0) + 1;
  const keep = $('f-section').value;
  const choices = [['', t('Toutes les activités')], ...Object.keys(SECTIONS).filter((k) => counts[k]).map((k) => [k, `${t(SECTIONS[k])} (${nf.format(counts[k])})`])];
  // Un menu inchangé n'est pas refait : il se fermerait sous le doigt.
  if (choices.some(([, text], i) => $('f-section').options[i]?.textContent !== text) || $('f-section').options.length !== choices.length) {
    $('f-section').replaceChildren(...choices.map(([value, textContent]) => el('option', { value, textContent })));
    $('f-section').value = counts[keep] ? keep : '';
  }
  apply(keepView);
}

const filters = () => ({ q: $('f-q').value.trim(), section: $('f-section').value, contact: $('f-contact').value, nosite: $('f-nosite').checked ? '1' : '', staff: $('f-staff').checked ? '1' : '', optout: $('f-optout').checked ? '1' : '' });

function apply(keepView = false) {
  if (!current) return;
  shown = filter(all, filters());
  const top = $('table').scrollTop;
  if (!keepView) {
    limit = PAGE;
    selected = '';
  }
  drawHead();
  drawRows();
  drawDots(shown);
  $('table').scrollTop = keepView ? top : 0;
  if (keepView) markers.get(selected)?.setStyle(PICKED);
}

function drawHead() {
  $('title').textContent = t('{place}, {radius} autour', { place: current.label, radius: km(current.radius) });
  const refused = all.filter((c) => c.optout).length;
  const wait = listing(current);
  let count = `${shown.length === all.length ? plural(all.length) : t('{n} sur {list}', { n: shown.length, list: plural(all.length) })}`;
  if (refused && !$('f-optout').checked) count += `. ${t('{n} masquées car elles refusent la prospection.', { n: refused })}`;
  if (wait) {
    const { found: n, ratio } = current;
    count = current.status === 'attente' ? t('En attente de la recherche précédente…') : !n ? t('Recherche en cours…')
      : t(ratio ? 'Recherche en cours : {n} trouvées ({p} %)…' : 'Recherche en cours : {n} trouvées…', { n, p: Math.round(ratio * 100) });
  }
  $('count').textContent = count;
  const n = (test) => shown.filter(test).length;
  $('reach').textContent = wait || !shown.length ? '' : t('{r} joignables : {p} avec téléphone, {e} avec e-mail. {s} sans site web.', { r: n(reachable), p: n((c) => c.phones.length), e: n((c) => c.emails.length), s: n((c) => !c.website) });
  const visiting = current.status === 'contacts';
  $('progress').hidden = !visiting && !(wait && current.ratio);
  $('progress').firstElementChild.style.width = `${Math.round(current.ratio * 100)}%`;
  $('note').textContent = wait ? (current.goal ? notes(LANG, current.message) : '') : !visiting ? notes(LANG, current.message) : current.sites
    ? t('Lecture des sites pour trouver d’autres contacts : {n} sur {all}. Vous pouvez déjà utiliser la liste.', { n: current.found, all: current.sites })
    : t('Lecture des sites pour trouver d’autres contacts. Vous pouvez déjà utiliser la liste.');
  $('note').hidden = !$('note').textContent;
  $('again').disabled = $('import').disabled = busy(current);
  $('stop-goal').hidden = !current.goal || !busy(current);
  const q = new URLSearchParams([...Object.entries(filters()).filter(([, v]) => v), ['lang', LANG]]);
  $('export').href = `api/recherches/${current.id}/export.csv?${q}`;
  $('export').hidden = !shown.length;
}

function drawRows() {
  $('rows').replaceChildren(...shown.slice(0, limit).map(row));
  $('more').hidden = shown.length <= limit;
  $('more').textContent = t('Afficher plus ({n} restantes)', { n: shown.length - limit });
  $('empty').hidden = !!shown.length || listing(current);
  $('empty').textContent = t(all.length ? 'Aucune entreprise ne correspond à ces filtres.' : 'Aucune entreprise trouvée. Agrandissez le rayon ou choisissez d’autres activités.');
}

function row(c) {
  const stop = (e) => e.stopPropagation();
  const out = { target: '_blank', rel: 'noopener noreferrer', onclick: stop };
  const town = [c.postcode, c.city].filter(Boolean).join(' ');
  const links = [...c.links, ...(c.form ? [{ name: t('Page de contact'), url: c.form }] : []), { name: t('Voir sur Google Maps'), url: mapsLink(c, current.label) }];
  return el('tr', { id: `r-${c.key}`, className: c.key === selected ? 'on' : '', onclick: () => select(c.key, true) },
    el('td', {}, el('b', { textContent: c.name }), c.legal && c.legal !== c.name && el('small', { textContent: c.legal }),
      c.aka && el('small', { textContent: t(c.unsure ? 'À vérifier : « {name} » à la même adresse' : 'Aussi connue comme « {name} »', { name: c.aka }) }),
      c.siret && el('small', { textContent: `SIRET ${c.siret}` }), c.optout && el('small', { className: 'flag', textContent: t('Refuse la prospection') })),
    el('td', { textContent: c.activity }),
    el('td', {}, c.address, town && el('small', { textContent: town })),
    el('td', {},
      ...c.phones.map((p) => el('a', { href: `tel:${p}`, textContent: showPhone(p, LANG), onclick: stop })),
      ...c.emails.map((m) => el('a', { href: `mailto:${m}`, textContent: m, title: m, onclick: stop })),
      c.via && el('small', { textContent: t('E-mail partagé avec « {name} »', { name: c.via.name }) }),
      c.website && el('a', { ...out, href: c.website, title: c.website, textContent: c.website.replace(/^https?:\/\/(www\.)?|\/$/g, '') }),
      c.oldSite && el('small', { className: 'flag', title: c.oldSite, textContent: t('Son site n’existe plus') }),
      el('span', { className: 'links' }, ...links.map((l) => el('a', { ...out, href: l.url, textContent: l.name }))),
      !c.optout && el('button', { className: 'dig', type: 'button', textContent: t(c.emails.length ? 'Compléter' : 'Chercher l’e-mail'), onclick: (e) => (stop(e), openOne(c.key)) })),
    el('td', { textContent: t(c.headcount) }),
    el('td', { className: 'num', textContent: km(c.distance) }));
}

// ---- Une seule entreprise : lecture d'un clic, texte collé ----

let one = ''; // entreprise ouverte
let order = []; // liste au moment de l'ouverture, pour passer à la suivante

const card = (key) => all.find((c) => c.key === key);
const post = (path, body) => api(`recherches/${current.id}/${path}`, { method: 'POST', body });

/** Remplace une fiche dans la liste affichée, sans déplacer le lecteur. */
function put(c) {
  const i = all.findIndex((x) => x.key === c.key);
  if (i >= 0) all[i] = c;
  apply(true);
}

const label = (v) => (/^\+\d+$/.test(v) ? showPhone(v, LANG) : v.replace(/^https?:\/\/(www\.)?|\/$/g, ''));

function drawOne() {
  const c = card(one);
  if (!c) return $('one').close();
  const out = { target: '_blank', rel: 'noopener noreferrer' };
  $('one-title').textContent = c.name;
  $('one-place').textContent = [c.address, [c.postcode, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const line = (value, href, note) => el('li', {}, el('a', { href, ...(/^http/.test(href) && out), textContent: label(value) }), note && el('small', { textContent: note }),
    c.mine?.includes(value) && el('button', { className: 'link', type: 'button', textContent: t('Retirer'), onclick: () => withdraw(value) }));
  const via = (m) => c.via?.emails.includes(m) && t('E-mail partagé avec « {name} »', { name: c.via.name });
  const lines = [...c.emails.map((m) => line(m, `mailto:${m}`, via(m))), ...c.phones.map((p) => line(p, `tel:${p}`)), ...(c.website ? [line(c.website, c.website)] : [])];
  $('one-contacts').replaceChildren(...(lines.length ? lines : [el('li', { textContent: t('Aucun contact pour l’instant.') })]));
  const pages = [...c.links].sort((a, b) => (b.name === 'Facebook') - (a.name === 'Facebook'));
  if (c.website) pages.push({ name: t('Son site'), url: c.website });
  pages.push({ name: t('Voir sur Google Maps'), url: mapsLink(c, current.label) });
  $('one-links').replaceChildren(...pages.map((l) => el('a', { ...out, className: 'button', href: l.url, textContent: l.name })));
  $('one-seek').replaceChildren(...seekLinks(c, current.label).map((l) => el('a', { ...out, className: 'button', href: l.url, textContent: t(l.name) })));
  $('next-one').disabled = !following();
}

function following() {
  const i = order.indexOf(one);
  return order.slice(i + 1).find((k) => {
    const c = card(k);
    return c && !c.emails.length && !c.optout;
  });
}

function openOne(key, keep = false) {
  if (!keep) order = shown.map((c) => c.key);
  one = key;
  select(key, true);
  $('pasted').value = '';
  $('one-note').textContent = '';
  $('one-found').hidden = true;
  drawOne();
  if (!$('one').open) $('one').showModal();
  $('one').scrollTop = 0;
  readOne();
}

/** Knockador relit ce qui est public et montre ce qu'il trouve. */
async function readOne() {
  const key = one;
  const say = (text, state = '') => {
    if (key !== one) return;
    $('one-read').textContent = text;
    $('one-read').className = `outcome ${state}`;
  };
  $('read-again').disabled = true;
  say(t('Lecture en cours, jusqu’à une minute…'), 'wait');
  try {
    const search = current.id;
    const r = await post('lire', { key });
    if (current?.id !== search) return;
    put(r.company);
    const why = notes(LANG, r.notes);
    if (r.found.length) say(`${t('Trouvé : {list}.', { list: r.found.map(label).join(', ') })} ${why}`, 'good');
    else say(`${t('Rien de nouveau.')} ${why}`);
    if (key === one) drawOne();
  } catch (e) {
    say(e.message, 'bad');
  }
  if (key === one) $('read-again').disabled = false;
}

/** Montre les contacts d'un texte copié ; rien n'est ajouté sans accord. */
async function readText(text) {
  const key = one;
  const say = (s, state = '') => {
    $('one-note').textContent = s;
    $('one-note').className = `outcome ${state}`;
  };
  $('one-found').hidden = true;
  if (!text.trim()) return say('');
  try {
    const r = await post('texte', { key, text: text.slice(0, 200_000) });
    const c = card(key);
    if (key !== one || !c) return;
    const has = new Set([...(c.via ? [] : c.emails), ...c.phones, c.website, ...c.links.map((l) => l.url)]);
    const kinds = [['emails', r.emails], ['phones', r.phones], ['urls', r.urls]].map(([k, l]) => [k, l.filter((v) => !has.has(v))]);
    const total = kinds.flatMap(([, l]) => l).length;
    if (!total) return say(t(r.emails.length + r.phones.length + r.urls.length ? 'Tout ce que contient ce texte est déjà sur la fiche.' : 'Aucun e-mail, téléphone ou site dans ce texte.'));
    say('');
    // Coché d'office : l'e-mail au nom du commerce ; le téléphone et le site s'ils sont seuls et si la page ne cite pas plusieurs e-mails.
    const sure = new Set(r.sure);
    const mixed = r.emails.length > 1;
    $('one-found').replaceChildren(
      el('p', { textContent: t('Trouvé dans ce texte :') }),
      ...kinds.flatMap(([kind, l]) => l.map((v) => el('label', {}, el('input', { type: 'checkbox', name: kind, value: v, checked: kind === 'emails' ? sure.has(v) : l.length === 1 && !mixed }), label(v),
        kind === 'emails' && el('small', { textContent: t(sure.has(v) ? 'À son nom' : 'À vérifier') })))),
      el('button', { className: 'primary', type: 'submit', textContent: t('Ajouter à la fiche') }),
    );
    $('one-found').hidden = false;
  } catch (e) {
    say(e.message, 'bad');
  }
}

async function withdraw(value) {
  try {
    put(await post('retirer', { key: one, value }));
    drawOne();
  } catch (e) {
    alert(e.message);
  }
}

function openCard() {
  $('close-one').onclick = () => $('one').close();
  $('one').onclick = (e) => {
    if (e.target === $('one')) $('one').close();
  };
  $('one').onclose = () => (one = '');
  $('read-again').onclick = () => readOne();
  $('next-one').onclick = () => {
    const key = following();
    if (key) openOne(key, true);
  };
  // Le presse-papiers ne se lit qu'en HTTPS ; sinon, le champ suffit.
  $('paste').hidden = !navigator.clipboard?.readText;
  $('paste').onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      $('pasted').value = text;
      await readText(text);
    } catch {
      $('pasted').focus();
    }
  };
  let wait;
  $('pasted').oninput = () => {
    clearTimeout(wait);
    wait = setTimeout(() => readText($('pasted').value), 300);
  };
  $('one-found').onsubmit = async (e) => {
    e.preventDefault();
    const key = one;
    const picked = (name) => [...$('one-found').querySelectorAll(`input[name=${name}]:checked`)].map((i) => i.value);
    const body = { key, emails: picked('emails'), phones: picked('phones'), urls: picked('urls') };
    if (!body.emails.length && !body.phones.length && !body.urls.length) return;
    try {
      const had = card(key)?.website;
      const c = await post('completer', body);
      put(c);
      if (key !== one) return;
      $('one-found').hidden = true;
      $('pasted').value = '';
      $('one-note').textContent = t('Ajouté à la fiche.');
      $('one-note').className = 'outcome good';
      drawOne();
      if (c.website && c.website !== had && !c.emails.length) await readOne(); // un site qu'on ne connaissait pas
    } catch (err) {
      $('one-note').textContent = err.message;
      $('one-note').className = 'outcome bad';
    }
  };
}

function select(key, move) {
  markers.get(selected)?.setStyle(DOT);
  document.getElementById(`r-${selected}`)?.classList.remove('on');
  selected = key;
  const m = markers.get(key);
  m?.setStyle({ ...DOT, ...PICKED }).bringToFront().openTooltip();
  if (move) {
    if (m) map.setView(m.getLatLng(), Math.max(map.getZoom(), 16));
  } else {
    const i = shown.findIndex((c) => c.key === key);
    if (i >= limit) {
      limit = i + PAGE;
      drawRows();
    }
    document.getElementById(`r-${key}`)?.scrollIntoView({ block: 'center' });
  }
  document.getElementById(`r-${key}`)?.classList.add('on');
}

// ---- Réglages ----

function openSettings() {
  const box = $('settings');
  const form = $('options');
  let hide;
  const say = (text, bad = false) => {
    $('settings-note').textContent = text;
    $('settings-note').hidden = !text;
    $('settings-note').classList.toggle('error', bad);
    clearTimeout(hide);
    if (text && !bad) hide = setTimeout(() => say(''), 2500); // le bandeau couvre le bas de la fenêtre
  };
  const show = ({ options, sites }) => {
    for (const i of form.elements) if (i.type === 'checkbox') i.checked = options[i.name];
    form.rayon.value = RADII.includes(options.rayon) ? options.rayon : 1000;
    $('sites-read').textContent = t(sites > 1 ? '{n} sites en mémoire' : '{n} site en mémoire', { n: sites });
    $('forget').disabled = !sites;
  };
  /** Envoie, affiche le nouvel état, et dit ce qui s'est passé. */
  const send = async (path, body, done) => {
    try {
      const r = await api(path, { method: 'POST', body });
      if (r.options) show(r);
      say(done);
      return true;
    } catch (e) {
      say(e.message, true);
      return false;
    }
  };
  form.rayon.append(...RADII.map((r) => el('option', { value: r, textContent: km(r) })));
  form.onsubmit = (e) => e.preventDefault();
  form.onchange = (e) => {
    const i = e.target;
    if (i.name === 'rayon') setRadius(Number(i.value));
    return send('reglages', { [i.name]: i.type === 'checkbox' ? i.checked : Number(i.value) }, t('Enregistré.'));
  };
  $('forget').onclick = () => send('sites/oublier', {}, t('Les sites seront relus à la prochaine actualisation.'));
  $('password').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (await send('motdepasse', { current: f.current.value, password: f.next.value }, t('Mot de passe changé.'))) f.reset();
  };
  $('open-settings').onclick = async () => {
    say('');
    try {
      show(await api('reglages'));
      box.showModal();
    } catch (e) {
      alert(e.message);
    }
  };
  $('close-settings').onclick = () => box.close();
  // Accolades obligatoires : un « false » rendu ici annulerait le clic sur les cases et les boutons.
  box.onclick = (e) => {
    if (e.target === box) box.close();
  };
}

const setRadius = (m) => {
  const i = RADII.indexOf(m);
  if (i < 0) return;
  $('radius').value = i;
  $('radius').oninput();
};

async function openApp() {
  openMap();
  openForm();
  api('reglages').then((s) => !current && !place && setRadius(s.options.rayon)).catch(() => {});
  let timer;
  $('f-q').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => apply(), 200);
  };
  for (const id of ['f-section', 'f-contact', 'f-nosite', 'f-staff', 'f-optout']) $(id).onchange = () => apply();
  $('more').onclick = () => {
    limit += PAGE * 3;
    drawRows();
  };
  $('again').onclick = async () => {
    await api(`recherches/${current.id}/relancer`, { method: 'POST' }).catch((e) => alert(e.message));
    await refresh();
  };
  $('stop-goal').onclick = async () => {
    await api(`recherches/${current.id}/objectif`, { method: 'POST', body: { goal: 0 } }).catch((e) => alert(e.message));
    await refresh();
  };
  $('import').onclick = () => $('file').click();
  $('file').onchange = async () => {
    const [file] = $('file').files;
    $('file').value = '';
    if (!file) return;
    $('import').disabled = true;
    try {
      const bytes = await file.arrayBuffer();
      let text = new TextDecoder().decode(bytes);
      if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(bytes); // fichier enregistré par Excel
      await api(`recherches/${current.id}/importer`, { method: 'POST', body: { rows: readFile(text) } });
    } catch (e) {
      alert(e.message);
    }
    $('import').disabled = false;
    await refresh();
  };
  openSettings();
  openCard();
  $('logout').onclick = async () => {
    await api('deconnexion', { method: 'POST' });
    location.reload();
  };
  await refresh();
}

localize();
start().catch((e) => {
  $('door').hidden = false;
  $('door-text').textContent = e.message;
});
