// Hors de France : téléphones, codes postaux, rues, mots des pages, noms de site. Toutes les coordonnées sont inventées.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { phone } from '../src/contact.mjs';
import { FREE, called, calls } from '../src/lands.mjs';
import { flat, kin } from '../src/names.mjs';
import { sameName, words } from '../src/merge.mjs';
import { Directories, SOURCES, matcher } from '../src/sources/directories.mjs';
import { Areas } from '../src/sources/areas.mjs';
import { Norway } from '../src/sources/registers.mjs';
import { extract, guesses, label, proves } from '../src/web.mjs';
import { fake, quiet } from './help.mjs';

test('téléphones : écriture de chaque pays, avec ou sans indicatif', () => {
  for (const [raw, country, good] of [
    ['044 555 00 01', 'CH', '+41445550001'], ['+41 (0)44 555 00 01', '', '+41445550001'], ['081 55 00 01', 'BE', '+3281550001'], ['26 55 00 01', 'LU', '+35226550001'], ['030/5550001', 'DE', '+49305550001'],
    ['06 5550001', 'IT', '+39065550001'], ['020 7946 0000', 'GB', '+442079460000'], ['(514) 555-0142', 'CA', '+15145550142'], ['1-514-555-0142', 'CA', '+15145550142'], ['06 1 555 0001', 'HU', '+3615550001'],
    ['912 555 001', 'ES', '+34912555001'], ['210 555 0001', 'GR', '+302105550001'], ['602 555 001', 'CZ', '+420602555001'], ['+44 (0) 20 7946 0000', '', '+442079460000'],
  ]) assert.equal(phone(raw, country), good, `${raw} ${country}`);
  for (const [raw, country] of [['12345', 'CH'], ['299000001', 'FR'], ['044 555 00 01', ''], ['+41 12', '']]) assert.equal(phone(raw, country), '', `${raw} ${country}`);
});

test('téléphones dans un texte : annoncés ou avec leur indicatif, jamais un compte bancaire, une date ou un prix', () => {
  assert.deepEqual(calls('Tel. 044 555 00 01, IBAN CH93 0076 2011 6238 5295 7, depuis 01.01.2020, Telefon: 044/555 00 02, +41 79 555 00 03, +49 30 5550001', 'CH'), ['+41445550001', '+41445550002', '+41795550003']);
  assert.deepEqual(calls('Company number 01234567, VAT 123 4567 89', 'GB'), []);
  for (const s of ['044 / 555.00.01', '+41 (0)44 555 00 01', '0041 44 555 00 01']) assert.ok(called(`x ${s} y`, '+41445550001'), s);
  for (const s of ['1044 555 00 01', '044 555 00 012', '445550001']) assert.ok(!called(`x ${s} y`, '+41445550001'), s);
  assert.ok(called('(514) 555-0142', '+15145550142'));
});

test('preuve hors de France : téléphone, adresse complète, ou nom et ville', () => {
  const ok = (c, text, country, host = '', strict = false) => proves({ phones: [], name: 'Zouplaga', city: '', ...c }, text, [], country, host, strict);
  const ch = { address: 'Hauptstrasse 12', postcode: '8400', city: 'Winterthur' };
  assert.ok(ok(ch, 'Hauptstr. 12, CH-8400 Winterthur'.replace('CH-', ''), 'CH'));
  assert.ok(ok(ch, 'Hauptstraße 12 · 8400 Winterthur', 'CH', 'x.ch', 'numéro'));
  for (const no of ['Hauptstrasse 14, 8400 Winterthur', 'Bahnhofstrasse 12, 8400 Winterthur', 'Hauptstrasse 12, 8000 Zürich', '8400 Winterthur']) assert.ok(!ok(ch, no, 'CH', 'x.ch', 'numéro'), no);
  assert.ok(ok(ch, 'Zouplaga, 8400 Winterthur', 'CH', 'zouplaga.ch'));
  assert.ok(!ok({ ...ch, name: 'Apotheke am Markt' }, 'Apotheke am Markt, 8400 Winterthur', 'CH', 'apotheke-markt.ch'), 'un nom que tous peuvent porter');
  assert.ok(ok({ address: '12 High Street', postcode: 'YO1 7HH', city: 'York' }, '12 High St, York YO1 7HH', 'GB'));
  assert.ok(ok({ address: '12 High Street', postcode: 'YO17HH', city: 'York' }, '12, High Street, York, North Yorkshire, YO1 7HH', 'GB'));
  assert.ok(ok({ address: '120 rue King O', postcode: 'J1H 1P8', city: 'Sherbrooke' }, '120, rue King O, Sherbrooke (Québec) J1H 1P8', 'CA'));
  assert.ok(ok({ address: 'Markt 7', postcode: '2611 GP', city: 'Delft' }, 'Zouplaga, 2611GP Delft', 'NL', 'zouplaga.nl'));
  assert.ok(ok({ address: 'Via Roma, 5', postcode: '31100', city: 'Treviso', phones: ['+390422555001'] }, 'Tel 0422 555001', 'IT'));
  assert.ok(!ok({ address: 'Rynek 3', postcode: 'illisible', city: 'X' }, 'Rynek 3 00-001', 'PL', 'zouplaga.pl'));
});

test('noms de site : esperluette, tréma, alphabets grec et cyrillique, formes de société', () => {
  const l = (name, country) => guesses({ name, city: '' }, country);
  assert.ok(l('Zed & Sons Ltd', 'GB').includes('zedandsons.co.uk'));
  assert.ok(l("Zoupla's Kitchen", 'IE').includes('zouplas-kitchen.ie'));
  assert.ok(['zoupler-mueller.de', 'zoupler-muller.de'].every((h) => l('Zoupler Müller GmbH', 'DE').includes(h)));
  assert.equal(flat('Καφέ Αθήνα'), 'kafe athina');
  assert.equal(flat('Łódź Größe Søn'), 'lodz grosse son');
  assert.ok(sameName(words('Bäckerei Zed GmbH'), words('Backerei Zed')));
  assert.deepEqual([label('zed.co.uk'), label('www.zed-et-co.com'), label('zed.fr')], ['zed', 'zedetco', 'zed']);
  assert.ok(!kin(['Apotheke Zed'], 'info@apotheke-autre.de', '', 'DE'), 'deux pharmacies ne sont pas parentes');
});

test('pages : contact et mentions légales dans plusieurs langues, messageries locales', () => {
  const read = (html, country) => extract(html, 'https://zouplaga.test/', { country });
  for (const [a, b, country] of [['Kontakt', 'Impressum', 'DE'], ['Contatti', 'Note legali', 'IT'], ['Contacto', 'Aviso legal', 'ES'], ['Yhteystiedot', 'Legal', 'FI'], ['Kapcsolat', 'Impresszum', 'HU'], ['Επικοινωνία', 'Legal', 'GR']]) {
    const { pages } = read(`<a href="/a">${a}</a><a href="/b">${b}</a>`, country);
    assert.deepEqual([pages.contact, pages.legal], ['https://zouplaga.test/a', 'https://zouplaga.test/b'], a);
  }
  assert.deepEqual(read('<a href="/x">Über uns</a>', 'DE').pages.more, ['https://zouplaga.test/x']);
  assert.deepEqual(read('<p>zoupla-invente@bluewin.ch agence@studio-invente.ch</p>', 'CH').emails, ['zoupla-invente@bluewin.ch']);
  assert.deepEqual(read('<p>Telefon 044 555 00 01, Bestellung 1234567890</p>', 'CH').phones, ['+41445550001']);
  for (const m of ['a@web.de', 'a@btinternet.com', 'a@skynet.be', 'a@seznam.cz', 'a@libero.it', 'a@videotron.ca', 'a@hotmail.co.uk']) assert.ok(FREE.test(m), m);
  for (const m of ['a@web.fr', 'a@online.fr', 'a@post.ch', 'a@mac.fr', 'a@net.fr']) assert.ok(!FREE.test(m), m);
});

test('registre norvégien : établissements, siège d’un établissement unique, jamais une personne', async (t) => {
  const asked = [];
  const base = await fake(t, (u) => {
    asked.push(u);
    const place = (navn, overordnetEnhet, more = {}) => ({ navn, overordnetEnhet, beliggenhetsadresse: { postnummer: '5003' }, ...more });
    return u.pathname.endsWith('underenheter')
      ? { _embedded: { underenheter: [place('ZOUPLA AS AVD BERGEN', '1', { epostadresse: 'bergen@zoupla.test', telefon: '55 00 00 01' }), place('BRINDILLE AS', '2', { beliggenhetsadresse: { postnummer: '5003', adresse: ['Torget 1'] } }), place('KARI NORDMANN', '3', { epostadresse: 'kari-invente@online.no' }), place('CHAINE A', '4'), place('CHAINE B', '4')] } }
      : { _embedded: { enheter: [{ organisasjonsnummer: '1', navn: 'ZOUPLA AS', organisasjonsform: { kode: 'AS' } }, { organisasjonsnummer: '2', forretningsadresse: { postnummer: '5003', adresse: ['Torget 1'] }, navn: 'BRINDILLE AS', organisasjonsform: { kode: 'AS' }, epostadresse: 'post@brindille.test' }, { organisasjonsnummer: '3', navn: 'KARI NORDMANN', organisasjonsform: { kode: 'ENK' }, epostadresse: 'kari-invente@online.no' }, { organisasjonsnummer: '4', navn: 'CHAINE', organisasjonsform: { kode: 'AS' }, epostadresse: 'post@chaine.test' }] } };
  });
  const no = new Norway({ base, agent: 'test', wait: 1, gap: 0 });
  const rows = await no.contacts({ postcodes: new Set(['5003', '']) });
  assert.deepEqual(rows.map((r) => [r.names, r.email]), [[['ZOUPLA AVD BERGEN'], 'bergen@zoupla.test'], [['BRINDILLE'], 'post@brindille.test']]);
  await no.contacts({ postcodes: new Set(['5003']) });
  assert.equal(asked.length, 2, 'gardé un jour');
  const match = matcher(rows);
  assert.deepEqual(match({ name: 'Brindille', postcode: '5003', siret: '', phones: [] }), ['post@brindille.test']);
  assert.deepEqual(match({ name: 'Zoupla', postcode: '5003', siret: '', phones: ['+4755000001'] }), ['bergen@zoupla.test']);
});

test('annuaires étrangers : lus seulement dans leur pays, codes postaux écrits autrement', async (t) => {
  const base = await fake(t, () => Buffer.from('nazwa_apteki|stan_apteki|kod_pocztowy|telefon|email\nApteka Zoupla|aktywna|31-001|12 555 00 01|zoupla-invente@wp.pl\nApteka Fermée|zamknięta|31-001|12 555 00 02|fermee-invente@wp.pl\n'));
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const pl = { ...SOURCES.find((s) => s.name === 'pl-pharmacies'), url: base, find: undefined };
  const d = new Directories({ cache, agent: 'test', sources: [pl], wait: 1, log: quiet });
  assert.deepEqual((await d.contacts({ postcodes: new Set(['31001']), country: 'FR' })).rows, []);
  const { rows } = await d.contacts({ postcodes: new Set(['31-001']), country: 'PL' });
  assert.deepEqual(rows.map((r) => [r.email, r.phones]), [['zoupla-invente@wp.pl', ['+48125550001']]]);
  assert.deepEqual(matcher(rows)({ name: 'Apteka Zoupla', postcode: '31 001', siret: '', phones: [], section: 'Q' }), ['zoupla-invente@wp.pl']);
  const vague = matcher([{ ...rows[0], names: ['Apteka'], phones: ['+48125550009'] }]);
  assert.deepEqual(vague({ name: 'Apteka', postcode: '31-001', siret: '', phones: [], section: 'Q' }), [], 'un nom que toutes portent');
  assert.deepEqual(vague({ name: 'Apteka', postcode: '31-001', siret: '', phones: ['+48125550009'], section: 'Q' }), ['zoupla-invente@wp.pl']);
});

test('annuaire dans une archive zip : lu au fil de l’eau, lignes d’un particulier écartées', async (t) => {
  const text = `Adresse,Nom de l'intervenant,Autre nom,Numéro de téléphone,Courriel,Statut juridique\n"1 RUE X, SHERBROOKE (QUÉBEC) J1H 1P8","Toitures Zoupla, inc.",,8195550142,toits@zoupla.test,Personne morale\n"2 RUE X J1H 1P8",Jean Invente,,8195550143,jean-invente@gmail.com,Personne physique\n`;
  const data = deflateRawSync(text);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(8, 8);
  const base = await fake(t, () => Buffer.concat([head, data]));
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const d = new Directories({ cache, agent: 'test', sources: [{ ...SOURCES.find((s) => s.name === 'qc-batiment'), url: base }], wait: 1, log: quiet });
  assert.deepEqual((await d.contacts({ postcodes: new Set(['K7L 1A1']), country: 'CA' })).rows, [], 'hors du Québec, rien n’est téléchargé');
  assert.deepEqual(fs.readdirSync(cache), []);
  assert.deepEqual((await d.contacts({ postcodes: new Set(['J1H 1P8']), country: 'CA' })).rows.map((r) => [r.names, r.email, r.phones]), [[['Toitures Zoupla, inc.'], 'toits@zoupla.test', ['+18195550142']]]);
});

test('bases locales : zone et pays, adresses d’un office écartées, panne sans effet, copie gardée', async (t) => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  let loads = 0;
  const line = (name, mail, lat = 46.2) => ({ name, address: 'Rue X 1', lat, lon: 6.1, tel: ['022 555 00 01'], mail, website: null });
  const areas = [
    { name: 'a', country: 'CH', box: [6, 46, 6.3, 46.4], load: async () => (loads++, [line('Zoupla', 'zoupla-invente@bluewin.ch'), line('Loin', 'loin-invente@bluewin.ch', 46.3), ...['A', 'B', 'C', 'D'].map((n) => line(n, 'office@ville.test'))]) },
    { name: 'panne', country: 'CH', box: [6, 46, 6.3, 46.4], live: async () => { throw new Error('en panne'); } },
    { name: 'ailleurs', country: 'BE', box: [2, 50, 6, 52], load: async () => { throw new Error('jamais'); } },
  ];
  const s = new Areas({ areas, cache, agent: 'test', wait: 1, log: quiet });
  const at = { lat: 46.2, lon: 6.1, radius: 300, country: 'CH' };
  const rows = await s.search(at);
  assert.deepEqual(rows.map((r) => [r.name, r.emails, r.phones, r.links]), [['Zoupla', ['zoupla-invente@bluewin.ch'], ['+41225550001'], []]]);
  await s.search(at);
  assert.equal(loads, 1);
  assert.deepEqual(await s.search({ ...at, country: 'FR' }), []);
});
