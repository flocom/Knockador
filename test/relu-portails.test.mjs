// Annuaires des mairies : à quel commerce est chaque adresse, et ce que le site permet de lire. Commerces et boîtes inventés.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Portals, owners } from '../src/sources/portals.mjs';
import { cards } from '../src/web.mjs';

const O = 'https://valbourg.test';
const shop = (name, n, more) => ({ name, aka: '', address: '', postcode: '35400', city: 'Valbourg', phones: n ? [`+3329900000${n}`] : [], emails: [], website: '', ...more });
const [mirabel, zorvane, quintelle] = [shop('Boulangerie Mirabel', 1, { address: '1 RUE DU FOUR' }), shop('Garage Zorvane', 2, { address: '2 RUE DU FOUR' }), shop('Salon Quintelle', 3, { address: '3 RUE DU FOUR' })];
const LIST = [mirabel, zorvane, quintelle];
const BOX = ['un-invente@orange.fr', 'deux-invente@orange.fr', 'trois-invente@orange.fr'];
const tel = (n) => `02 99 00 00 0${n}`;
const mail = (x, label = 'E-mail') => `<a href="mailto:${x}">${label}</a>`;
/** Une fiche par commerce, écrite par « one(nom, téléphone, boîte, rue) ». */
const each = (one, boxes = BOX, list = LIST) => list.map((c, i) => one(c.name, tel(i + 1), boxes[i], `${i + 1} rue du Four`)).join('');
const given = (html, list = LIST, country = 'FR') => Object.fromEntries(owners(cards(html, country).map((x) => ({ ...x, page: 'p' })), list, country, O).map(([c, m]) => [c.name, m]));
const all = (boxes = BOX, list = LIST) => Object.fromEntries(list.map((c, i) => [c.name, boxes[i]]));
const none = (html, list, why) => assert.deepEqual(given(html, list), {}, why ?? html);

/** Lit un faux site : ce qui est demandé, et ce que chaque commerce reçoit. */
const read = async (site, { list = LIST, store = { get: () => null, put: () => {} } } = {}) => {
  const asked = [];
  const got = {};
  const p = new Portals({ osm: { ask: async () => [] }, agent: 'test', gap: 0, open: async (u) => {
    asked.push(u.replace(O, ''));
    const s = typeof site === 'function' ? site(u.replace(O, '')) : site[u.replace(O, '')];
    return { status: s === undefined ? 404 : 200, type: /robots/.test(u) ? 'text/plain' : 'text/html', url: u, text: '', ...(typeof s === 'string' ? { text: s } : typeof s === 'number' ? { status: s } : s) };
  } });
  await p.contacts({ halls: [O], companies: structuredClone(list), country: 'FR', lat: 48, lon: -2, radius: 500, store, found: (c, x) => x.emails.length && ((got[c.name] = x.emails.join()), c.emails = x.emails) });
  return { asked, got };
};
const entry = (c, i, x = BOX[i]) => `<li><h3>${c.name}</h3>${tel(i + 1)} ${mail(x)}</li>`;
const DIRECTORY = LIST.map((c, i) => entry(c, i)).join('');

test('annuaire : le nom puis l’e-mail, dans les présentations courantes', () => {
  const own = ['contact@aufournil-invente.test', 'info@mecanique-invente.test', 'salon@coupetif-invente.test'];
  for (const [why, one, boxes = BOX] of [
    ['nom, téléphone, e-mail', (n, p, x) => `<li><h3>${n}</h3>${p} ${mail(x)}</li>`],
    ['nom, e-mail, téléphone', (n, p, x) => `<div><b>${n}</b> ${mail(x, x)} Téléphone : ${p}</div>`],
    ['rue seule', (n, p, x, a) => `<p>${n}<br>${a} 35400 Valbourg<br>${mail(x, x)}</p>`],
    ['téléphone puis rue', (n, p, x, a) => `<li>${n} Tél. ${p}<br>${a} 35400 Valbourg ${mail(x)}</li>`],
    ['tableau', (n, p, x, a) => `<tr><td>${n}</td><td>${a}</td><td>${p}</td><td>${mail(x)}</td></tr>`],
    ['un tableau par fiche', (n, p, x, a) => `<table><tr><td>${n}</td></tr><tr><td>${a}</td></tr><tr><td>${p}</td></tr><tr><td>${mail(x)}</td></tr></table>`],
    ['une liste par fiche', (n, p, x, a) => `<article><h3>${n}</h3><ul><li>${a}</li><li>${p}</li><li>${mail(x)}</li></ul></article>`],
    ['coordonnées dans leur bloc', (n, p, x) => `<div><h3>${n}</h3><div>${mail(x)} <a href="tel:${p}">Appeler</a></div></div>`],
    ['l’e-mail ouvre un bloc qui répète le nom', (n, p, x) => `<div><h3>${n}</h3>${p}<div>${mail(x)}<p>${n} vous accueille</p></div></div>`],
    ['deux lignes par fiche', (n, p, x) => `<tr><td>${n}</td><td>${p}</td></tr><tr><td colspan="2">${mail(x)}</td></tr>`],
    ['« nous contacter » sur chaque fiche', (n, p, x) => `<div>${n} ${p} Nous contacter ${mail(x)}</div>`],
    ['libellés', (n, p, x) => `<div>${n} – Tél. ${p} – Fax : 02 99 00 00 88 – Mél : ${x}</div>`],
    ['envoyer un e-mail', (n, p, x) => `<div>${n} Tél. ${p} Envoyer un e-mail : ${x}</div>`],
    ['deux téléphones', (n, p, x) => `<li>${n} Fixe : ${p} Port. : 06 99 00 00 10 ${mail(x)}</li>`],
    ['site affiché après l’e-mail, sans rapport avec le nom', (n, p, x) => `<div><b>${n}</b> ${p} ${mail(x)} www.${x.split('@')[1]}</div>`, own],
    ['la même chose sans « www »', (n, p, x) => `<div><b>${n}</b> ${p} ${mail(x)} ${x.split('@')[1]}</div>`, own],
    ['adresse après l’e-mail, dont une boîte dit la ville', (n, p, x, a) => `<div><b>${n}</b> ${p} ${mail(x)} ${a} 35400 Valbourg</div>`, ['valbourg.pain-invente@orange.fr', BOX[1], BOX[2]]],
  ]) assert.deepEqual(given(each(one, boxes)), all(boxes), why);
  assert.deepEqual(given(`${each((n, p, x, a) => `<p>${n}<br>${a} 35400 Valbourg<br>${mail(x)}</p>`)}<p>Mairie de Valbourg 1 place du Port 02 99 00 00 90</p>`), all(), 'la mairie en bas de page');
  const swiss = [shop('Bäckerei Mirabel', 0, { phones: ['+41220000001'], postcode: '1200', city: 'Valbourg' })];
  assert.deepEqual(given(`<li>Bäckerei Mirabel Tel. 022 000 00 01 ${mail('mirabel-invente@bluewin.ch')}</li>`, swiss, 'CH'), { 'Bäckerei Mirabel': 'mirabel-invente@bluewin.ch' });
});

test('annuaire : l’e-mail écrit avant le nom ne va pas au commerce précédent', () => {
  const li = (n, p, x) => `<li>${x ? mail(x) : ''}<h3>${n}</h3><p>Tél. ${p}</p></li>`;
  none(each(li, ['fournil@mirabel.test', 'atelier@zorvane.test', 'coupe@quintelle.test']));
  none(each(li), LIST, 'boîtes neutres');
  none(each(li, ['', BOX[1], BOX[2]]), LIST, 'le premier n’a pas d’e-mail');
  none(`<p>Mairie 02 99 00 00 90</p>${each((n, p, x) => `<div>${mail(x)}<h3>${n}</h3><p>${p}</p></div>`)}`, LIST, 'un téléphone en tête de page');
  none(each((n, p, x, a) => `<li>${mail(x)}<a href="tel:${p}">Appeler</a><h3>${n}</h3><p>${a}</p></li>`), LIST, 'icônes, puis nom et rue');
  none(each((n, p, x, a) => `<div>${mail(x)}<a href="tel:${p}">Appeler</a><h3>${n}</h3><p>${a}</p></div>`), LIST, 'icônes, sans liste');
});

test('annuaire : un commerce sans e-mail ne prend pas celui de la fiche suivante', () => {
  const first = `Boulangerie Mirabel ${tel(1)}`;
  none(`<li>${first}</li><li>Zorbix 02 99 00 00 77 ${mail('contact@zorbix.test')}</li>`);
  none(`<li>${first}</li><li>Zorbix ${mail(BOX[0])} 02 99 00 00 77</li>`);
  none(`<p>${first}</p><p>Zorbix ${mail(BOX[0])}</p>`);
  none(`<li>Boulangerie Mirabel 1 rue du Four ${tel(1)}</li><li>Garage Mirabel Fils 12 rue Haute 02 99 00 00 77 ${mail('garage.mirabel@agglo.test')}</li>`);
  none(`<li>${first}</li><li>Mirabel Taxi ${mail('taxi.mirabel@orange.fr')}</li>`);
  none(`<li>${first}</li><li>Contact Télécom ${mail(BOX[0])}</li>`, LIST, 'un nom fait de mots de fiche');
  assert.deepEqual(given(`<li>${first} Responsable : Jean Dupuis ${mail('mirabel-invente@orange.fr')}</li>`), { 'Boulangerie Mirabel': 'mirabel-invente@orange.fr' });
});

test('annuaire : l’adresse de la mairie, de l’agence ou de l’association n’est pas celle du dernier commerce', () => {
  const last = `<li>Salon Quintelle ${tel(3)}</li>`;
  for (const [text, x] of [
    ['Contacter la mairie :', 'mairie-valbourg@agglo.test'], ['Contact :', 'mairie-valbourg@agglo.test'], ['Webmaster :', 'bonjour@agence-pixel.test'], ['Site internet :', 'bonjour@agence-pixel.test'],
    ['Nous contacter :', 'asso-invente@orange.fr'], ['Contact :', 'ot-valbourg@orange.fr'],
  ]) none(`<ul>${last}</ul><p>${text} ${mail(x, x)}</p>`);
  for (const [text, x] of [['Contact :', 'mairiedevalbourg@orange.fr'], ['Contact :', 'accueil@valbourg-tourisme.test'], ['Nous contacter :', 'asso-invente@orange.fr']]) none(`<div>Salon Quintelle ${tel(3)}</div><p>${text} ${x}</p>`);
  const town = shop('Café de la Mairie', 4);
  assert.deepEqual(given(`<div>Café de la Mairie ${tel(4)} ${mail('cafe.mairie-invente@orange.fr')}</div>`, [town]), { 'Café de la Mairie': 'cafe.mairie-invente@orange.fr' });
});

test('annuaire gardé 30 jours, pas davantage ; un refus n’est pas gardé', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const kept = new Map();
  const store = { get: (k, life) => (kept.get(k)?.at > Date.now() - life ? kept.get(k).v : null), put: (k, v) => kept.set(k, { at: Date.now(), v }) };
  const seen = [];
  for (const day of [0, 20, 40]) {
    t.mock.timers.setTime(1e12 + day * 864e5);
    seen.push((await read({ '/': '<a href="/annuaire">Annuaire</a>', '/annuaire': entry(mirabel, 0, day ? 'nouveau-invente@orange.fr' : 'ancien-invente@orange.fr') }, { store })).got['Boulangerie Mirabel']);
  }
  assert.deepEqual(seen, ['ancien-invente@orange.fr', 'ancien-invente@orange.fr', 'nouveau-invente@orange.fr']);
  kept.clear();
  const plan = LIST.map((c) => `<loc>${O}/fiche/${c.name.toLowerCase().replace(' ', '-')}</loc>`).join('');
  for (const status of [429, 403]) {
    const { asked } = await read((u) => (u === '/sitemap.xml' ? plan : /robots|sitemap/.test(u) ? undefined : status), { store });
    assert.deepEqual(asked.filter((u) => !/robots|sitemap/.test(u)), ['/'], `${status} : une seule demande`);
    assert.ok(!kept.has(`#=${O}`));
  }
  assert.deepEqual((await read({ '/': '<a href="/annuaire">Annuaire</a>', '/annuaire': DIRECTORY }, { store })).got, all(), 'le site répond de nouveau');
});

test('une page réservée (403) ne fait pas perdre les autres ; un deuxième refus arrête', async () => {
  const pages = Object.fromEntries(LIST.map((c, i) => [`/fiche/${c.name.toLowerCase().replace(' ', '-')}`, `<h1>${c.name}</h1>${tel(i + 1)} ${BOX[i]}`]));
  const plan = Object.keys(pages).map((u) => `<loc>${O}${u}</loc>`).join('');
  assert.deepEqual((await read({ '/': '<a href="/adherents">Espace adhérents</a>', '/adherents': 403, '/sitemap.xml': plan, ...pages })).got, all());
  const { asked, got } = await read({ '/': '<a href="/adherents">1</a><a href="/annuaire/associations">2</a><a href="/annuaire/zone/commerces">3</a>', '/adherents': 403, '/annuaire/associations': 403, '/annuaire/zone/commerces': DIRECTORY, '/sitemap.xml': plan, ...pages });
  assert.deepEqual([got, asked.at(-1)], [{}, '/annuaire/associations']);
});

test('robots.txt : les règles sur « ? » et celles d’un autre hôte sont suivies', async () => {
  const query = (rule) => read({ '/robots.txt': `User-agent: *\nDisallow: ${rule}`, '/': '<a href="/annuaire?rubrique=commerces">Annuaire</a>', '/annuaire?rubrique=commerces': DIRECTORY });
  for (const rule of ['/*?', '/annuaire?', '/annuaire?rubrique=']) assert.deepEqual((await query(rule)).got, {}, rule);
  assert.deepEqual((await query('/admin')).got, all());
  const X = 'https://autre.test';
  const away = (rules) => ({ '/': '<a href="/annuaire">Annuaire</a>', '/annuaire': { url: `${X}/annuaire`, text: '<a href="/annuaire/a-1">Annuaire 1</a>' }, [`${X}/robots.txt`]: rules, [`${X}/annuaire/a-1`]: DIRECTORY });
  const closed = await read(away('User-agent: *\nDisallow: /'));
  assert.deepEqual([closed.got, closed.asked.includes(`${X}/annuaire/a-1`)], [{}, false]);
  assert.deepEqual((await read(away(''))).got, all(), 'la commune a changé de domaine');
  const listed = await read({ '/sitemap.xml': `<loc>${X}/annuaire-commerces</loc>`, [`${X}/robots.txt`]: 'User-agent: *\nDisallow: /', [`${X}/annuaire-commerces`]: DIRECTORY });
  assert.ok(!listed.asked.includes(`${X}/annuaire-commerces`));
});

test('« page suivante » sans fin : arrêtée, et les autres annuaires sont lus', async () => {
  const five = [...'abcde'].map((x) => `Nom ${x}@zou${x}.test `).join('');
  const { asked, got } = await read((u) => (u === '/' ? '<a href="/annuaire-associations">x</a><a href="/repertoire-commerces">y</a>'
    : u.startsWith('/annuaire-associations') ? `${five}<a href="?page=${1 + Number(new URL(u, O).searchParams.get('page') ?? 1)}">suivant</a>` : u === '/repertoire-commerces' ? DIRECTORY : undefined));
  assert.deepEqual([got, asked.filter((u) => u.includes('associations')).length], [all(), 2]);
  const pages = await read({ '/': '<a href="/annuaire">Annuaire</a>', '/annuaire': `${five}<a href="?page=2">2</a><a href="/pays">Pays</a><a href="/plan">Plan</a>`, '/annuaire?page=2': DIRECTORY });
  assert.deepEqual([pages.got, pages.asked.some((u) => /pays|plan$/.test(u))], [all(), false]);
  const town = ['accueil', 'urbanisme', 'ecole', 'culture', 'sport'].map((x) => mail(`${x}@valbourg.test`)).join(' ');
  assert.deepEqual((await read({ '/': '<a href="/annuaire">Annuaire</a>', '/annuaire': `${town}<a href="/annuaire/commerces">Commerces</a>`, '/annuaire/commerces': DIRECTORY })).got, all(), 'les services de la mairie, puis les commerces');
});
