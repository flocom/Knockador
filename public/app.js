import { SECTIONS, filter } from './filters.js';

const $ = (id) => document.getElementById(id);
const RADII = [100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10_000, 15_000, 20_000, 30_000, 40_000, 50_000];
const PAGE = 100;
const nf = new Intl.NumberFormat('fr-FR');
const km = (m) => (m < 1000 ? `${nf.format(m)} m` : `${nf.format(Math.round(m / 100) / 10)} km`);
const plural = (n) => `${nf.format(n)} entreprise${n > 1 ? 's' : ''}`;

function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== '' && c !== null && c !== undefined && c !== false));
  return e;
}

// Adresses relatives : tout marche aussi derrière un sous-dossier.
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`api/${path}`, { method, ...(method === 'POST' && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }) });
  } catch {
    throw new Error('Knockador ne répond pas. Vérifiez votre connexion.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401 && !$('app').hidden) location.reload();
  throw Object.assign(new Error(data.error || `Erreur ${res.status}`), { status: res.status });
}

// ---- Connexion ----

async function start() {
  const state = await api('etat');
  $('version').textContent = `Version ${state.version} · Données : Recherche d’entreprises (data.gouv.fr), © OpenStreetMap`;
  $('door').hidden = state.connected;
  $('app').hidden = !state.connected;
  if (state.connected) return openApp();
  const first = !state.configured;
  const form = $('door-form');
  $('door-code').hidden = !first;
  form.code.required = first;
  form.password.autocomplete = first ? 'new-password' : 'current-password';
  form.password.minLength = first ? 10 : 0;
  $('door-text').textContent = first
    ? 'Premier lancement : saisissez le code affiché dans les journaux du conteneur, puis choisissez un mot de passe de 10 caractères ou plus.'
    : 'Saisissez votre mot de passe.';
  form.querySelector('button').textContent = first ? 'Créer l’accès' : 'Se connecter';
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
  L.control.zoom({ position: 'topright', zoomInTitle: 'Agrandir', zoomOutTitle: 'Réduire' }).addTo(map);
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
    $('sections').append(el('label', {}, el('input', { type: 'checkbox', value: k }), name));
  }
  $('sections').onchange = () => {
    const n = chosen().length;
    $('sections-text').textContent = n ? `${n} choisie${n > 1 ? 's' : ''}` : 'toutes';
  };

  $('place').oninput = () => {
    place = null;
    clearTimeout(typing);
    typing = setTimeout(() => suggest($('place').value).catch((e) => ($('search-error').textContent = e.message)), 280);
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
    if (!navigator.geolocation) return ($('search-error').textContent = 'Votre navigateur ne donne pas votre position.');
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        setPlace({ lat: coords.latitude, lon: coords.longitude, label: '', country: '' }, true);
        const here = place;
        $('place').value = 'Ma position';
        const found = await api(`lieu?lat=${here.lat}&lon=${here.lon}`).catch(() => null);
        if (place === here && found) {
          Object.assign(place, { label: found.label, country: found.country });
          $('place').value = found.label;
        }
      },
      () => ($('search-error').textContent = 'Position refusée ou introuvable. Saisissez une adresse.'),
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
        if (!best) throw new Error('Lieu introuvable. Précisez la ville ou le pays.');
        choose(best);
      }
      if (!place) throw new Error('Indiquez un lieu ou cliquez sur la carte.');
      const s = await api('recherches', { method: 'POST', body: { ...place, radius: radius(), sections: chosen() } });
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
  const list = text.trim().length < 2 ? [] : await api(`lieux?q=${encodeURIComponent(text.trim())}`);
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

const busy = (s) => s.status === 'attente' || s.status === 'encours';

function state(s) {
  if (s.status === 'attente') return 'en attente';
  if (s.status === 'encours') return s.found ? `${nf.format(s.found)} trouvées…` : 'recherche en cours…';
  if (s.status === 'erreur') return 'échec';
  return plural(s.total);
}

async function refresh() {
  clearTimeout(poll);
  try {
    searches = await api('recherches');
    drawHistory();
    const now = current && searches.find((s) => s.id === current.id);
    if (now) {
      const done = busy(current) && !busy(now);
      current = now;
      if (done) await loadList();
      else drawHead();
    }
  } finally {
    if (searches.some(busy)) poll = setTimeout(() => refresh().catch(() => (poll = setTimeout(refresh, 5000))), 1200);
  }
}

function drawHistory() {
  $('history').replaceChildren(
    ...(searches.length
      ? searches.map((s) =>
          el('li', { className: s.id === current?.id ? 'on' : '' },
            el('button', { className: 'open', type: 'button', title: s.label, onclick: () => openSearch(s.id) }, el('b', { textContent: s.label }), el('small', { textContent: `${km(s.radius)} · ${state(s)}` })),
            el('button', { className: 'delete', type: 'button', textContent: '×', title: 'Supprimer', ariaLabel: `Supprimer la recherche ${s.label}`, onclick: () => remove(s) })))
      : [el('li', { className: 'none', textContent: 'Aucune recherche pour l’instant.' })]),
  );
}

async function remove(s) {
  if (!confirm(`Supprimer la recherche « ${s.label} » et sa liste ?`)) return;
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

async function loadList() {
  const id = current.id;
  const list = await api(`recherches/${id}/entreprises`);
  if (current?.id !== id) return;
  all = list;
  const counts = {};
  for (const c of all) counts[c.section] = (counts[c.section] ?? 0) + 1;
  const keep = $('f-section').value;
  $('f-section').replaceChildren(
    el('option', { value: '', textContent: 'Toutes les activités' }),
    ...Object.keys(SECTIONS).filter((k) => counts[k]).map((k) => el('option', { value: k, textContent: `${SECTIONS[k]} (${nf.format(counts[k])})` })),
  );
  $('f-section').value = counts[keep] ? keep : '';
  apply();
}

const filters = () => ({ q: $('f-q').value.trim(), section: $('f-section').value, contact: $('f-contact').checked ? '1' : '', staff: $('f-staff').checked ? '1' : '', optout: $('f-optout').checked ? '1' : '' });

function apply() {
  if (!current) return;
  shown = filter(all, filters());
  limit = PAGE;
  selected = '';
  $('table').scrollTop = 0;
  drawHead();
  drawRows();
  drawDots(shown);
}

function drawHead() {
  $('title').textContent = `${current.label}, ${km(current.radius)} autour`;
  const refused = all.filter((c) => c.optout).length;
  const wait = busy(current);
  $('count').textContent = wait
    ? `${current.status === 'attente' ? 'En attente de la recherche précédente' : 'Recherche en cours'}${current.found ? ` : ${nf.format(current.found)} trouvées` : ''}${current.ratio ? ` (${Math.round(current.ratio * 100)} %)` : ''}…`
    : `${shown.length === all.length ? plural(all.length) : `${nf.format(shown.length)} sur ${plural(all.length)}`}${refused && !$('f-optout').checked ? `. ${nf.format(refused)} masquées car elles refusent la prospection.` : ''}`;
  $('note').textContent = wait ? '' : current.message;
  $('note').hidden = wait || !current.message;
  $('again').disabled = wait;
  const q = new URLSearchParams(Object.entries(filters()).filter(([, v]) => v));
  $('export').href = `api/recherches/${current.id}/export.csv?${q}`;
  $('export').hidden = !shown.length;
}

function drawRows() {
  $('rows').replaceChildren(...shown.slice(0, limit).map(row));
  $('more').hidden = shown.length <= limit;
  $('more').textContent = `Afficher plus (${nf.format(shown.length - limit)} restantes)`;
  $('empty').hidden = !!shown.length || busy(current);
  $('empty').textContent = all.length ? 'Aucune entreprise ne correspond à ces filtres.' : 'Aucune entreprise trouvée. Agrandissez le rayon ou choisissez d’autres activités.';
}

function row(c) {
  const stop = (e) => e.stopPropagation();
  const town = [c.postcode, c.city].filter(Boolean).join(' ');
  return el('tr', { id: `r-${c.key}`, className: c.key === selected ? 'on' : '', onclick: () => select(c.key, true) },
    el('td', {}, el('b', { textContent: c.name }), c.legal && c.legal !== c.name && el('small', { textContent: c.legal }), c.siret && el('small', { textContent: `SIRET ${c.siret}` }), c.optout && el('small', { className: 'flag', textContent: 'Refuse la prospection' })),
    el('td', { textContent: c.activity }),
    el('td', {}, c.address, town && el('small', { textContent: town })),
    el('td', {},
      c.phone && el('a', { href: `tel:${c.phone.replace(/[^+\d]/g, '')}`, textContent: c.phone, onclick: stop }),
      c.email && el('a', { href: `mailto:${c.email}`, textContent: c.email, onclick: stop }),
      c.website && el('a', { href: c.website, target: '_blank', rel: 'noopener noreferrer', textContent: c.website.replace(/^https?:\/\/(www\.)?|\/$/g, ''), onclick: stop })),
    el('td', { textContent: c.headcount }),
    el('td', { className: 'num', textContent: km(c.distance) }));
}

function select(key, move) {
  markers.get(selected)?.setStyle(DOT);
  document.getElementById(`r-${selected}`)?.classList.remove('on');
  selected = key;
  const m = markers.get(key);
  m?.setStyle({ ...DOT, fillColor: '#a8321f' }).bringToFront().openTooltip();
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

async function openApp() {
  openMap();
  openForm();
  let timer;
  $('f-q').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(apply, 200);
  };
  for (const id of ['f-section', 'f-contact', 'f-staff', 'f-optout']) $(id).onchange = apply;
  $('more').onclick = () => {
    limit += PAGE * 3;
    drawRows();
  };
  $('again').onclick = async () => {
    await api(`recherches/${current.id}/relancer`, { method: 'POST' }).catch((e) => alert(e.message));
    await refresh();
  };
  $('logout').onclick = async () => {
    await api('deconnexion', { method: 'POST' });
    location.reload();
  };
  await refresh();
}

start().catch((e) => {
  $('door').hidden = false;
  $('door-text').textContent = e.message;
});
