// Ne jamais donner à un commerce l'adresse d'un autre, dans tous les pays. Toutes les coordonnées sont inventées.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { NONE, email } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { calls } from '../src/lands.mjs';
import { lookups } from '../src/lookup.mjs';
import { dedupe, lenders, pairs, words } from '../src/merge.mjs';
import { kin, nick, towns, undot } from '../src/names.mjs';
import { Searches } from '../src/search.mjs';
import { Archive } from '../src/sources/archive.mjs';
import { Areas, AREAS } from '../src/sources/areas.mjs';
import { Directories, matcher } from '../src/sources/directories.mjs';
import { Norway } from '../src/sources/registers.mjs';
import { ROLE, discover, extract, guesses, own, proves, shown, visit } from '../src/web.mjs';
import { fake, quiet, until } from './help.mjs';

const card = (more) => ({ key: more.name, names: [more.name], siret: '', siren: '', legal: '', aka: '', naf: '', section: 'G', activity: 'Commerce', address: '', postcode: '', city: '', lat: 46.2, lon: 6.1, distance: 1, sources: ['osm'], ...NONE, ...more });
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

async function site(t, pages, country) {
  const s = http.createServer((req, res) => res.writeHead(pages[req.url] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(pages[req.url]));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return visit(`http://zoupla.test:${s.address().port}/`, { agent: 'test', any: true, gap: 1, country, names: ['Zoupla'], resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) });
}

test('mentions légales : l’adresse d’une autorité ou d’un ordre n’est pas celle du commerce', async (t) => {
  for (const [country, text] of [
    ['GB', 'Zoupla Ltd is a company registered in England. Complain to the Information Commissioner icocasework@ico.org.uk'], ['IT', 'Titolare del trattamento Zoupla. Garante protocollo@gpdp.it'],
    ['DE', 'Inhaberin Zoupla. Zuständige Kammer: Kammer Invente info@kammer-invente.de'], ['PL', 'Właściciel Zoupla. Prezes Urzędu kancelaria@uodo.gov.pl'],
  ]) {
    const r = await site(t, { '/': '<a href="/legal">Legal</a>', '/legal': `<p>${text}</p>` }, country);
    assert.deepEqual(r.emails, [], country);
  }
  assert.deepEqual(extract('<p>library@ville-invente.gov.uk</p>', 'https://ville-invente.gov.uk/', { country: 'GB', close: true }).emails, ['library@ville-invente.gov.uk']);
});

test('un métier en commun ne fait pas un nom en commun', () => {
  for (const [name, mail, country] of [['Zoupla Pharmacy', 'info@pharmacyautre.org', 'GB'], ['Optik Zoupla', 'info@optik-anders.de', 'DE'], ['Sushi Zoupla', 'info@sushi-anders.de', 'DE'], ['Reisebüro Zoupla', 'info@reisebuero-anders.de', 'DE'], ['Φαρμακείο Ζούπλα', 'info@farmakeio-allo.gr', 'GR']]) assert.ok(!kin([name], mail, '', country), name);
  assert.ok(kin(['Optik Zoupla'], 'info@zoupla-optik.de', '', 'DE'));
});

test('villes : tréma, suffixe et deux langues', () => {
  const kept = (city, emails, country) => own(card({ name: 'Enseigne', city, website: 'https://enseigne.test/' }), { emails }, country).emails;
  assert.deepEqual(kept('München', ['berlin@enseigne.de', 'muenchen@enseigne.de', 'hamburg@enseigne.de'], 'DE'), ['muenchen@enseigne.de']);
  assert.deepEqual(kept('Frankfurt am Main', ['berlin@enseigne.de', 'frankfurt@enseigne.de'], 'DE'), ['frankfurt@enseigne.de']);
  assert.deepEqual(kept('Biel/Bienne', ['bern@enseigne.ch', 'biel@enseigne.ch'], 'CH'), ['biel@enseigne.ch']);
  assert.ok(kept('München', ['filiale-muenchen@enseigne.de', 'info@enseigne.de'], 'DE').includes('filiale-muenchen@enseigne.de'));
  assert.ok(!kin(['Zahnarztpraxis Frankfurt'], 'info@werbung-frankfurt.de', towns({ city: 'Frankfurt am Main' }), 'DE'));
  // En France : un service n'est pas une ville, et « St » vaut « Saint ».
  for (const m of ['boutique-en-ligne@enseigne.fr', 'agence-location@enseigne.fr', 'agence-stgregoire@enseigne.fr']) assert.deepEqual(kept('Saint-Grégoire', [m], 'FR'), [m]);
  assert.deepEqual(kept('Rennes', ['magasin.nantes@enseigne.fr'], 'FR'), []);
});

test('téléphones : ni années, ni dates, ni horaires, ni code postal, ni fax', () => {
  for (const [text, country] of [['Das Hotel 1998-2023 renoviert', 'DE'], ['Immobilien 2020-2024', 'DE'], ['Joseph 12.05.1980', 'DE'], ['Hotel 2025-2026', 'DK'], ['Tél 2024 - 2025', 'BE'], ['Telefax: 030 5550002', 'DE']]) assert.deepEqual(calls(text, country), [], text);
  assert.deepEqual(calls('Tel. 030 5550001 08:00 - 18:00', 'DE'), ['+49305550001']);
  assert.deepEqual(calls('Tel. 01 5550001 1010 Wien', 'AT'), ['+4315550001']);
  assert.deepEqual(calls('Firmentelefon: 030 5550001', 'DE'), ['+49305550001']);
});

test('preuves hors de France : ni confrère de la même ville, ni voisin, ni deux adresses mêlées', () => {
  const ok = (c, text, country, host, strict, phones = []) => proves({ phones: [], name: 'Zouplaga', ...c }, text, phones, country, host, strict);
  const school = { name: 'Fahrschule Mannheim', address: 'Planken 3', postcode: '68161', city: 'Mannheim', phones: ['+496215550001'] };
  assert.ok(!ok(school, 'Fahrschule Mannheim, Ringstraße 40, 68161 Mannheim, Tel. 0621 5550002', 'DE', 'fahrschule-mannheim.de', false, ['0621 5550002']));
  const key = { ...school, name: 'Schlüsseldienst Mannheim' };
  assert.ok(!ok(key, 'Schlüsseldienst Mannheim, Ringstraße 40, 68161 Mannheim, Tel. 0621 5550002', 'DE', 'schluesseldienst-mannheim.de', false, ['0621 5550002']), 'autre rue et autre téléphone');
  for (const [c, text, country] of [
    [{ address: 'Local 12, Avenida Sol 3', postcode: '30001', city: 'Murcia' }, 'Brindille, Calle Luna 40, Local 12, 30001 Murcia', 'ES'], [{ address: 'Suite 200, 100 King Street West', postcode: 'M5X 1C9', city: 'Toronto' }, '55 York Street, Suite 200, Toronto M5X 1C9', 'CA'],
    [{ address: 'Markt 7a', postcode: '2611GP', city: 'Delft' }, 'Markt 7b, 2611 GP Delft', 'NL'], [{ address: 'Hauptstraße 12', postcode: '68161', city: 'Mannheim' }, 'Hauptstraße 12, Ringstraße 40, 68161 Mannheim', 'DE'],
  ]) assert.ok(!ok(c, text, country, 'x.test', 'numéro'), text);
  for (const [address, text] of [['Markt 7a', 'Markt 7 a, 2611 GP Delft'], ['Markt 7', 'Markt 7a, 2611GP Delft'], ['Markt 7', 'Markt 7, Postbus, 2611 GP Delft']]) assert.ok(ok({ address, postcode: '2611 GP', city: 'Delft' }, text, 'NL', 'x.test', 'numéro'), text);
  assert.ok(ok({ address: '100 King Street West', postcode: 'M5X 1C9', city: 'Toronto' }, '100 King St West, Suite 200, Toronto M5X 1C9', 'CA', 'x.test', 'numéro'));
  assert.ok(ok({ address: '12 bd des Moulins', postcode: '98000', city: 'Monaco' }, '12 boulevard des Moulins, Monte-Carlo, 98000 Principauté de Monaco', 'MC', 'x.test', 'numéro'));
});

test('bases locales : un nom commun demande la même adresse ou le même téléphone', () => {
  const line = (name, address, phones = []) => ({ name, address, lat: 46.2003, lon: 6.1, phones, emails: ['x@y.test'], website: '' });
  const match = (c, l) => pairs([card({ city: 'Genève', ...c })], [l], true).length;
  assert.equal(match({ name: 'Pharmacie', address: '3 Rue du Port' }, line('Pharmacie', 'Rue du Lac 40')), 0);
  assert.equal(match({ name: 'Pharmacie', address: '3 Rue du Port' }, line('Pharmacie', 'Rue du Port 3')), 1);
  assert.equal(match({ name: 'Restaurant Zoupla', address: '3 Rue du Port' }, line('Restaurant', 'Rue du Lac 40')), 0);
  assert.equal(match({ name: 'Zouplaga' }, line('Zouplaga Genève', 'Rue du Lac 40')), 1);
});

test('chaînes : une boîte par magasin, et un numéro national ne prête aucune adresse', () => {
  const r = (address, mail) => ({ siret: '', postcode: '0150', person: '', address, chain: true, names: ['Zoupla Kaffe'], phones: [], email: mail, abroad: true, fit: () => true });
  const find = matcher([r('Torget 1', 'torget@zoupla.test'), r('Havnegata 8', 'havn@zoupla.test')]);
  const shop = (address) => find({ name: 'Zoupla Kaffe', postcode: '0150', city: 'Oslo', siret: '', phones: [], address });
  assert.deepEqual([shop('1 Torget'), shop('Storgata 9')], [['torget@zoupla.test'], []]);
  const lend = (p) => lenders([card({ name: 'A', phones: [p] }), card({ name: 'B', phones: [p], emails: ['b@b.test'] })]).length;
  assert.deepEqual(['+498005550001', '+41800555001', '+448005550001', '+18005550142', '+41225550001'].map(lend), [0, 0, 0, 0, 1]);
});

test('Norvège : siège hors zone, personne seule, chaîne, codes postaux les plus proches', async (t) => {
  const asked = [];
  const at = { postnummer: '0150', adresse: ['Torget 1'] };
  const place = (navn, parent, more) => ({ navn, overordnetEnhet: parent, beliggenhetsadresse: { postnummer: '0150', adresse: ['Gata 2'] }, ...more });
  const firms = { 1: { navn: 'KARI INVENTE', organisasjonsform: { kode: 'ENK' } }, 2: { navn: 'FAILLITE AS', organisasjonsform: { kode: 'AS' }, konkurs: true }, 3: { navn: 'CHAINE AS', organisasjonsform: { kode: 'AS' }, epostadresse: 'siege@chaine.test', forretningsadresse: { postnummer: '1400', adresse: ['Vei 1'] } }, 4: { navn: 'BRINDILLE AS', organisasjonsform: { kode: 'AS' } } };
  const base = await fake(t, (url) => {
    const q = Object.fromEntries(url.searchParams);
    asked.push(q);
    if (url.pathname.endsWith('underenheter')) return { _embedded: { underenheter: [place('FRISOR INVENTE', '1', { epostadresse: 'frisor-invente@gmail.com' }), place('FAILLITE', '2', { epostadresse: 'post@faillite.test' }), place('CHAINE AS', '3', { beliggenhetsadresse: at }), place('BRINDILLE OSLO', '4', { epostadresse: 'oslo@brindille.test' })] } };
    return { _embedded: { enheter: (q.organisasjonsnummer?.split(',') ?? []).map((n) => ({ organisasjonsnummer: n, ...firms[n] })) } };
  });
  const codes = Array.from({ length: 120 }, (_, i) => String(9000 - i));
  const rows = await new Norway({ base, agent: 'test', wait: 1, gap: 1 }).contacts({ postcodes: new Set(codes) });
  assert.deepEqual(rows.map((r) => [r.email, r.names]), [['oslo@brindille.test', ['BRINDILLE OSLO']]]);
  assert.ok(codes.slice(0, 10).every((x) => asked[0]['beliggenhetsadresse.postnummer'].includes(x)));
});

test('formes de société : des initiales restent dans le nom', () => {
  assert.deepEqual([words('KG Coiffure'), words('CIC'), words('Müller Bau KG'), words('Zoupla GmbH')], [['kg', 'coiffure'], ['cic'], ['muller', 'bau'], ['zoupla']]);
  const two = dedupe([card({ name: 'KG Coiffure', emails: ['kg@invente.test'] }), card({ name: 'NV Coiffure', key: 'nv' })]);
  assert.equal((two.list ?? two).length, 2);
  assert.ok(guesses({ name: 'KG Coiffure', city: '' }, 'FR').includes('kgcoiffure.fr'));
  assert.ok(guesses({ name: 'Payet & Fils', city: '' }, 'RE').some((h) => h.startsWith('payetetfils.')));
  for (const h of ['zedetfils.ch', 'zedundfils.ch']) assert.ok(guesses({ name: 'Zed & Fils', city: '' }, 'CH').includes(h), h);
});

test('formes de société écrites avec des points, et formes nordiques et baltes', () => {
  for (const [name, country, host] of [
    ['Zorvik Bygg AB', 'SE', 'zorvikbygg.se'], ['Zorvik Aktiebolag', 'SE', 'zorvik.se'], ['Rovalin OÜ', 'EE', 'rovalin.ee'], ['Zoupla SIA', 'LV', 'zoupla.lv'], ['Zorvik Eiendom AS', 'NO', 'zorvikeiendom.no'], ['Zorvik A/S', 'DK', 'zorvik.dk'],
    ['Rovalin Praha, s.r.o.', 'CZ', 'rovalinpraha.cz'], ['Zoupla Sp. z o.o.', 'PL', 'zoupla.pl'], ['Rovalin d.o.o.', 'HR', 'rovalin.hr'], ['Zoupla Norte, S.L.', 'ES', 'zouplanorte.es'], ['Rovalin S.r.l.', 'IT', 'rovalin.it'], ['Zoupla B.V.', 'NL', 'zoupla.nl'], ['S.A.R.L. Zoupla', 'FR', 'zoupla.fr'],
  ]) assert.ok(guesses({ name, city: '' }, country).includes(host), `${name} : ${guesses({ name, city: '' }, country)}`);
  // Des initiales en tête, un mot qui suit le point : rien n'est ôté.
  for (const [name, kept] of [['A.S. Zoupla', 'A.S. Zoupla'], ['Zoupla D.D.step', 'Zoupla D.D.step'], ['S.A.', 'S.A.'], ['Zoupla (A.S.P.2 E)', 'Zoupla (A.S.P.2 E)']]) assert.equal(undot(name), kept);
});

test('annuaire français : « SCM Cabinet infirmier » n’est pas tout « Cabinet infirmier »', () => {
  const find = matcher([{ siret: '', postcode: '35400', person: 'Anne Zinzolin', names: ['SCM CABINET INFIRMIER'], phones: ['+33299000001'], email: 'zinzolin-invente@orange.fr', fit: () => true }]);
  const ask = (name) => find({ name, postcode: '35400', city: 'Saint-Malo', siret: '', phones: ['+33299000009'] });
  assert.deepEqual([ask('Cabinet Infirmier'), ask('Anne Zinzolin')], [[], ['zinzolin-invente@orange.fr']]);
});

test('site piraté : il reste celui du commerce', async (t) => {
  const spam = '<div>slot gacor situs togel casino online</div>'.repeat(3);
  const r = await site(t, { '/': `<title>Garage Zoupla</title>${spam}<p>02 99 00 00 01 <a href="mailto:contact@zoupla.test">écrire</a></p>` }, 'FR');
  assert.ok(!r.dead);
  assert.deepEqual(r.emails, ['contact@zoupla.test']);
  assert.equal(r.phones.length, 1);
});

test('adresse collée au mot suivant', () => {
  assert.equal(email('contact@garage-invente.fr.plus'), 'contact@garage-invente.fr');
  for (const m of ['contact@x-invente.uk.com', 'a@x-invente.eu.org', 'info@be.brussels']) assert.equal(email(m), m);
});

test('mise à jour : un site trouvé par une ancienne version reste', async () => {
  for (const v of [5, 6, 7]) {
    const db = openDb(':memory:');
    const c = card({ name: 'Zinzolin', address: '3 rue du Puits', postcode: '35400', city: 'Saint-Malo', lat: 48.65, lon: -2.02 });
    const s = new Searches({ db, log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: [structuredClone(c)] }) }, web: { gone: async () => false, visit: async () => ({ emails: [], phones: [], urls: [], form: '', dead: false, deep: 99 }), discover: async () => null } });
    const run = async () => {
      const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 500, sections: [] });
      await until(() => s.idle);
      return s.companies(id)[0];
    };
    await run();
    const key = db.prepare("SELECT host FROM sites WHERE host LIKE '?%'").get().host;
    db.prepare('DELETE FROM sites').run();
    db.prepare('INSERT INTO sites VALUES(?,?,?)').run(key.replace(/^\?\d+/, `?${v}`), Date.now(), JSON.stringify({ site: 'https://zinzolin-invente.fr/', emails: ['contact@zinzolin-invente.fr'], phones: [], urls: [], form: '' }));
    assert.deepEqual((await run()).emails, ['contact@zinzolin-invente.fr'], `version ${v}`);
  }
});

test('base locale muette : la recherche continue, l’ancienne copie sert, un arrêt est immédiat', async (t) => {
  const cache = temp(t);
  let answer = async () => [{ name: 'Zoupla', address: '', lat: 46.2, lon: 6.1, tel: [], mail: 'zoupla-invente@bluewin.ch', website: '' }];
  const areas = [{ name: 'a', country: 'CH', box: [6, 46, 6.3, 46.4], load: () => answer() }];
  const make = (patience) => new Areas({ areas, cache, agent: 'test', wait: 1, log: quiet, patience });
  const at = { lat: 46.2, lon: 6.1, radius: 300, country: 'CH' };
  await make(5000).search(at);
  fs.utimesSync(path.join(cache, 'zone-2-a.gz'), 0, 0);
  answer = () => new Promise(() => {});
  assert.equal((await make(5000).search(at)).length, 1);
  fs.rmSync(path.join(cache, 'zone-2-a.gz'));
  assert.deepEqual(await make(30).search(at), []);
  await assert.rejects(make(5000).search({ ...at, signal: AbortSignal.timeout(20) }));
});

test('bases locales : réponse illisible refusée, réponses plafonnées lues en entier', async () => {
  const get = (name) => AREAS.find((a) => a.name === name);
  await assert.rejects(get('euskadi').load({ json: async (u) => (/restaurantes/.test(u) ? { error: 'maintenance' } : { features: [] }) }));
  await assert.rejects(get('suisse-orientale').load({ json: async () => ({ error: 'maintenance' }) }));
  for (const cap of [1000, 4000]) {
    const json = async (u) => {
      const from = Number(new URL(u).searchParams.get('resultOffset') ?? 0);
      const n = Math.min(cap, 7000 - from);
      return { features: Array.from({ length: n }, (_, i) => ({ attributes: { NOM: `N${from + i}`, Denominacao: `N${from + i}` }, geometry: { x: 6, y: 46 } })), exceededTransferLimit: from + n < 7000 };
    };
    assert.equal((await get('geneve').live({ lat: 46, lon: 6, reach: 10, json })).length, 7000);
    assert.equal((await get('portugal').live({ lat: 38, lon: -9, reach: 10, json })).length, 14_000);
  }
});

test('disque plein ou dossier interdit : l’annuaire manque, le serveur continue', async (t) => {
  const base = await fake(t, () => Buffer.from('cp;mail\n1010;zoupla-invente@gmx.at\n'));
  const cache = temp(t);
  fs.mkdirSync(path.join(cache, 'annuaire-1-x.gz.part')); // impossible d'y écrire un fichier
  const d = new Directories({ cache, agent: 'test', sources: [{ name: 'x', country: 'AT', url: base, separator: ';', encoding: 'utf-8', sections: 'G', fit: () => true, row: (r) => ({ siret: '', postcode: r.cp, person: '', names: ['Zoupla'], phones: [], email: r.mail }) }], wait: 1, log: quiet });
  assert.deepEqual((await d.contacts({ postcodes: new Set(['1010']), country: 'AT' })).rows, []);
});

test('corrections sans effet de bord : numéros, numéros d’appartement, villes proches, mots français', () => {
  for (const [text, country, good] of [
    ['Tél. 26.12.34.56', 'LU', '+35226123456'], ['Tlf. 33.12.45.67', 'DK', '+4533124567'], ['Tel. 02/12.34.567', 'BE', '+3221234567'], ['Tel: 022  345 67 89', 'CH', '+41223456789'], ['Tel +43 676 8123 4567 Öffnungszeiten', 'AT', '+4367681234567'],
  ]) assert.deepEqual(calls(text, country), [good], text);
  for (const [text, country] of [['Telefaks: 22 12 34 56', 'NO'], ['Téléfax 022 345 67 89', 'CH']]) assert.deepEqual(calls(text, country), [], text);
  for (const [address, postcode, city, text, country] of [
    ['Mariahilfer Straße 12', '1060', 'Wien', 'Mariahilfer Straße 12/3/4, 1060 Wien', 'AT'], ['Hauptstraße 12', '10115', 'Berlin', 'Hauptstr. 12-14, 10115 Berlin', 'DE'], ['Rue Haute 12', '1000', 'Bruxelles', 'Rue Haute 12/3, 1000 Bruxelles', 'BE'],
  ]) assert.ok(proves({ phones: [], name: 'Zouplaga', address, postcode, city }, text, [], country, 'x.test', 'numéro'), text);
  const kept = (city, mail) => own(card({ name: 'Enseigne', city, website: 'https://enseigne.test/' }), { emails: [mail] }, 'FR').emails.length;
  assert.deepEqual([kept('Strasbourg', 'agence.strasbourg@enseigne.fr'), kept('Chalon-sur-Saône', 'agence.chalons-en-champagne@enseigne.fr'), kept('Villeneuve-sur-Lot', 'agence.villeneuve-dascq@enseigne.fr')], [1, 0, 0]);
  assert.ok(guesses({ name: 'Banque CIC', city: 'Rennes' }, 'FR').every((h) => h.startsWith('banque') && h.includes('cic')));
  assert.ok(guesses({ name: 'Zoupler KG', city: '' }, 'DE').includes('zoupler.de'));
  assert.equal(pairs([card({ name: 'Banque CIC' })], [{ name: 'Banque Populaire', address: '', lat: 46.2, lon: 6.1, phones: [], emails: [], website: '' }]).length, 0);
});

test('nom de domaine repris : un mot qui est aussi une ville ne suffit pas', async (t) => {
  const s = http.createServer((req, res) => res.writeHead(req.url === '/' ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end('<p>Meilleurs sites de paris sportifs. Online casino, casino bonus, slot online</p><a href="mailto:promo@resto-invente.fr">x</a>'));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const r = await visit(`http://resto-invente.fr:${s.address().port}/`, { agent: 'test', any: true, gap: 1, country: 'FR', town: ['paris'], resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) });
  assert.deepEqual([r.lost, r.emails], [true, []]);
});

test('noms de domaine : un domaine mal réglé ne ralentit pas les autres, une panne et un arrêt sont rapides', async () => {
  const say = (code) => Promise.reject(Object.assign(new Error(code), { code }));
  const make = (resolve4) => lookups({ resolver: { resolve4 }, rate: 2000, rest: 50, down: 10 });
  let t = Date.now();
  const mixed = make((h) => (h === 'casse.test' ? say('ESERVFAIL') : say('ENOTFOUND')));
  const all = await Promise.all(['casse.test', ...Array.from({ length: 50 }, (_, i) => `n${i}.test`)].map((h) => mixed(h)));
  assert.ok(all[0] === undefined && all.slice(1).every((x) => x.length === 0));
  assert.ok(Date.now() - t < 1500);
  t = Date.now();
  const dead = make(() => say('ECONNREFUSED'));
  assert.ok((await Promise.all(Array.from({ length: 400 }, (_, i) => dead(`n${i}.test`)))).every((x) => x === undefined));
  assert.ok(Date.now() - t < 5000);
  const stop = new AbortController();
  const waiting = discover(card({ name: 'Zouplaga' }), { agent: 'test', country: 'FR', signal: stop.signal, known: () => new Promise(() => {}) });
  setTimeout(() => stop.abort(new Error('arrêt')), 20);
  await assert.rejects(waiting, /arrêt/);
});

test('Norvège : la demande des sièges échoue, le reste du registre sert quand même', async (t) => {
  const place = (navn, parent) => ({ navn, overordnetEnhet: parent, epostadresse: `${navn.toLowerCase()}@invente.no`, beliggenhetsadresse: { postnummer: '5003', adresse: ['Gata 2'] } });
  let calls = 0;
  const base = await fake(t, (url) => {
    calls++;
    if (url.pathname.endsWith('underenheter')) return { _embedded: { underenheter: [place('PROCHE', '1'), place('LOIN', '2')] } };
    return url.searchParams.has('organisasjonsnummer') ? { status: 400 } : { _embedded: { enheter: [{ organisasjonsnummer: '1', navn: 'PROCHE AS', organisasjonsform: { kode: 'AS' } }] } };
  });
  const n = new Norway({ base, agent: 'test', wait: 1, gap: 1 });
  assert.deepEqual((await n.contacts({ postcodes: new Set(['5003']) })).map((r) => r.email), ['proche@invente.no']);
  const before = calls;
  await n.contacts({ postcodes: new Set(['5003']) });
  assert.ok(calls > before, 'un résultat partiel n’est pas gardé');
});

test('créateur du site : son adresse n’est jamais celle du commerce', async (t) => {
  for (const [country, credit, phone] of [['FR', 'Site réalisé par', '02 99 00 00 01'], ['NL', 'Website door', '010 555 0001'], ['DE', 'Website erstellt von', '030 5550001'], ['PL', 'Projekt i wykonanie:', '12 555 00 01'], ['GB', 'Site designed by', '020 7946 0000'], ['PT', 'Desenvolvido por', '210 555 001']]) {
    const r = await site(t, { '/': `<a href="tel:${phone}">x</a><p>Zoupla</p><footer>${credit} <a href="mailto:hallo@studio-invente.eu">Studio</a></footer><a href="/contact">Contact</a>`, '/contact': '<a href="mailto:info@zoupla.test">mail</a>' }, country);
    assert.deepEqual(r.emails, ['info@zoupla.test'], country);
  }
  for (const text of ['Visit our website or email us', 'Dies ist die Website von Zoupla GmbH. E-Mail:', 'Écrivez-nous :']) assert.deepEqual(extract(`<p>${text} <a href="mailto:zz@autre-invente.eu">x</a></p>`, 'https://zoupla.test/', { country: 'DE' }).emails, ['zz@autre-invente.eu'], text);
});

test('courrier recommandé italien, organismes de litige et boîtes « données personnelles » : écartés', async (t) => {
  const r = await site(t, { '/': '<a href="tel:0422 555001">x</a><footer>PEC: zoupla@pec.it</footer><a href="/contatti">Contatti</a>', '/contatti': 'Scrivici: info@zoupla.test' }, 'IT');
  assert.deepEqual(r.emails, ['info@zoupla.test']);
  for (const m of ['zed@legalmail.it', 'adr@coi.cz', 'arn@arn.se', 'post@forbrukerradet.no', 'x@financial-ombudsman.org.uk', 'iod@zoupla.pl', 'datenschutz@zoupla.de']) assert.ok(ROLE.test(m), m);
  for (const m of ['info@speck.it', 'info@concert.it', 'info@desert.it', 'info@cert.fr', 'info@arbitrium.fr', 'rejestracja@zoupla.pl']) assert.ok(!ROLE.test(m), m);
});

test('France : comme avant pour les noms courts, « Limitée », les actualités et les lettres invisibles', async (t) => {
  assert.deepEqual(own(card({ name: 'Agence Roux', city: 'Annecy', website: 'https://agence-invente.fr/' }), { emails: ['agence-roux@orange.fr'] }, 'FR').emails, ['agence-roux@orange.fr']);
  assert.ok(guesses({ name: 'Édition Limitée', city: 'Rennes' }, 'FR').includes('editionlimitee.fr'));
  assert.deepEqual(words('Agence Rennes CIC'), ['agence', 'rennes', 'cic']);
  const news = Array.from({ length: 8 }, (_, i) => `<a href="/infos/${i}">Info ${i}</a>`).join('');
  const r = await site(t, { '/': `${news}<a href="/confidentialite">Confidentialité</a>`, '/confidentialite': '<a href="mailto:contact@zoupla.test">x</a>' }, 'FR');
  assert.deepEqual(r.emails, ['contact@zoupla.test']);
  assert.deepEqual(extract('<p>par mail&#8203;info@zoupla-invente.fr</p>', 'https://zoupla-invente.fr/', { country: 'FR' }).emails, ['info@zoupla-invente.fr']);
  const shop = await site(t, { '/': '<p>DVD porno, films XXX</p><a href="/contact">Contact</a>', '/contact': '02 99 00 00 01 contact@zoupla.test' }, 'FR');
  assert.deepEqual([shop.dead, shop.emails], [false, ['contact@zoupla.test']]);
});

test('actualiser pendant une panne garde l’adresse d’avant, sauf retirée, réservée ou d’un site qui n’est plus le sien', async () => {
  const c = card({ name: 'Zouplaga', key: 'z', address: 'Rue du Port 3', postcode: '1204', city: 'Genève' });
  const start = async (first) => {
    const now = { osm: structuredClone(c), page: null, area: [], found: null, down: false, ...first };
    const s = new Searches({
      db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: [structuredClone(now.osm)] }) },
      web: { gone: async () => false, visit: async () => now.page, discover: async () => now.found },
      areas: { search: async () => { await now.wait?.(); if (now.down) throw new Error('503'); return now.area; } },
    });
    const { id } = s.create({ label: 'x', lat: 46.2, lon: 6.1, country: 'CH', radius: 500, sections: [] });
    await until(() => s.idle);
    const again = async (next) => {
      Object.assign(now, next);
      s.again(id);
      await until(() => s.idle);
      return s.companies(id)[0].emails;
    };
    return { s, id, now, again, emails: () => s.companies(id)[0].emails };
  };
  const line = { name: 'Zouplaga', address: '', lat: 46.2, lon: 6.1, links: [], section: '', activity: '', phones: [], emails: ['zouplaga-invente@bluewin.ch'], website: '' };
  const a = await start({ area: [line] });
  assert.deepEqual(a.emails(), line.emails);
  assert.deepEqual(await a.again({ down: true }), line.emails);

  const page = (emails, more) => ({ emails, phones: [], urls: [], form: '', dead: false, deep: 99, ...more });
  const b = await start({ osm: { ...c, website: 'https://zouplaga-invente.ch/' }, page: page(['contact@zouplaga-invente.ch']) });
  assert.deepEqual(b.emails(), ['contact@zouplaga-invente.ch']);
  assert.deepEqual(await b.again({ down: true, osm: { ...c, website: 'https://nouveau-invente.ch/' }, page: page([]) }), [], 'il a changé de site');

  const d = await start({});
  d.s.complete(d.id, 'z', { emails: ['moi-invente@gmail.com'] });
  assert.deepEqual(d.emails(), ['moi-invente@gmail.com']);
  assert.deepEqual(await d.again({ down: true, wait: async () => { d.now.wait = null; d.s.withdraw(d.id, 'z', 'moi-invente@gmail.com'); } }), [], 'retirée pendant la lecture');
});

test('une adresse n’est jamais lue à partir du milieu d’un mot', () => {
  const read = (html) => extract(html, 'https://zoupla-invente.dk/', { country: 'DK', close: true }).emails;
  assert.deepEqual(read('<a href="mailto:gynækolog@zoupla-invente.dk">x</a><p>gynækolog@zoupla-invente.dk hôtel-bar@zoupla-invente.dk gynækolog (at) zoupla-invente.dk</p>'), []);
  assert.deepEqual(read('<p>« info@zoupla-invente.dk », à\u00a0zed@zoupla-invente.dk</p>').sort(), ['info@zoupla-invente.dk', 'zed@zoupla-invente.dk']);
  assert.deepEqual(own(card({ name: 'Enseigne', city: 'Odense C', website: 'https://enseigne.test/' }), { emails: ['kolding@enseigne.dk', 'odense@enseigne.dk'] }, 'DK').emails, ['odense@enseigne.dk']);
  for (const m of ['cocoa@messaggipec.it', 'support@miammiam.lu', 'notifications@zoupla.ca']) assert.ok(ROLE.test(m), m);
});

test('France : un métier de conception ou de création garde son adresse', () => {
  const read = (text) => extract(`<p>${text}<br><a href="mailto:contact@brindille.test">écrire</a></p>`, 'https://zoupla-invente.fr/', { country: 'FR' }).emails.length;
  for (const x of ['Conception - Fabrication - Pose de cuisines', 'Création - Entretien - Élagage', 'Création graphique - Impression', 'Réservation sur le site par mail']) assert.equal(read(x), 1, x);
  for (const x of ['Site réalisé par', 'Création du site :', 'Conception et réalisation : Studio']) assert.equal(read(x), 0, x);
  assert.ok(!ROLE.test('info@tischlerei-schlichting.de') && ROLE.test('mail@schlichtungsstelle-invente.de'));
});

/** Plusieurs sites sur le même serveur : « sites » dit ce que répond chacun. */
async function hosts(t, sites, start, options) {
  const s = http.createServer((req, res) => {
    const page = sites[req.headers.host.split(':')[0]]?.[req.url];
    if (page?.to) res.writeHead(302, { location: `http://${page.to}:${s.address().port}/` }).end();
    else res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(page);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  return visit(`http://${start}:${s.address().port}/`, { agent: 'test', any: true, gap: 1, resolve: (h, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)), ...options });
}

test('un site qui renvoie ailleurs : ni les adresses du portail, ni celles du vendeur de noms', async (t) => {
  const go = (page, to = 'portail.test') => hosts(t, { 'zouplaga.test': { '/': { to } }, [to]: { '/': page } }, 'zouplaga.test', { country: 'AT', names: ['Zouplaga Fest'], town: 'Graz' });
  const mails = (...l) => l.map((e) => `<a href="mailto:${e}">x</a>`).join('');
  assert.deepEqual((await go(`<p>Zouplaga Fest, 8010 Graz</p>${mails('info@apotheke-invente.at', 'info@tanzen-invente.at')}`)).emails, [], 'un portail cite d’autres maisons');
  const c = card({ name: 'Zouplaga Fest', city: 'Graz', website: 'http://zouplaga.test/', phones: ['+43316000001'] });
  assert.deepEqual(own(c, await go(mails('praxis@zouplaga.test', 'info@apotheke-invente.at')), 'AT').emails, ['praxis@zouplaga.test'], 'une adresse à l’ancien nom du site reste la sienne');
  const taken = await go(mails('info@portail.test'));
  assert.equal(taken.left, true);
  assert.deepEqual(own(c, taken, 'AT').emails, [], 'le repreneur');
  assert.deepEqual(own(c, { ...taken, phones: ['+43316000001'] }, 'AT').emails, ['info@portail.test'], 'même téléphone : la même maison');
  const sold = await go(mails('info@expireddomains.com'), 'expireddomains.com');
  assert.deepEqual([sold.dead, sold.lost, sold.emails], [true, true, []]);
});

test('une chaîne : la boîte du magasin d’ici, jamais celles des autres villes', () => {
  const list = ['aberdeen', 'basildon', 'bath', 'batley', 'bolton', 'leeds', 'york'];
  const page = (l, more = '') => l.map((x, i) => `<p>${x}, 1 High Street, AB${i + 1} 2CD <a href="mailto:${x}@zoupla-invente.co.uk">x</a></p>`).join('') + more;
  const read = (html, town) => extract(html, 'https://zoupla-invente.co.uk/', { country: 'GB', town, names: ['Zoupla Invente'] }).emails;
  assert.equal(read(page(list), ['york'])[0], 'york@zoupla-invente.co.uk');
  assert.deepEqual(read(page(list, '<a href="mailto:info@zoupla-invente.co.uk">x</a>'), ['hull']), ['info@zoupla-invente.co.uk']);
  const staff = ['anna', 'peter', 'maria', 'jonas', 'clara', 'simon'].map((x) => `<a href="mailto:${x}@zoupla-invente.co.uk">x</a>`).join('');
  assert.equal(read(`${staff}<p>1 High Street, YO1 2CD York</p>`, ['york']).length, 5, 'une équipe n’est pas une chaîne');
});

test('les pages utiles d’abord, les rayons ensuite ; et une enseigne garde ses boîtes', async (t) => {
  const teams = Array.from({ length: 9 }, (_, i) => `<a href="/baseball-team/${i}">Team ${i}</a>`).join('');
  const { pages } = extract(`${teams}<a href="/privacy">Privacy</a>`, 'https://zoupla-invente.be/', { country: 'BE' });
  assert.match(pages.more[0], /privacy/);
  const chain = (website, e) => own(card({ name: 'Boutique', city: 'Freiburg', website }), { emails: [e] }, 'DE').emails.length;
  assert.equal(chain('https://zoupla.com/shops/freiburg', 'freiburg1@zoupla-reisen.de'), 1);
  assert.equal(chain('https://zoupla.com/shops/freiburg', 'support@zoupla.co.uk'), 1);
  assert.equal(chain('https://zoupla.com/shops/freiburg', 'info@autre-invente.de'), 0);
  assert.ok(kin(['Dr. Büchinger'], 'praxis@buechinger-orl.ch', '', 'CH'));
  const group = await site(t, { '/': '<a href="/contact">Contact</a>', '/contact': ['contact', 'resa', 'groupes'].map((x) => `<p>${x}@groupe-invente.fr</p>`).join('') }, 'FR');
  assert.equal(group.emails.length, 3, 'trois boîtes de la même maison ne font pas un annuaire');
  for (const m of ['privacidad@zoupla.es', 'dsgvo-support@zoupla.at', 'namdpo@zoupla.no', 'personvernombud@zoupla.no', 'nettsvindel@zoupla.no', 'securite.produit@zoupla.fr', 'widerruf@zoupla.de', 'accessibility@zoupla.ca']) assert.ok(ROLE.test(m), m);
  assert.ok(!ROLE.test('info@podpora-invente.cz'));
});

test('archives : une adresse de site mal écrite n’arrête pas la lecture', async () => {
  const a = new Archive({ tables: {}, cache: os.tmpdir(), agent: 'test' });
  assert.deepEqual(await a.emails('https://zoupla.test/caf%E9-bar'), []);
});

test('chaîne ou équipe : les prénoms restent, chaque magasin a la sienne, même lu avec un autre', async (t) => {
  const read = (html, country, town) => extract(html, 'https://zoupla-invente.fr/', { country, town, names: ['Zoupla Invente'] }).emails.map((e) => e.split('@')[0]);
  const mail = (x) => `<p>${x} <a href="mailto:${x.toLowerCase().split(' ')[0]}@zoupla-invente.fr">x</a></p>`;
  assert.equal(read(`${['Marie', 'Julien', 'Sophie', 'Thomas', 'Claire'].map(mail).join('')}<p>Nous intervenons à 35000 Rennes, 35510 Cesson, 35135 Chantepie, 35136 Saint-Jacques, 35740 Pacé</p>`, 'FR', ['rennes']).length, 5);
  assert.equal(read(['Lars T: 5156 3244', 'Betina T: 5156 3245', 'Trine T: 5157 3246', 'Isabella T: 5158 3247', 'Karin T: 5159 3248'].map(mail).join(''), 'DK', ['odense']).length, 5, 'un téléphone n’est pas un code postal');
  assert.equal(read(['Anna +43 1 512 3401', 'Peter +43 1 512 3402', 'Maria +43 1 512 3403', 'Jonas +43 1 512 3404', 'Clara +43 1 512 3405'].map(mail).join(''), 'AT', ['wien']).length, 5);
  const shops = [['35000', 'Rennes'], ['44000', 'Nantes'], ['49000', 'Angers'], ['29000', 'Quimper'], ['56100', 'Lorient']].map(([p, v]) => `<p>${p} ${v} <a href="mailto:agence.${v.toLowerCase()}@zoupla.test">x</a></p>`).join('');
  assert.equal(extract(shops, 'https://zoupla.test/', { country: 'FR', town: ['rennes'] }).emails[0], 'agence.rennes@zoupla.test');
  assert.deepEqual(extract(shops, 'https://zoupla.test/', { country: 'FR', town: ['brest'] }).emails, []);
  assert.equal(extract(shops, 'https://zoupla.test/magasins/agence-angers', { country: 'FR' }).emails[0], 'agence.angers@zoupla.test', 'la page porte son nom');
  assert.equal(extract('<a href="mailto:rennes@tourisme-brindille.test">x</a><a href="mailto:contact@zoupla-invente.fr">x</a>', 'https://zoupla-invente.fr/', { country: 'FR', town: ['rennes'] }).emails[0], 'contact@zoupla-invente.fr');

  const both = await hosts(t, { 'zoupla.test': { '/': shops } }, 'zoupla.test', { country: 'FR', names: ['Zoupla'], town: ['cesson sevigne', 'rennes'] });
  const at = (city) => own(card({ name: 'Zoupla', city, website: 'http://zoupla.test/' }), both, 'FR').emails;
  assert.deepEqual([at('Rennes'), at('Cesson-Sévigné')], [['agence.rennes@zoupla.test'], []]);
});

test('une adresse de secours : jamais celle d’un tiers, et relue dès que le site va mieux', async (t) => {
  const down = { '/': '<a href="/contact">Contact</a><a href="/legal">Mentions légales</a>', '/contact': '<p>Notre fournisseur : pivoine@orfevre-invente.fr</p>' };
  const s = http.createServer((req, res) => {
    if (req.headers.host.startsWith('zouplaga')) return res.writeHead(302, { location: `http://portail.test:${s.address().port}/` }).end();
    res.writeHead(req.url === '/legal' ? 500 : down[req.url] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(down[req.url]);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => (s.closeAllConnections(), s.close()));
  const go = (h) => visit(`http://${h}:${s.address().port}/`, { agent: 'test', any: true, gap: 1, country: 'FR', names: ['Zouplaga'], town: ['rennes'], resolve: (x, o, cb) => (o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) });
  const direct = await go('portail.test');
  assert.deepEqual([direct.emails, direct.deep, direct.spare], [[], 0, ['pivoine@orfevre-invente.fr']]);
  const sent = await go('zouplaga.test');
  assert.deepEqual([sent.emails, sent.deep, sent.spare], [[], 0, undefined]);

  const page = (more) => ({ emails: [], phones: [], urls: [], form: '', dead: false, ...more });
  let now = page({ deep: 0, spare: ['pivoine@orfevre-invente.fr'] });
  const c = card({ name: 'Zouplaga', key: 'z', website: 'https://zouplaga-invente.fr/', city: 'Rennes' });
  const x = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: [structuredClone(c)] }) },
    web: { gone: async () => false, visit: async () => structuredClone(now), discover: async () => null },
  });
  const { id } = x.create({ label: 'x', lat: 46.2, lon: 6.1, country: 'FR', radius: 500, sections: [] });
  await until(() => x.idle);
  assert.deepEqual(x.companies(id)[0].emails, ['pivoine@orfevre-invente.fr']);
  now = page({ deep: 99, emails: ['contact@zouplaga-invente.fr'] });
  x.again(id);
  await until(() => x.idle);
  assert.deepEqual(x.companies(id)[0].emails.includes('contact@zouplaga-invente.fr'), true);
});

test('un nouveau nom de maison garde ses adresses ; un voisin, un homonyme ou un créateur de site n’entrent pas', async (t) => {
  const go = (to, page, name = 'Zouplaga') => hosts(t, { 'zouplaga.test': { '/': { to } }, [to]: { '/': page } }, 'zouplaga.test', { country: 'FR', names: [name], town: ['rennes'] });
  const mail = (e) => `<a href="mailto:${e}">x</a>`;
  const place = '<h1>Zouplaga</h1><p>3 rue du Puits 35000 Rennes</p>';
  assert.deepEqual((await go('fr.brindille-invente.test', place + mail('rennes.centre@brindille-invente.test'))).emails, ['rennes.centre@brindille-invente.test']);
  assert.deepEqual((await go('brindille-invente.test', place + mail('contact@brindille-invente.fr'))).emails, ['contact@brindille-invente.fr']);
  for (const [name, left] of [['SARL Zouplaga', undefined], ['Zouplaga Coiffure', undefined]]) assert.equal((await go('brindille-invente.test', '<h1>Zouplaga devient Brindille</h1>', name)).left, left, name);

  const portal = (website, e, city = 'Rennes') => own(card({ name: 'Zouplaga', city, website }), { emails: [e] }, 'FR').emails;
  for (const [w, e] of [['https://camping.test/fiche/zouplaga', 'info@camping-brindille.test'], ['https://hotel.test/rennes/zouplaga', 'info@hotel-rennes.test'], ['https://rennes.test/annuaire/zouplaga', 'contact@rennes-taxi.test']]) assert.deepEqual(portal(w, e), [], e);
  for (const [n, e, town] of [['Gaststätte Linde', 'gaststaette-krone@web.de', ''], ['Rechtsanwälte Müller', 'info@rechtsanwaelte-krone.de', ''], ['Café Køge', 'info@koege-krone.dk', 'koge']]) assert.ok(!kin([n], e, town, 'DE'), e);

  const credit = (x) => extract(`<p>${x}${mail('hello@studio-brindille.test')}</p>`, 'https://zoupla-invente.fr/', { country: 'FR' }).emails;
  for (const x of ['Conception et réalisation – ', 'Création graphique - ', 'Gestaltung & Umsetzung – ']) assert.deepEqual(credit(x), [], x);
  for (const m of ['garage.fraudeau@orange.fr', 'hotelopdenberg@gmail.com']) assert.ok(!ROLE.test(m), m);
  for (const m of ['antifraude@zoupla.nl', 'info.lopd@zoupla.es']) assert.ok(ROLE.test(m), m);
  assert.deepEqual(extract('<a href="mailto:%20karin@zoupla-invente.dk">x</a><p>mailto:%20karin@zoupla-invente.dk</p>', 'https://zoupla-invente.dk/', { country: 'DK' }).emails, ['karin@zoupla-invente.dk']);
  assert.equal(email('eksempel@zoupla.no'), '');
});

test('renvoyé vers son nouveau nom : la ville écrite à l’anglaise, l’ancien nom sur la page de contact, un nom très court', async (t) => {
  const mail = (e) => `<a href="mailto:${e}">x</a>`;
  const go = async (country, name, city, to, pages, from = 'vaskomir.test') => {
    const r = await hosts(t, { [from]: { '/': { to } }, [to]: pages }, from, { country, names: [name], town: towns({ city }) });
    return own(card({ name, city, website: `http://${from}/` }), r, country).emails;
  };
  for (const [country, city, line] of [['GB', 'Leeds', '12 Mill Street, Leeds LS1 4AB'], ['GB', 'Leeds', '12 Mill Street, Leeds, West Yorkshire LS1 4AB'], ['CA', 'Kingston', '12 Mill Street, Kingston, ON K7L 1A1']]) assert.deepEqual(await go(country, 'Harlow & Finch', city, 'brindille.test', { '/': `<p>${line}</p>${mail('hello@brindille.test')}` }), ['hello@brindille.test'], line);
  assert.deepEqual(await go('GB', 'Harlow & Finch', 'York', 'brindille.test', { '/': `<p>12 York Road, Leeds LS1 4AB</p>${mail('hello@brindille.test')}` }), []);
  assert.deepEqual(await go('FR', 'Atelier Vaskomir', 'Rennes', 'lumiverre.test', { '/': '<h1>Lumiverre</h1><a href="/contact">Contact</a>', '/contact': `<p>Lumiverre (Atelier Vaskomir)</p>${mail('contact@lumiverre.test')}` }), ['contact@lumiverre.test']);
  assert.deepEqual(await go('FR', 'Kaz', 'Rennes', 'restaurant-kaz.test', { '/': `<h1>Kaz, restaurant à Rennes</h1>${mail('contact@restaurant-kaz.test')}` }, 'kaz.test'), ['contact@restaurant-kaz.test']);
  assert.deepEqual(await go('FR', 'Loft', 'Rennes', 'brindille-immo.test', { '/': `<p>appartement, loft, maison</p>${mail('contact@brindille-immo.test')}` }, 'loft.test'), []);
});

test('chaîne : l’adresse générale pour qui n’a pas la sienne, le nom court d’une ville, le quartier', async (t) => {
  const line = (p, v, b) => `<p>1 rue du Puits ${p} ${v} <a href="mailto:${b}@zoupla.test">x</a></p>`;
  const all = [['35000', 'Rennes', 'rennes'], ['44000', 'Nantes', 'nantes'], ['49000', 'Angers', 'angers'], ['29000', 'Quimper', 'quimper'], ['56100', 'Lorient', 'lorient'], ['63000', 'Clermont-Ferrand', 'clermont']].map((x) => line(...x)).join('');
  const cities = ['Vannes', 'Rennes', 'Nantes', 'Angers', 'Quimper', 'Lorient'];
  const r = await hosts(t, { 'zoupla.test': { '/': `${all}<footer><a href="mailto:contact@zoupla.test">x</a></footer>` } }, 'zoupla.test', { country: 'FR', names: ['Zoupla'], town: cities.flatMap((city) => towns({ city })) });
  const at = (city, found = r, name = 'Zoupla') => own(card({ name, city, website: 'http://zoupla.test/' }), found, 'FR').emails;
  assert.deepEqual(at('Vannes'), ['contact@zoupla.test']);
  assert.deepEqual(at('Rennes').sort(), ['contact@zoupla.test', 'rennes@zoupla.test']);
  const one = card({ name: 'Zoupla', city: 'Clermont-Ferrand', website: 'http://zoupla.test/' });
  const c = await hosts(t, { 'zoupla.test': { '/': all } }, 'zoupla.test', { country: 'FR', names: ['Zoupla'], town: towns(one), boxes: nick(one) });
  assert.deepEqual(own(one, c, 'FR').emails, ['clermont@zoupla.test']);
  assert.deepEqual(nick({ name: 'Zoupla Bastille', city: 'Paris', website: 'http://zoupla.test/' }), ['bastille']);
  assert.deepEqual(nick({ name: 'Zoupla Paris', city: 'Vannes', website: 'http://zouplaparis.test/' }), []);
});

test('métiers à tréma, agences au nom trompeur, espaces codés et page des horaires', async (t) => {
  for (const [n, e] of [['Küchen Zoupla', 'info@kuechen-anders.de'], ['Möbel Zoupla', 'info@moebel-anders.de'], ['Bäder Zoupla', 'info@baeder-anders.de']]) assert.ok(!kin([n], e, '', 'DE'), e);
  for (const [n, e] of [['Büchi AG', 'info@buechi.ch'], ['Bucher AG', 'info@bucher.ch'], ['Bader AG', 'info@bader.ch']]) assert.ok(kin([n], e, '', 'CH'), e);
  const credit = (x) => extract(`<p>${x} <a href="mailto:hello@brindille.test">x</a></p>`, 'https://zoupla-invente.fr/', { country: 'FR' }).emails.length;
  for (const x of ['Site réalisé par Télémaque', 'Website by Telford Digital', '© Zoupla - Réalisation - Brindille']) assert.equal(credit(x), 0, x);
  for (const x of ['Réserver sur le site par téléphone', 'Réserver sur le site par e-mails', 'Création - Entretien - Élagage']) assert.equal(credit(x), 1, x);
  assert.deepEqual(shown('<a href="mailto:%20contact@zoupla.fr">Nous écrire</a>').emails, ['contact@zoupla.fr']);
  const menu = ['about', 'privacy-policy', 'conditions', 'reservations'].map((x) => `<a href="/${x}">${x}</a>`).join('');
  const r = await site(t, { '/': `${menu}<a href="/opening-times">Opening times</a>`, '/opening-times': '<a href="mailto:bookings@zoupla.test">x</a>' }, 'GB');
  assert.deepEqual(r.emails, ['bookings@zoupla.test']);
});
