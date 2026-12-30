// Listes officielles avec le lieu : ce qu'elles complètent, ce qu'elles ajoutent, ce qu'elles n'ont pas le droit d'apporter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { activityIn } from '../src/activity.mjs';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { Searches } from '../src/search.mjs';
import { Areas, AREAS } from '../src/sources/areas.mjs';
import { Directories } from '../src/sources/directories.mjs';
import { LISTS, OFFICIAL, noga } from '../src/sources/official.mjs';

const quiet = { error() {} };
const until = async (ok) => {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok());
};
const get = (name) => OFFICIAL.find((a) => a.name === name);
const card = (more) => ({ key: more.name, sources: ['osm'], siret: '', siren: '', name: 'X', legal: '', names: [more.name], naf: '', section: 'G', activity: 'Commerce', address: '', postcode: '', city: '', lat: 46.2, lon: 6.1, distance: 0, headcount: '', created: '', ...NONE, ...more });
const row = (more) => ({ name: 'X', address: '', postcode: '1204', city: 'Genève', lat: 46.2, lon: 6.1, tel: [], mail: '', website: '', ...more });
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kn-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const start = (areas, companies, country = 'CH') => {
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: country === 'FR' ? structuredClone(companies) : [] }) }, overture: { search: async () => ({ companies: [] }) }, osm: { search: async () => ({ companies: country === 'FR' ? [] : structuredClone(companies) }) },
    web: { gone: async () => false, visit: async () => null, discover: async () => null }, areas,
  });
  const { id } = s.create({ label: 'x', lat: 46.2, lon: 6.1, country, radius: 500, sections: [] });
  return { s, id, done: () => until(() => s.idle).then(() => s.companies(id)) };
};

test('liste officielle : complète la fiche connue, ajoute l’établissement absent des cartes', async (t) => {
  const lines = [
    row({ name: 'Zouplaga', mail: 'zouplaga-invente@bluewin.ch', kind: ['G', 'Commerce'] }),
    row({ name: 'Fiduciaire Brimbelle', address: 'Rue du Lac 4', lat: 46.2004, mail: 'info@brimbelle-invente.ch', ...noga('692000', 'Activités comptables') }),
    row({ name: 'Cercle Tournevire', lat: 46.2006, mail: 'info@tournevire-invente.ch' }),
    row({ name: 'Hors Zone Pistache', lat: 46.2055, mail: 'info@pistache-invente.ch', kind: ['G', 'Commerce'] }),
  ];
  const areas = new Areas({ areas: [{ name: 'a', country: 'CH', box: [6, 46, 6.3, 46.4], live: async () => lines }], cache: temp(t), agent: 'test', log: quiet });
  const list = await start(areas, [card({ name: 'Zouplaga' })]).done();
  assert.deepEqual(list.map((c) => [c.name, c.emails[0]]), [['Zouplaga', 'zouplaga-invente@bluewin.ch'], ['Fiduciaire Brimbelle', 'info@brimbelle-invente.ch']], 'sans activité connue, la ligne n’ajoute rien ; hors du rayon non plus');
  const c = list[1];
  assert.deepEqual([c.section, c.activity, c.naf, c.postcode, c.city, c.sources], ['M', 'Activités comptables', '69.20', '1204', 'Genève', ['region']]);
  assert.notEqual(activityIn('en', c), c.activity);
});

test('liste officielle : une entreprise qui refuse la prospection n’est ni complétée ni ajoutée une seconde fois', async (t) => {
  const areas = new Areas({ areas: [{ name: 'a', country: 'FR', box: [6, 46, 6.3, 46.4], live: async () => [row({ name: 'Camping Zouplaga', mail: 'info@zouplaga-invente.fr', kind: ['I', 'Camping'] })] }], cache: temp(t), agent: 'test', log: quiet });
  const list = await start(areas, [card({ name: 'Camping Zouplaga', sources: ['registre'], siret: '12345678900012', optout: true })], 'FR').done();
  assert.deepEqual(list.map((c) => [c.name, c.emails, c.optout]), [['Camping Zouplaga', [], true]]);
});

test('liste officielle trop longue à arriver : elle sert dès qu’elle est là, et la recherche le dit', async (t) => {
  let give;
  const load = () => new Promise((ok) => (give = () => ok([row({ name: 'Zouplaga', mail: 'zouplaga-invente@bluewin.ch' })])));
  const areas = new Areas({ areas: [{ name: 'a', country: 'CH', box: [6, 46, 6.3, 46.4], load }], cache: temp(t), agent: 'test', log: quiet, patience: 40 });
  assert.equal((await areas.search({ lat: 46.2, lon: 6.1, radius: 100, country: 'CH' })).late, true);
  const search = areas.search.bind(areas);
  let n = 0;
  areas.search = async (at) => {
    if (++n === 3) {
      give();
      await new Promise((r) => setTimeout(r, 30));
    }
    return search(at);
  };
  const { s, id, done } = start(areas, [card({ name: 'Zouplaga' })]);
  assert.deepEqual((await done())[0].emails, ['zouplaga-invente@bluewin.ch']);
  assert.match(JSON.stringify(s.get(id).message), /se téléchargent encore.*Nouvel essai automatique/);
});

test('listes officielles : ni particuliers, ni licence fermée, ni adresse qui n’est pas celle du lieu', async () => {
  const swiss = (License, more) => ({ AccoTypeId: 'HotelPension', 'LicenseInfo.License': License, 'AccoDetail.fr': { Name: `Hôtel ${License}`, Email: 'x@y.test' }, GpsInfo: [{ Latitude: 46, Longitude: 7 }], ...more });
  const beds = await get('suisse-hebergements').live({ lat: 46, lon: 7, reach: 100, json: async () => ({ TotalPages: 1, Items: [swiss('CC BY'), swiss('CC BY-ND'), swiss('CC0', { AccoTypeId: 'Apartment' })] }) });
  assert.deepEqual(beds.map((b) => b.name), ['Hôtel CC BY']);
  await assert.rejects(get('suisse-hebergements').live({ lat: 46, lon: 7, reach: 100, json: async () => ({ error: 'x' }) }));

  const it = await get('pouilles').load({ text: async (u) => (/ricettive/.test(u) ? 'denominazione,tipologia\nCasa Zoupla,CAV non imprenditoriale\nZimmer Zoupla,Affittacamere\nAlbergo Zoupla,Alberghi\n' : 'denominazione,tipologia\n') });
  assert.deepEqual(it.map((r) => [r.name, r.kind[1]]), [['Albergo Zoupla', 'Hôtel']]);

  const doctors = await get('irlande-medecins').load({ text: async () => 'Name,Email\nA,zoupla@healthmail.ie\nB,zoupla@surgery.test\n' });
  assert.deepEqual(doctors.map((r) => r.mail), ['', 'zoupla@surgery.test']);
});

test('annuaires officiels : adresse de bénévole, de groupe ou juridique écartée', async (t) => {
  const line = (n, name, mail, date = '2025-01-01') => `${n},${name},44000,${mail},${date}`;
  const body = ["SIRET,Nom de l'association,Adresse du siège social : Code CEDEX,Email de l'association,Date de la dernière mise à jour",
    line('', 'Les Amis de Zouplaga', 'zouplaga@gmail.com'), line('', 'Chorale Tournevire', 'jeanne.invente@gmail.com'), line('', 'Club Brimbelle', 'brimbelle@gmail.com', '2014-01-01'), line('', 'Sans rien', '')].join('\n');
  const http1 = http.createServer((q, r) => r.end(q.url === '/a' ? body : `nom,cp,mail\n${['Alpha', 'Bravo', 'Charlie', 'Delta'].map((x) => `${x},44000,groupe@holding.test`).join('\n')}\nEcho,44000,echo@echo.test\nFoxtrot,44000,rodo@foxtrot.test\n`)).listen(0);
  t.after(() => http1.close());
  await new Promise((r) => http1.once('listening', r));
  const base = `http://127.0.0.1:${http1.address().port}`;
  const nantes = { ...LISTS.find((l) => l.name === 'associations-nantes'), url: `${base}/a`, turn: null };
  const group = { name: 'g', url: `${base}/b`, separator: ',', encoding: 'utf-8', quoted: true, sections: 'S', fit: () => true, row: (r) => ({ siret: '', postcode: r.cp, person: '', names: [r.nom], phones: [], email: r.mail }) };
  const d = new Directories({ cache: temp(t), agent: 'test', wait: 1, log: quiet, sources: [nantes, group] });
  const { rows } = await d.contacts({ postcodes: new Set(['44000']) });
  assert.deepEqual(rows.map((r) => r.email).sort(), ['echo@echo.test', 'zouplaga@gmail.com']);
});

test('listes officielles : noms uniques, activités traduites', () => {
  for (const all of [AREAS, LISTS]) assert.equal(new Set(all.map((a) => a.name)).size, all.length);
  const source = fs.readFileSync(new URL('../src/sources/official.mjs', import.meta.url), 'utf8');
  const same = new Set(['Restaurant', 'Construction', 'Transport', 'Services', 'Café']);
  for (const [, , label] of source.matchAll(/\['([A-S])', '([^']+)'\]/g)) assert.ok(same.has(label) || activityIn('en', { activity: label }) !== label, label);
});
