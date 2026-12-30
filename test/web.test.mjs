import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { tame } from '../src/reveal.mjs';
import { discover, extract, forbidden, guesses, isPublic, proves, read, visit } from '../src/web.mjs';

async function site(t, pages) {
  const hits = [];
  const s = http.createServer((req, res) => {
    hits.push(req.url);
    const p = pages[req.url];
    if (!p) return res.writeHead(404).end();
    if (p.to) return res.writeHead(302, { location: p.to }).end();
    res.writeHead(200, { 'content-type': p.type ?? 'text/html; charset=utf-8' });
    return res.end(p.body ?? p);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return { url: `http://cafe-ole.test:${s.address().port}/`, hits, options: { agent: 'test', any: true, gap: 1, resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) } };
}

test('adresses privées', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.100.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'x']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);
});

test('un nom qui mène au réseau interne est refusé, même après une redirection', async (t) => {
  await assert.rejects(read('http://localhost/', { agent: 'test' }), { code: 'EPRIVATE' });
  await assert.rejects(read('http://127.0.0.1/', { agent: 'test' }), /refusée/);
  await assert.rejects(read('http://[::1]/', { agent: 'test' }), /refusée/);
  await assert.rejects(read('http://a.fr:8790/', { agent: 'test' }), /port/);
  // Une page publique qui renvoie vers le réseau interne.
  const s = await site(t, { '/': { to: 'http://127.0.0.1/secret' } });
  t.mock.method(dns, 'lookup', (h, o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]));
  await assert.rejects(read(s.url, { agent: 'test', resolve: s.options.resolve }), /port refusé/);
});

test('robots.txt', () => {
  const r = 'User-agent: autre\nDisallow: /\n\nUser-agent: *\nDisallow: /prive\nAllow: /prive/ok\nDisallow: /*.pdf$\n';
  assert.equal(forbidden(r, '/'), false);
  assert.equal(forbidden(r, '/prive/x'), true);
  assert.equal(forbidden(r, '/prive/ok'), false);
  assert.equal(forbidden(r, '/a.pdf'), true);
  assert.equal(forbidden(r, '/a.pdfx'), false);
  assert.equal(forbidden('User-agent: *\nDisallow:', '/'), false);
  assert.equal(forbidden('User-agent: *\nDisallow: /', '/x'), true);
});

test('lecture d’une page : contacts gardés, pièges écartés', () => {
  const x = extract(`<!-- vieux@cafe-ole.fr --><script>var a="piege@cafe-ole.fr"</script>
    <a href="mailto:Bonjour%40cafe-ole.fr">écrire</a> resa&#64;cafe-ole.fr agence@webstudio.fr ole35@gmail.com
    <a href="tel:+33 2 99 00 00 01">appeler</a> SIRET 123 456 789 00012
    <a href="https://www.facebook.com/sharer.php?u=x">partager</a><a href='https://www.facebook.com/cafeole'>fb</a><a href="https://www.instagram.com/">i</a>
    <a href="/nous-contacter">Contact</a><a href="/ml">Mentions légales</a><a href="https://autre.fr/contact">x</a>`, 'https://www.cafe-ole.fr/');
  assert.deepEqual(x.emails, ['bonjour@cafe-ole.fr', 'resa@cafe-ole.fr', 'ole35@gmail.com']);
  assert.deepEqual(x.phones, ['+33 2 99 00 00 01']);
  assert.deepEqual(x.urls, ['https://www.facebook.com/cafeole']);
  assert.deepEqual([x.pages.contact, x.pages.legal, x.pages.more], ['https://www.cafe-ole.fr/nous-contacter', 'https://www.cafe-ole.fr/ml', []]);
});

test('mentions légales : ni le téléphone ni l’adresse de l’hébergeur', () => {
  const x = extract('<a href="mailto:support@ovh.com">OVH</a> 09 72 10 10 07 <a href="mailto:patron@cafe-ole.fr">x</a>', 'https://cafe-ole.fr/ml', { legal: true });
  assert.deepEqual([x.emails, x.phones], [['patron@cafe-ole.fr'], []]);
});

test('visite : accueil, contact puis mentions légales, seulement si nécessaire', async (t) => {
  const s = await site(t, {
    '/': { to: '/fr' }, '/fr': '<a href="/contact">Contact</a><a href="/legal">Mentions légales</a>',
    '/contact': 'Tél. 02 99 00 00 01', '/legal': 'patron@cafe-ole.fr',
  });
  const r = await visit(s.url, { ...s.options, country: 'FR' });
  assert.deepEqual([r.emails, r.phones], [['patron@cafe-ole.fr'], ['02 99 00 00 01']]);
  assert.match(r.form, /\/contact$/);
  assert.deepEqual(s.hits, ['/robots.txt', '/', '/fr', '/contact', '/legal']);
});

test('visite : un site qui refuse les robots n’est pas lu', async (t) => {
  const s = await site(t, { '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nDisallow: /' }, '/': 'a@cafe-ole.fr' });
  assert.deepEqual((await visit(s.url, s.options)).emails, []);
  assert.deepEqual(s.hits, ['/robots.txt']);
});

test('visite : le début d’une page trop lourde est lu', async (t) => {
  const s = await site(t, { '/': `<p>contact@cafe-ole.test</p><img src="data:image/png;base64,${'QUJD'.repeat(500_000)}"><p>fin@cafe-ole.test</p>` });
  assert.deepEqual((await visit(s.url, s.options)).emails, ['contact@cafe-ole.test']);
});

test('visite : sans e-mail, d’autres pages sont lues, puis on s’arrête', async (t) => {
  const s = await site(t, { '/': '<a href="/a-propos">À propos</a><a href="/nous-rejoindre">Nous rejoindre</a>', '/politique-de-confidentialite': 'dpo@cafe-ole.test bonjour@cafe-ole.test', '/conditions-generales-de-vente': 'x' });
  assert.deepEqual((await visit(s.url, s.options)).emails, ['bonjour@cafe-ole.test']);
  assert.deepEqual(s.hits, ['/robots.txt', '/', '/a-propos', '/sitemap.xml', '/contact', '/mentions-legales', '/politique-de-confidentialite']);
});

const CAFE = { name: 'SARL Café Olé', aka: '', phones: ['+33299000001'], siret: '12345678900012', address: '4 rue de Dinan', postcode: '35400', city: 'Saint-Malo' };

test('noms de domaine évidents', () => {
  assert.deepEqual(guesses(CAFE, 'FR'), ['cafeole.fr', 'cafeole.com', 'cafe-ole.fr', 'cafe-ole.com', 'cafe-ole-saint-malo.fr', 'cafe-ole-saint-malo.com', 'cafeolesaintmalo.fr', 'cafeolesaintmalo.com']);
  assert.deepEqual(guesses({ name: 'Zed & Co', city: '' }, 'GB'), ['zedandco.co.uk', 'zedandco.com', 'zedandco.uk', 'zed-and-co.co.uk', 'zed-and-co.com', 'zed-and-co.uk']);
  assert.deepEqual(guesses({ name: 'SCI', city: 'X' }, 'FR'), []);
  assert.deepEqual(guesses({ ...CAFE, aka: 'Autre', unsure: true }, 'FR')[0], 'cafeole.fr');
});

test('preuve : téléphone, SIREN ou adresse, jamais la ville seule', () => {
  const ok = (text, phones = []) => proves(CAFE, text, phones, 'FR');
  assert.ok(ok('', ['02 99 00 00 01']));
  assert.ok(ok('RCS Saint-Malo 123 456 789'));
  assert.ok(ok('SIRET : 12345678900012'));
  assert.ok(ok('4, Rue de DINAN – 35400 Saint-Malo'));
  for (const no of ['Café Olé, 35400 Saint-Malo', 'rue de Dinan, 22000', 'réf 1234567891', '02 99 00 00 02']) assert.ok(!ok(no, ['02 99 00 00 02']), no);
  assert.ok(!proves({ ...CAFE, address: '1 rue de Saint-Malo' }, 'rue de Saint-Malo 35400 Saint-Malo', [], 'FR'));
});

test('recherche du site : seulement avec une preuve', async (t) => {
  const s = await site(t, { '/': '<a href="/ml">Mentions légales</a>contact@cafe-ole.test', '/ml': 'RCS 123 456 789' });
  const options = { ...s.options, country: 'FR', known: async (h) => h === 'cafe-ole.fr', origin: () => [s.url] };
  const r = await discover(CAFE, options);
  assert.deepEqual([r.site, r.emails], [s.url, ['contact@cafe-ole.test']]);
  assert.equal(await discover({ ...CAFE, siret: '99999999900012' }, options), null);
  assert.equal(await discover(CAFE, { ...options, known: async () => false }), null);
});

test('recherche du site : un site disparu a pu changer de fin d’adresse', async (t) => {
  const s = await site(t, { '/': '4 rue de Dinan 35400 Saint-Malo contact@cafe-ole.test <a href="tel:0299000001">02 99 00 00 01</a>' });
  const seen = [];
  const options = { ...s.options, country: 'FR', known: async (h) => (seen.push(h), h === 'vieuxcafe.com'), origin: () => [s.url] };
  const c = { ...CAFE, oldSite: 'http://www.vieuxcafe.fr/' };
  assert.deepEqual((await discover(c, options)).emails, ['contact@cafe-ole.test']);
  assert.ok(!seen.includes('vieuxcafe.fr'));
  assert.equal(await discover({ ...c, phones: [] }, options), null, 'la rue ne suffit pas : le nom a pu être repris');
});

test('lecture : adresses écrites de façon inhabituelle', () => {
  const read = (html) => extract(html, 'https://cafe-ole.fr/').emails;
  assert.deepEqual(read(`<a href="mailto:contact@cafe-ole.fr">${'<span class="x">'.repeat(40)}Écrire</a>`), ['contact@cafe-ole.fr']);
  assert.deepEqual(read('<a href="mailto:a@cafe-ole.fr, b@cafe-ole.fr?subject=x">x</a>'), ['a@cafe-ole.fr', 'b@cafe-ole.fr']);
  assert.deepEqual(read('écrire à salut@cafeole.fr'), ['salut@cafeole.fr'], 'même nom, sans tiret');
  assert.deepEqual(read('<meta name="description" content="Café à Saint-Malo contact@cafe-ole.fr">'), ['contact@cafe-ole.fr']);
  assert.deepEqual(read('<script>window.x={"a":["B","bonjour@cafe-ole.fr"]}</script>'), ['bonjour@cafe-ole.fr'], 'page sans texte');
  assert.deepEqual(read(`<p>${'mot '.repeat(200)}</p><script>window.x={"a":["B","bonjour@cafe-ole.fr"]}</script>`), []);
  assert.deepEqual(read('votre.email@cafe-ole.fr'), []);
  assert.deepEqual(read('<a href="mailto:cafe-ole-invente@orange.fr.un">x</a>'), ['cafe-ole-invente@orange.fr']);
  const start = Date.now();
  assert.deepEqual(read(`<a href="mailto:${'a'.repeat(60_000)}">x</a> contact@cafe-ole.fr`), ['contact@cafe-ole.fr']);
  assert.ok(Date.now() - start < 700);
});

test('visite : balises, blocs et mots sans fin sont écartés avant la lecture', async (t) => {
  for (const unit of ['<a href="x" ', '<meta name="description" ', '<script>', '<!--x>', '<a href=x <script></script>', 'a.']) {
    const s = await site(t, { '/': `<p>contact@cafe-ole.test</p>${unit.repeat(1_000_000 / unit.length)}` });
    const start = Date.now();
    assert.deepEqual((await visit(s.url, s.options)).emails, ['contact@cafe-ole.test'], unit);
    assert.ok(Date.now() - start < 4000, unit);
  }
  assert.equal(tame('<p title="a<b">1 < 2</p><a href="x">é</a>'), '<p title="a<b">1 < 2</p><a href="x">é</a>');
});

test('lecture : un serveur qui change de protocole ne fait pas attendre pour toujours', async (t) => {
  const s = net.createServer((c) => c.on('error', () => {}).once('data', () => c.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => s.close());
  const late = new Promise((_, no) => setTimeout(no, 3000, new Error('figé')).unref());
  await assert.rejects(Promise.race([read(`http://127.0.0.1:${s.address().port}/`, { agent: 'x', any: true, resolve: undefined }), late]), /coupée/);
});

test('visite : une page piégée ne bloque pas le serveur', async (t) => {
  for (const [name, body] of Object.entries({ '/': '<a data-user="x" '.repeat(80_000), '/robots.txt': `User-agent: *\nDisallow: /${'*a'.repeat(90)}$` })) {
    const s = await site(t, { '/': '<a href="/contact/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaab">Contact</a>', [name]: name === '/' ? body : { type: 'text/plain', body } });
    const start = Date.now();
    await visit(s.url, s.options).catch((e) => assert.equal(e.code, 'ERR_SCRIPT_EXECUTION_TIMEOUT'));
    assert.ok(Date.now() - start < 5000, name);
  }
});

test('recherche du site : une panne n’est pas prise pour une absence', async (t) => {
  const s = await site(t, { '/': 'autre commerce' });
  const options = { ...s.options, country: 'FR', known: async (h) => h === 'cafe-ole.fr' };
  assert.equal(await discover(CAFE, { ...options, origin: () => [s.url] }), null);
  assert.equal(await discover(CAFE, { ...options, origin: () => ['http://cafe-ole.test:1/'] }), undefined);
  assert.equal(await discover(CAFE, { ...options, known: async () => undefined }), undefined);
});

test('refus passager : le site n’est pas pris pour un site sans contact', async (t) => {
  let busy = true;
  const s = http.createServer((q, r) => {
    if (q.url === '/robots.txt') return r.writeHead(404).end();
    if (busy) return r.writeHead(429, { 'retry-after': '60' }).end();
    return r.writeHead(q.url === '/contact' ? 503 : 200, { 'content-type': 'text/html', 'retry-after': '60' }).end('<a href="/contact">Contact</a> Site : agence@webmestre.fr');
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const url = `http://127.0.0.1:${s.address().port}/`;
  const o = { agent: 'x', any: true, gap: 0, resolve: undefined };
  await assert.rejects(visit(url, o), { code: 'EBUSY' });
  busy = false;
  const found = await visit(url, o);
  assert.deepEqual([found.deep, found.emails], [0, []]);
});
