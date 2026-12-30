// Visite d'un site : pages au nom de la ville, listes de magasins, renvois, robots.txt, nombre de pages. Commerces et adresses inventés.
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { nick, towns } from '../src/names.mjs';
import { beside, extract, own, proves, visit } from '../src/web.mjs';

const T = '02 99 00 00 01';
const H = `<header>${T}</header>`;
const C = '<a href="/contact">Contact</a>';
const ABOUT = '<a href="/a-propos">À propos de notre boutique à Redon</a>';
const m = (e) => `<a href="mailto:${e}">Écrire</a>`;
const local = (h, o, done) => (o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4));

/** Sites de test : nom -> chemin -> page ; « >url » renvoie ailleurs. Rend les e-mails gardés pour le commerce, comme la recherche, et les pages demandées. */
let sites = {};
let asked = [];
const server = http.createServer((q, r) => {
  const host = q.headers.host.split(':')[0];
  asked.push(host + q.url);
  const page = sites[host]?.[q.url];
  if (page === undefined) return r.writeHead(404).end();
  if (page[0] === '>') return r.writeHead(302, { location: port(page.slice(1)) }).end();
  r.writeHead(200, { 'content-type': q.url === '/robots.txt' ? 'text/plain' : 'text/html; charset=utf-8' }).end(page.replaceAll('PORT', server.address().port));
});
const port = (u) => u.replace(/^(http:\/\/[^/:]+)\//, `$1:${server.address().port}/`);
test.before(() => new Promise((ok) => server.listen(0, '127.0.0.1', ok)));
test.after(() => (server.closeAllConnections(), server.close()));
const go = async (all, more, country = 'FR') => {
  sites = all;
  asked = [];
  const c = { key: 'k', name: 'Zinzolin', aka: '', legal: '', siret: '', section: 'G', activity: 'Commerce', address: '12 rue du Puits', postcode: '35600', city: 'Redon', phones: ['+33299000001'], website: 'http://zinzolin.test/', ...more };
  c.website = port(c.website);
  const found = await visit(c.website, { agent: 'test', any: true, gap: 0, country, resolve: local, names: [c.name], town: towns(c), boxes: nick(c), shops: [c], here: (text, phones) => (proves(c, text, phones, country, '', 'numéro') ? [c.key] : []) });
  if (found.moved) c.website = found.moved;
  return own(c, found, country).emails;
};
const one = (pages, more, country) => go({ 'zinzolin.test': pages }, more, country);
const HOTEL = { name: 'Hôtel Zinzolin', section: 'I', activity: 'Hôtel' };

test('page sur la ville : ni l’office de tourisme, ni la mairie, ni un client', async () => {
  const town = (label, body, more) => one({ '/': `${H}<a href="/ville">${label}</a>`, '/ville': H + body, ...more }, HOTEL);
  assert.deepEqual(await town('Que faire à Redon', m('info@pays-kwartz.test'), { '/mentions-legales': 'contact@zinzolin.test' }), ['contact@zinzolin.test']);
  assert.deepEqual(await town('La ville de Redon', m('accueil@mairie-kwartz.test')), []);
  assert.deepEqual(await town('Avis de nos clients de Redon', 'Merci ! marie.zed-invente@gmail.com'), []);
  assert.deepEqual(await one({ '/': `${C}<a href="/ville">Que faire à Redon</a>`, '/contact': T, '/ville': H + m('info@pays-kwartz.test') }, HOTEL), []);
  assert.deepEqual(await one({ '/': '0113 000 0001<a href="/do">Things to do in Leeds</a>', '/do': `0113 000 0001 ${m('info@visit-kwartz.test')}` }, { ...HOTEL, city: 'Leeds', postcode: 'LS1 4AB', phones: ['+441130000001'] }, 'GB'), []);
  // Un mot en commun ne suffit pas.
  const canoe = { '/': `${H}<a href="/ville">Que faire à Redon</a>`, '/ville': H + m('info@canoe-vilaine.test'), '/mentions-legales': 'contact@hotel-vilaine.test' };
  assert.deepEqual(await go({ 'hotel-vilaine.test': canoe }, { ...HOTEL, name: 'Hôtel de la Vilaine', website: 'http://hotel-vilaine.test/' }), ['contact@hotel-vilaine.test']);
});

test('page du magasin d’ici : sa boîte, ou celle au nom du commerce', async () => {
  const at = (e, more, home = H) => go({ 'zinzolin.test': { '/': `${home}<a href="/redon">Redon</a>`, '/redon': T + m(e) } }, { address: '', ...more });
  assert.deepEqual(await at('redon@zinzolin.test'), ['redon@zinzolin.test']);
  assert.deepEqual(await at('contact@zinzolin-redon.test'), ['contact@zinzolin-redon.test']);
  assert.deepEqual(await at('contact@kermo-auto.test', { name: 'Zinzolin Kermo' }), ['contact@kermo-auto.test']);
  assert.deepEqual(await at('contact@zinzolin-kermo.test', {}, ''), ['contact@zinzolin-kermo.test'], 'son téléphone n’est que sur cette page');
});

test('page habituelle qui nomme la ville ou les magasins : lue comme avant', async () => {
  const about = (page, home = '', label = ABOUT, more = {}) => one({ '/': home + C + label, '/contact': '<form></form>', '/a-propos': page }, more);
  assert.deepEqual(await about(m('contact@zinzolin.test')), ['contact@zinzolin.test']);
  assert.equal(asked.filter((u) => u.endsWith('/a-propos')).length, 1, 'une seule demande');
  assert.deepEqual(await about(m('anne@zinzolin.test'), '', '<a href="/a-propos">À propos de nos magasins</a>'), ['anne@zinzolin.test']);
  // Son téléphone, ou un numéro écrit sur tout le site : ce n'est pas la page d'un voisin.
  assert.deepEqual(await about(H + m('anne@zinzolin.test'), H), ['anne@zinzolin.test']);
  assert.deepEqual(await about(H + m('anne@zinzolin.test') + m('paul@zinzolin.test'), H), ['anne@zinzolin.test', 'paul@zinzolin.test']);
  assert.deepEqual(await about(`${T}, fax 02 99 00 00 02, 06 00 00 00 09 ${m('fleurs-invente@orange.fr')}`), ['fleurs-invente@orange.fr']);
  assert.deepEqual(await about(`06 00 00 00 09 ${m('couvreur-invente@orange.fr')}`, '06 00 00 00 09'), ['couvreur-invente@orange.fr']);
  const data = '<script type="application/ld+json">{"telephone":"0299000088"}</script>';
  assert.deepEqual(await about(data + m('anne@zinzolin.test'), data), ['anne@zinzolin.test']);
  // Un numéro qui n'est que là : peut-être un autre magasin.
  assert.deepEqual(await one({ '/': `${C}<a href="/gare">Contact Redon gare</a>`, '/contact': 'x', '/gare': `02 99 00 00 77 ${m('redon.gare@zinzolin.test')}` }), []);
  assert.deepEqual(await about(`02 99 00 00 77 ${m('contact@zinzolin.test')}`), ['contact@zinzolin.test']);
});

test('liste des magasins et pages du menu : pas l’adresse d’un autre magasin de l’enseigne', async () => {
  const shops = (...l) => one({ '/': '<a href="/magasins">Nos magasins</a>', '/magasins': l.map(m).join(' ') });
  assert.deepEqual(await shops('contact@zinzolin-lyon.test', 'info@zinzolin-metz.test'), []);
  assert.deepEqual(await shops('contact@zinzolin-lyon.test', 'contact@zinzolin-redon.test'), ['contact@zinzolin-redon.test']);
  assert.deepEqual(await shops('contact@zinzolin.test'), ['contact@zinzolin.test']);
  const page = (e) => go({ 'gdp35.test': { '/': `${H}<a href="/actu">Actu</a>`, '/actu': m(e) } }, { name: 'Garage du Port', website: 'http://gdp35.test/' });
  assert.deepEqual(await page('contact@garageduport.test'), ['contact@garageduport.test']);
  assert.deepEqual(await page('contact@port-kwartz.test'), []);
});

test('un autre sous-domaine a son propre robots.txt', async () => {
  const at = (robots) => go({ 'zinzolin.test': { '/': '<a href="/magasins">Nos magasins</a>', '/magasins': '>http://magasins.zinzolin.test/' }, 'magasins.zinzolin.test': { ...(robots && { '/robots.txt': `User-agent: *\nDisallow: ${robots}` }), '/': '<a href="/redon">Redon</a>', '/redon': `${T} redon@zinzolin.test` } }, { address: '' });
  for (const no of ['/', '/redon']) {
    assert.deepEqual(await at(no), []);
    assert.ok(asked.includes('magasins.zinzolin.test/robots.txt') && !asked.includes('magasins.zinzolin.test/redon'));
  }
  assert.deepEqual(await at(''), ['redon@zinzolin.test']);
  assert.deepEqual(await at('/admin'), ['redon@zinzolin.test']);
  assert.deepEqual(await one({ '/robots.txt': 'User-agent: *\nDisallow: /prive', '/': C, '/contact': '>http://zinzolin.test/prive', '/prive': 'contact@zinzolin.test' }), []);
});

test('domaine changé : l’adresse à l’ancien nom reste, celle du nouveau est prise', async () => {
  const at = (website, path, mail) => go({ [new URL(website).hostname]: { [new URL(website).pathname]: `>http://kwartz-auto.test${path}` }, 'kwartz-auto.test': { [path]: `<h1>Garage du Port</h1>${T}${C}`, '/contact': mail } }, { name: 'Garage du Port', website });
  assert.deepEqual(await at('http://gdp35.test/', '/fr/', 'contact@gdp35.test'), ['contact@gdp35.test']);
  assert.deepEqual(await at('http://gdp35.test/garages/redon', '/garages/redon', 'contact@gdp35.test'), ['contact@gdp35.test']);
  assert.deepEqual(await at('http://garages.gdp35.test/redon', '/garages/redon', 'contact@gdp35.test'), ['contact@gdp35.test']);
  assert.deepEqual(await at('http://zoupla.example/garages/redon', '/garages/redon', 'redon@zoupla.test'), ['redon@zoupla.test']);
  assert.deepEqual(await at('http://gdp35.test/garages/redon', '/garages/redon', 'redon7@kwartz-auto.test'), ['redon7@kwartz-auto.test']);
  assert.deepEqual(await at('http://gdp35.test/fr/', '/redon/garage-du-port', 'contact@kwartz-auto.test'), [], 'renvoyé vers un annuaire');
});

test('les pages de magasins ne prennent pas la place du plan du site', async () => {
  const x = Object.fromEntries('contact mentions-legales redon redon-gare devis reservation equipe infos-pratiques nous-contacter contact-us content/2-mentions-legales content/3-conditions-utilisation'.split(' ').map((p) => [`/${p}`, 'x']));
  const home = `prestashop <a href="/magasins">Nos magasins</a>${C}<a href="/mentions-legales">Mentions légales</a>${['devis', 'reservation', 'equipe', 'infos-pratiques'].map((p) => `<a href="/${p}">${p}</a>`).join('')}`;
  assert.deepEqual(await one({ ...x, '/': home, '/magasins': '<a href="/redon">Redon</a><a href="/redon-gare">Redon gare</a>', '/sitemap.xml': '<loc>http://zinzolin.test:PORT/a-propos-de-nous</loc>', '/a-propos-de-nous': 'contact@zinzolin.test' }), ['contact@zinzolin.test']);
});

test('« Service presse » : un lien du menu n’est pas la légende d’une adresse', () => {
  const read = (html) => { const x = extract(html, 'https://zinzolin.test/contact', { names: ['Zinzolin'], town: ['redon'], country: 'FR', close: true }); return [...x.emails, ...x.maybe]; };
  for (const menu of ['<a href="/p">Service presse</a>', '<li><a href="/p"><b>Press office</b></a></li>']) {
    assert.deepEqual(read(`<nav>${menu}</nav><h1>Contact</h1>${m('info@groupe-kwartz.test')}`), ['info@groupe-kwartz.test']);
    assert.deepEqual(read(`<nav>${menu}</nav><h1>Contact</h1>info@groupe-kwartz.test`), ['info@groupe-kwartz.test']);
  }
  for (const mail of [m('anne@agencezed.test'), 'anne@agencezed.test', 'anne @ agencezed.test', 'anne@agence&shy;zed.test', 'anne<span>@agencezed.test</span>']) assert.deepEqual(read(`<h2>Contact presse</h2><p>Agence Zed : ${mail}</p>`), [], mail);
});

test('longue liste de membres : lue sans dépasser le temps d’une page', () => {
  const html = Array.from({ length: 1500 }, (_, i) => `<div><h3>Atelier ${i}</h3><p>${'Présentation de cet adhérent. '.repeat(8)}</p><p>02 99 ${String(10000 + i).slice(1, 3)} ${String(10000 + i).slice(3)} 11</p><p>patron@atelier${i}-invente.fr</p></div>`).join('');
  const emails = Array.from({ length: 1500 }, (_, i) => `patron@atelier${i}-invente.fr`);
  const c = (p) => ({ phones: [p], address: '', postcode: '35600' });
  const cost = () => {
    const t = performance.now();
    for (let i = 0; i < 5; i++) assert.equal(beside(html, emails, c(`+3329900000${i}`), 'FR'), '');
    return performance.now() - t;
  };
  const read = performance.now();
  extract(html, 'https://maison-kwartz.test/adherents', { names: ['Zinzolin'], town: ['redon'], country: 'FR', close: true });
  const once = performance.now() - read;
  assert.ok(Math.min(cost(), cost(), cost()) < 4 * once, 'cinq commerces : pas une relecture de la page par adresse');
  assert.equal(beside(html, emails, c('+33299012311'), 'FR'), 'patron@atelier123-invente.fr');
  const calls = `<p>Appelez le ${T}</p>`.repeat(25);
  assert.equal(beside(`${calls}${'<p>'.repeat(3000)}${T} atelier@kermo-auto.test`, ['atelier@kermo-auto.test'], c('+33299000001'), 'FR'), 'atelier@kermo-auto.test', 'numéro répété sur des boutons');
});
