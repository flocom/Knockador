import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { csvRows } from '../public/importer.js';
import { Directories, SOURCES, matcher } from '../src/sources/directories.mjs';
import { extract, visit } from '../src/web.mjs';

const WANTED = 'bonjour@cafe-ole.fr';
const found = (html) => extract(html, 'https://www.cafe-ole.fr/').emails;
const rot13 = (s) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < 'n' ? 13 : -13)));
const cloudflare = (s) => [0x5a, ...Buffer.from(s).map((x) => x ^ 0x5a)].map((x) => x.toString(16).padStart(2, '0')).join('');
const typo3 = (s, by) => s.replace(/[\s\S]/g, (c) => {
  const n = c.charCodeAt(0);
  const range = [[0x2b, 0x3a], [0x40, 0x5a], [0x61, 0x7a]].find(([a, b]) => n >= a && n <= b);
  return range ? String.fromCharCode(range[0] + ((n - range[0] + by + 10 * (range[1] - range[0] + 1)) % (range[1] - range[0] + 1))) : c;
});

test('adresses cachées : chaque écriture connue est lue', () => {
  const cases = {
    'Cloudflare, attribut': `<a class="__cf_email__" data-cfemail="${cloudflare(WANTED)}">[email&#160;protected]</a>`,
    'Cloudflare, lien': `<a href="/cdn-cgi/l/email-protection#${cloudflare(WANTED)}">écrire</a>`,
    'entités HTML': '<a href="&#109;ailto:bonjour&#x40;cafe-ole&#46;fr">x</a>',
    'WordPress, ROT13': `<a href="javascript:;" data-enc-email="${rot13('bonjour')}[at]${rot13('cafe-ole.fr')}">x</a>`,
    'ROT13 dans un lien': `<a onclick="go('${rot13('mailto:' + WANTED)}')">x</a>`,
    'base64': `<a data-link="${Buffer.from(`mailto:${WANTED}`).toString('base64')}">x</a>`,
    'base64 dans un script': `<script>document.write(atob("${Buffer.from(WANTED).toString('base64')}"))</script>`,
    'Joomla': "<script>var addy1 = 'bonjour' + '&#64;'; addy1 = addy1 + 'cafe-ole' + '&#46;' + 'fr';</script>",
    'TYPO3, ancien': `<a href="javascript:linkTo_UnCryptMailto('${typo3(`mailto:${WANTED}`, 2)}');">x</a>`,
    'TYPO3, nouveau': `<a href="#" data-mailto-token="${typo3(`mailto:${WANTED}`, -3).replace(/"/g, '&quot;')}" data-mailto-vector="1">x</a>`,
    'deux attributs': '<span class="m" data-user="bonjour" data-domain="cafe-ole.fr"></span>',
    'arobase écrite': '<p>bonjour [at] cafe-ole [dot] fr</p>',
    'arobase en toutes lettres': '<p>bonjour (arobase) cafe-ole.fr</p>',
    'texte retourné': `<span style="unicode-bidi:bidi-override;direction:rtl">${[...WANTED].reverse().join('')}</span>`,
    'données JavaScript': '<script id="__NEXT_DATA__" type="application/json">{"contact":{"email":"bonjour@cafe-ole.fr"}}</script>',
    'données échappées': '<script>self.x.push([1,"{\\"contactEmail\\":\\"bonjour\\u0040cafe-ole.fr\\"}"])</script>',
    'codes de caractères': `<script>var m='mailto:'+String.fromCharCode(${[...WANTED].map((c) => c.charCodeAt(0)).join(',')});</script>`,
  };
  assert.deepEqual(Object.entries(cases).filter(([, html]) => found(html).join() !== WANTED).map(([name, html]) => [name, found(html)]), []);
});

test('adresses écartées : juridiques, collées au mot suivant, ou d’autres franchisés', () => {
  const site = (html) => extract(html, 'https://www.cafe-ole.fr/').emails;
  assert.deepEqual(site('<a href="mailto:whistleblowing@cafe-ole.fr">a</a> lopd@cafe-ole.fr dpo_france@cafe-ole.fr infoprivacy@cafe-ole.fr noreply@cafe-ole.fr'), []);
  assert.deepEqual(site('bonjour@cafe-ole.froudpo.cafeole'), []);
  assert.deepEqual(site('a.b@gmail.com c.d@orange.fr e.f@free.fr bonjour@cafe-ole.fr'), ['bonjour@cafe-ole.fr']);
  assert.deepEqual(site('patron.ole@gmail.com'), ['patron.ole@gmail.com']);
});

test('adresses cachées : rien d’inventé', () => {
  for (const html of ['<p>Ouvert (a) partir de 9h.fr</p>', '<script>var x="logo@2x.png"</script>', '<a data-cfemail="zz">x</a>', '<script>{"email":"votre email"}</script>', '<script>{"email":"support@theme-vendeur.com"}</script>', '<img data-link="QUJDREVGR0hJSktM">']) assert.deepEqual(found(html), [], html);
});

async function serve(t, pages) {
  const hits = [];
  const s = http.createServer((req, res) => {
    hits.push(req.url);
    const p = pages[req.url] ?? pages[req.url.split('?')[0]];
    if (!p) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': p.type ?? 'text/html; charset=utf-8', ...p.headers });
    return res.end(p.body ?? p);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return { url: `http://cafe-ole.test:${s.address().port}/`, port: s.address().port, hits, options: { agent: 'test', any: true, gap: 1, resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) } };
}

test('visite selon la technologie : WordPress, Shopify, plan du site, site en JavaScript', async (t) => {
  const mail = 'bonjour@cafe-ole.test';
  const kinds = {
    wordpress: { '/': '<link rel="stylesheet" href="/wp-content/a.css">', '/wp-json/wp/v2/pages': { type: 'application/json', body: JSON.stringify([{ content: { rendered: `<a href="mailto:${mail}">x</a>` } }]) } },
    shopify: { '/': '<script src="https://cdn.shopify.com/a.js"></script>', '/policies/legal-notice': mail },
    plan: { '/': 'x'.repeat(2000), '/robots.txt': { type: 'text/plain', body: 'Sitemap: /' }, '/sitemap.xml': { type: 'application/xml', body: '<sitemapindex><loc>http://cafe-ole.test/page-sitemap.xml</loc></sitemapindex>' } },
    javascript: { '/': '<div id="root"></div><script type="module" src="/assets/index.js"></script>', '/assets/index.js': { type: 'text/javascript', body: `r("a",{href:"mailto:${mail}"})` } },
  };
  for (const kind of ['wordpress', 'shopify', 'javascript']) {
    const s = await serve(t, kinds[kind]);
    assert.deepEqual((await visit(s.url, s.options)).emails, [mail], kind);
  }
  const s = await serve(t, {});
  Object.assign(s, await serve(t, { '/': 'x'.repeat(2000), '/sitemap.xml': { type: 'text/xml', body: '<urlset><url><loc>http://cafe-ole.test/notre-adresse/contact-equipe</loc></url></urlset>' } }));
  await visit(s.url, s.options);
  assert.ok(s.hits.includes('/sitemap.xml'));
  assert.ok(s.hits.length <= 15, `${s.hits.length} pages demandées`);
});

test('annuaires : seules les lignes utiles sont gardées, une panne laisse servir l’ancien', async (t) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'ann-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const head = ['Numéro SIRET site', 'Code postal (coord. structure)', "Prénom d'exercice", "Nom d'exercice", 'Raison sociale site', 'Enseigne commerciale site', 'Téléphone (coord. structure)', 'Téléphone 2 (coord. structure)', 'Adresse e-mail (coord. structure)'];
  const sante = [head, ['12345678900012', '35400', 'ZOE', 'MARTIN', 'CABINET ZOE', '', '0299000001', '', 'zoe@exercice.fr'], ['', '35400', 'A', 'B', '', '', '', '', ''], ['', '75001', 'C', 'D', '', '', '', '', 'c@mssante.fr']].map((r) => r.join('|')).join('\n');
  const diag = Buffer.from('"Nom";"Prenom";"Societe";"CP";"Tel1";"Tel2";"email";"N\n certificat"\n"LEGRAND";"Hélène";"DIAG; OUEST";"35400";"02.99.00.00.02";"";"helene@diag.fr";"1"\n', 'latin1');
  const pages = {};
  const s = await serve(t, pages);
  const at = `http://127.0.0.1:${s.port}`;
  pages['/x/annuaire-des-diagnostiqueurs-immobiliers/'] = { type: 'application/json', body: JSON.stringify({ resources: [{ title: 'Annuaire des diagnostiqueurs', url: `${at}/diag.csv`, last_modified: '2026' }] }) };
  pages[`/x/${SOURCES[0].dataset}/`] = { type: 'application/json', body: JSON.stringify({ resources: [{ title: 'ps-libreacces-personne-activite.txt', url: `${at}/sante.txt`, last_modified: '2026' }] }) };
  pages['/diag.csv'] = { type: 'text/csv', body: diag };
  pages['/sante.txt'] = { type: 'text/plain', headers: { 'content-encoding': 'gzip' }, body: gzipSync(sante) };
  const d = new Directories({ base: `${at}/x`, cache, agent: 'test', wait: 1, log: { error() {} }, sources: SOURCES.slice(0, 2) });
  const { rows, late } = await d.contacts({ postcodes: new Set(['35400']) });
  assert.equal(late, false);
  assert.deepEqual(rows.map((r) => r.email).sort(), ['helene@diag.fr', 'zoe@exercice.fr']);
  const match = matcher(rows);
  const c = (more) => ({ name: 'X', siret: '', phones: [], postcode: '35400', section: 'Q', ...more });
  assert.deepEqual(match(c({ siret: '12345678900012' })), ['zoe@exercice.fr']);
  assert.deepEqual(match(c({ phones: ['+33299000002'] })), ['helene@diag.fr']);
  assert.deepEqual(match(c({ name: 'MARTIN Zoé' })), ['zoe@exercice.fr']);
  assert.deepEqual(match(c({ name: 'AUTRE Paul', siret: '99999999900011', phones: ['+33299000001'] })), [], 'confrère du même cabinet');
  assert.deepEqual(match(c({ name: 'MARTIN Zoé', section: 'F' })), [], 'homonyme d’un autre métier');
  assert.deepEqual(match(c({ name: 'MARTIN Zoé', postcode: '22000' })), []);
  assert.deepEqual(match(c({ name: 'Diag Ouest', section: 'M' })), ['helene@diag.fr']);
  const many = matcher(['a', 'b', 'c', 'd'].map((x) => ({ siret: '1', postcode: '35400', person: x, names: [], phones: [], email: `${x}@h.fr`, fit: () => true })));
  assert.deepEqual(many(c({ siret: '1' })), [], 'clinique partagée');

  const before = s.hits.length;
  await d.contacts({ postcodes: new Set(), sections: ['Q'] });
  assert.equal(s.hits.length, before, 'le fichier local suffit');
  for (const f of fs.readdirSync(cache)) fs.utimesSync(path.join(cache, f), 1, 1);
  for (const k of Object.keys(pages)) delete pages[k];
  assert.equal((await d.contacts({ postcodes: new Set(['35400']) })).rows.length, 2);
  assert.deepEqual(fs.readdirSync(cache).filter((f) => f.endsWith('.part')), []);
});

test('lecture CSV : guillemets, séparateurs et retours à la ligne', () => {
  assert.deepEqual([...csvRows('a;"b;1"\r\n"c\n2";"d""3"', ';')], [['a', 'b;1'], ['c\n2', 'd"3']]);
});
