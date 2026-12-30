// Enseignes, relecture : l'adresse d'un siège, d'une mairie ou d'un voisin n'est jamais donnée à un magasin, et la sienne ne se perd pas.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { visit } from '../src/web.mjs';
import { quiet, until } from './help.mjs';

const N = ['Kermo', 'Balzo', 'Tirvi', 'Dolmu', 'Pasco', 'Vernu', 'Gwalo', 'Ribou'];
const TOWNS = ['Redon', 'Vannes', 'Lorient', 'Quimper', 'Laval', 'Nantes', 'Angers', 'Dinan'];
const FAR = `<p>${'Nos conseils du moment. '.repeat(60)}</p>`;
const tel = (i) => `<p>Tél. 02 99 00 00 0${i}</p>`;
const to = (e) => `<a href="mailto:${e}">écrire</a>`;
const GROUP = `<footer>Siège à Laval ${to('contact@groupe-invente.test')}</footer>`;
const resolve = (h, o, done) => (o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4));
const row = (i, o) => ({ key: `osm-${i}`, siret: '', siren: '', naf: '', legal: '', aka: '', headcount: '', created: '', form: '', phones: [`+3329900000${i}`], emails: [], links: [], sources: ['osm'], section: 'G', activity: 'Commerce', address: '', postcode: '35600', city: 'Redon', lat: 47.65 + i / 150, lon: -2.08, distance: i * 740, names: [o.name], ...o });

/** Vraie visite sur un petit serveur : page(hôte + chemin) rend du HTML ou un code. « asked » : les pages demandées. */
async function world(t, page, shops) {
  const db = openDb(':memory:');
  const w = { page, asked: [] };
  const server = createServer((q, r) => {
    if (q.url === '/robots.txt') return r.writeHead(404).end();
    const url = q.headers.host.split(':')[0].replace('www.', '') + q.url;
    w.asked.push(url);
    const out = w.page(url);
    if (typeof out !== 'string') return r.writeHead(out ?? 404).end();
    return r.setHeader('content-type', 'text/html; charset=utf-8').end(out);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const none = { search: async () => ({ companies: [] }) };
  const list = shops.map((c) => ({ ...c, website: `http://www.${c.website.replace('.test/', `.test:${server.address().port}/`)}` }));
  const s = new Searches({
    db, log: quiet, pause: 0, agent: 'essai', registry: none, overture: none, osm: { search: async () => ({ companies: structuredClone(list) }) },
    web: { visit: (url, o) => visit(url, { ...o, any: true, gap: 0, resolve }), gone: async () => false, discover: async () => null },
  });
  t.after(() => (s.stop(), server.closeAllConnections(), server.close(), db.close()));
  const { id } = s.create({ label: 'Redon', lat: 47.65, lon: -2.08, country: 'FR', radius: 9000, sections: [] });
  await until(() => s.idle);
  w.emails = () => shops.map((c) => s.companies(id).find((x) => x.key === c.key).emails.join(' '));
  w.again = async () => (w.asked.length = 0, s.again(id), await until(() => s.idle), w.emails());
  return Object.assign(w, { s, id });
}
const nth = (url) => N.findIndex((n) => url.endsWith(n.toLowerCase()));
const chain = (o = () => ({}), host = 'zoupla.test/magasins') => N.map((n, i) => row(i, { name: `Zoupla ${n}`, website: `${host}/${n.toLowerCase()}`, ...o(i) }));
const all = (value) => N.map((_, i) => (typeof value === 'function' ? value(i) : value));
const only = (i) => (i ? { emails: [`deja${i}-invente@orange.fr`] } : {}); // seul le premier magasin est sans adresse

test('siège, groupe ou service clients, écrits près du téléphone de chaque magasin : à personne', async (t) => {
  assert.deepEqual((await world(t, (u) => tel(nth(u)) + GROUP, chain())).emails(), all(''));
  const national = (u) => `<h1>${N[nth(u)]}</h1>${FAR}Service clients 09 69 00 00 01 ${to('clients@zoupla.test')}`;
  assert.deepEqual((await world(t, national, chain(() => ({ phones: ['+33969000001'] })))).emails(), all(''));
});

test('le siège écrit sans lien, ou absent d’une page : pas donné au seul magasin sans adresse', async (t) => {
  const own = (i) => (i ? `patron${i}-invente@orange.fr` : '');
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}${own(nth(u))}<footer>Siège à Laval contact@groupe-invente.test</footer>`, chain())).emails(), all(own));
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}${own(nth(u))}${nth(u) === 5 ? '' : GROUP}`, chain())).emails(), all(own));
  // Trois magasins voisins cités sur chaque page : chacun garde la sienne.
  const box = (i) => `atelier@${N[i % 8].toLowerCase()}-auto.test`;
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}${to(box(nth(u)))}${FAR}${[1, 2, 3].map((d) => `${tel((nth(u) + d) % 8)}${to(box(nth(u) + d))}`).join('')}`, chain())).emails(), all(box));
});

test('chaque magasin garde la sienne, malgré le siège en bas de page', async (t) => {
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}patron${nth(u)}-invente@orange.fr${GROUP}`, chain())).emails(), all((i) => `patron${i}-invente@orange.fr`));
  const city = (i) => ({ city: TOWNS[i], postcode: `${35 + i}000`, name: 'Zoupla' });
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}${FAR}${to(`${TOWNS[nth(u)].toLowerCase()}@zoupla.test`)}`, chain(city))).emails(), all((i) => `${TOWNS[i].toLowerCase()}@zoupla.test`));
  // Le garage d'un réseau, avec sa propre maison.
  const garage = (u) => `${tel(nth(u))}${to(`contact@${N[nth(u)].toLowerCase()}-auto.test`)}<footer>info@zoupla.test</footer>`;
  assert.deepEqual((await world(t, garage, chain((i) => ({ name: `Garage ${N[i]}` })))).emails(), all((i) => `contact@${N[i].toLowerCase()}-auto.test`));
});

test('une seule page à lire : une voisine sert de comparaison, et sans elle l’adresse n’est pas donnée', async (t) => {
  const mine = (u) => `${tel(nth(u))}patron${nth(u)}-invente@orange.fr${GROUP}`;
  assert.equal((await world(t, mine, chain(only))).emails()[0], 'patron0-invente@orange.fr');
  for (const code of [null, 404, 503, 403]) {
    const w = await world(t, (u) => (nth(u) && code ? code : tel(nth(u)) + GROUP), chain(only));
    assert.equal(w.emails()[0], '', `voisine : ${code}`);
    assert.equal(w.asked.length, 2);
  }
  for (const code of [503, 403]) assert.deepEqual((await world(t, (u) => (nth(u) ? code : tel(0) + GROUP), chain())).emails(), all(''), `site ${code} après la première page`);
});

test('même page notée avec « ?utm_source= » : ce n’est pas une adresse commune à deux magasins', async (t) => {
  const shops = chain((i) => ({ name: i % 2 ? 'Zoupla' : 'Kwartz Drive', phones: [`+3329900000${i >> 1}`], website: `zoupla.test/magasins/${N[i >> 1].toLowerCase()}${i % 2 ? '?utm_source=gmb' : ''}` }));
  const w = await world(t, (u) => { const i = nth(u.split('?')[0]); return `${tel(i)}patron${i}-invente@orange.fr`; }, shops);
  assert.deepEqual(w.emails(), all((i) => `patron${i >> 1}-invente@orange.fr`));
});

test('site de la ville ou portail à plus de cinq commerces : la boîte de la mairie n’est à aucun', async (t) => {
  const shops = chain((i) => ({ name: `Boutik ${N[i]}` }), 'redon.test/commerces');
  for (const gap of [FAR, '']) for (const box of ['mairie-redon-invente@orange.fr', 'redon@redon.test']) assert.deepEqual((await world(t, (u) => `${tel(nth(u))}${gap}Mairie ${to(box)}`, shops)).emails(), all(''));
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}patron${nth(u)}-invente@orange.fr${FAR}${to('mairie-redon-invente@orange.fr')}`, shops)).emails(), all((i) => `patron${i}-invente@orange.fr`));
});

test('annuaire ou mairie : ni leur boîte, ni celle du voisin, près ou loin du téléphone', async (t) => {
  const go = async (site, html, name = 'Zinzolin') => (await world(t, (u) => (u === site ? html : 404), [row(1, { name, website: site })])).emails()[0];
  for (const gap of [FAR, '']) {
    assert.equal(await go('annuaire-invente.test/redon/zinzolin', `${tel(1)}${gap}${to('contact@annuaire-invente.test')}`), '');
    assert.equal(await go('redon.test/commerces/zinzolin', `${tel(1)}${gap}${to('contact@redon.test')}`), '');
  }
  assert.equal(await go('annuaire-invente.test/redon/zinzolin', `${tel(1)}zinzolin-invente@orange.fr<footer>${to('contact@annuaire-invente.test')}</footer>`), 'zinzolin-invente@orange.fr');
  // La boîte de la mairie, plus près du téléphone, n'efface pas celle du commerce.
  assert.match(await go('redon.test/commerces/zinzolin', `${to('contact@zinzolin.test')}${FAR}${to('mairie-redon-invente@orange.fr')}${tel(1)}`), /contact@zinzolin\.test/);
});

test('son propre site : l’adresse la plus proche du téléphone ne fait pas perdre « contact@ »', async (t) => {
  const go = async (path, html, more = {}) => (await world(t, (u) => ({ [`kermo.test/${path}`]: html, ...more })[u] ?? 404, [row(1, { name: 'Kermo', website: `kermo.test/${path}` })])).emails()[0].split(' ');
  for (const near of ['info@bazar-mauve.test', to('info@bazar-mauve.test'), to('compta@kermo.test'), to('recrutement@kermo.test'), to('jean@kermo.test'), to('kermo-invente@orange.fr')]) {
    const got = await go('nous-contacter', `<p>Écrivez-nous : ${to('contact@kermo.test')}</p>${FAR}${tel(1)}<p>${near}</p>`);
    assert.ok(got.includes('contact@kermo.test'), `${near} : ${got}`);
  }
  assert.deepEqual(await go('infos-pratiques', `${tel(1)}<p>Voisin : info@bazar-mauve.test</p><a href="/contact">Contact</a>`, { 'kermo.test/contact': '<p>contact@kermo.test</p>' }), ['contact@kermo.test']);
  // « contact@ » à côté du téléphone : celles des autres villes restent écartées.
  assert.deepEqual(await go('magasin-redon', `${tel(1)}<p>contact@kermo.test</p><p>vannes@kermo.test nantes@kermo.test</p>`), ['contact@kermo.test']);
});

test('petite enseigne : la boîte propre au magasin, sans celle du siège ; le siège écrit plus près ne l’efface pas', async (t) => {
  const three = chain().slice(0, 3);
  assert.deepEqual((await world(t, (u) => `${tel(nth(u))}patron${nth(u)}-invente@orange.fr<footer>${to('contact@zoupla.test')}</footer>`, three)).emails(), [0, 1, 2].map((i) => `patron${i}-invente@orange.fr`));
  for (const [i, l] of (await world(t, (u) => `${tel(nth(u))}<p>${to('contact@groupe-invente.test')}</p>${FAR}${to(`gare${nth(u)}@zoupla.test`)}`, three)).emails().entries()) assert.match(l, new RegExp(`gare${i}@zoupla\\.test`));
});

test('refus et pages vides : pas oubliés à l’actualisation suivante', async (t) => {
  let w = await world(t, () => 403, chain());
  assert.equal(w.asked.length, 1);
  for (let k = 0; k < 2; k++) assert.deepEqual([await w.again(), w.asked], [all(''), []]);
  w = await world(t, () => '<p>Bienvenue</p>', chain());
  assert.equal(w.asked.length, 5);
  await w.again();
  assert.deepEqual(w.asked, []);
});

test('panne du site : les adresses trouvées avant restent ; un refus ne les ramène pas', async (t) => {
  const good = (u) => `${tel(nth(u))}patron${nth(u)}-invente@orange.fr`;
  for (const [code, want] of [[503, all((i) => `patron${i}-invente@orange.fr`)], [403, all('')]]) {
    const w = await world(t, good, chain());
    w.page = () => code;
    w.s.forget();
    assert.deepEqual(await w.again(), want);
  }
});

test('lecture d’un clic : les deux fiches de la page gardent leur adresse, et le siège reste écarté', async (t) => {
  const shops = chain();
  Object.assign(shops[1], { website: shops[0].website });
  const w = await world(t, (u) => (nth(u) ? `${tel(nth(u))}${GROUP}` : `${tel(0)}un-invente@orange.fr${FAR}${tel(1)}deux-invente@orange.fr`), shops);
  const want = all((i) => ['un-invente@orange.fr', 'deux-invente@orange.fr'][i] ?? '');
  assert.deepEqual(w.emails(), want);
  await w.s.read(w.id, shops[0].key);
  await w.s.read(w.id, shops[3].key);
  assert.deepEqual(w.emails(), want);
  assert.deepEqual(await w.again(), want);
  // Aucune autre page de l'enseigne n'est connue : l'adresse du groupe n'est pas prise pour celle du magasin.
  w.s.forget();
  await w.s.read(w.id, shops[3].key);
  assert.equal(w.emails()[3], '');
});
