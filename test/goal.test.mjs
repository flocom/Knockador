// Objectif d'e-mails : le rayon s'élargit seul. Domaines qui ne reçoivent plus de courrier.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Auth } from '../src/auth.mjs';
import { NONE } from '../src/contact.mjs';
import { openDb } from '../src/db.mjs';
import { undeliverable } from '../src/mail.mjs';
import { Searches, wider } from '../src/search.mjs';
import { createServer } from '../src/server.mjs';
import { quiet, until } from './help.mjs';

const row = (i, more = {}) => ({ key: `k${i}`, siret: '', siren: '', name: `Zinzolin${i}`, names: [`Zinzolin${i}`], legal: '', naf: '', section: 'I', activity: 'Café', address: `${i} rue du Puits`, postcode: '35400', city: 'Saint-Malo', lat: 48.65 + i / 1000, lon: -2.02, distance: i * 100, headcount: '', created: '', sources: ['osm'], ...NONE, emails: [`z${i}@k${i}.test`], ...more });
const page = (more) => ({ emails: [], phones: [], urls: [], form: '', dead: false, deep: 9, ...more });
/** Une entreprise tous les 100 m : le rayon demandé dit combien il y en a. */
const make = (more = {}, rows = Array.from({ length: 300 }, (_, i) => row(i + 1))) => {
  const asked = [];
  const s = new Searches({
    db: openDb(':memory:'), log: quiet, registry: { search: async () => ({ companies: [] }) }, overture: { search: async () => ({ companies: [] }) },
    osm: { search: async ({ radius }) => (asked.push(radius), { companies: rows.filter((r) => r.distance <= radius).map((r) => structuredClone(r)), partial: radius >= (more.dense ?? Infinity) }) },
    web: { visit: async () => page(), gone: async () => false, discover: async () => null }, ...more,
  });
  const go = async (radius, goal) => {
    const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius, sections: [], goal });
    await until(() => s.idle);
    return { id, ...s.get(id) };
  };
  return { s, asked, go };
};

test('rayon suivant : il suit l’objectif, sans plus que doubler, et s’arrête à 20 km', () => {
  assert.equal(wider(350, 456, 1650), 500);
  assert.equal(wider(1000, 100, 110), 1500);
  assert.equal(wider(1000, 0, 500), 2000);
  assert.equal(wider(120, 5, 6), 200);
  assert.equal(wider(15_000, 1, 500), 20_000);
  assert.deepEqual([wider(20_000, 1, 500), wider(50_000, 1, 500)], [0, 0]);
});

test('objectif : la recherche repart plus loin jusqu’au nombre voulu, puis s’arrête', async () => {
  const { s, asked, go } = make();
  const r = await go(300, 12);
  assert.deepEqual([r.status, r.radius, r.total, r.goal], ['fini', 1500, 15, 12]);
  assert.deepEqual(asked, [300, 500, 750, 1000, 1500]);
  assert.deepEqual(r.message, [['Objectif atteint : {n} entreprises avec e-mail.', { n: 15 }]]);
  assert.equal(s.companies(r.id).length, 15);
  asked.length = 0;
  const plain = await go(300, 0);
  assert.deepEqual([plain.radius, plain.message, asked], [300, [], [300]], 'sans objectif, rien ne change');
});

test('objectif : ceux qui refusent la prospection ne comptent pas', async () => {
  const { go } = make({}, [row(1, { optout: true }), row(2), row(4)]);
  assert.equal((await go(200, 2)).radius, 500);
});

test('objectif : arrêt au bord, en zone trop dense ou quand une base ne répond pas', async () => {
  const far = await make({}, [row(1)]).go(5000, 50);
  assert.deepEqual([far.radius, far.message.at(-1)[1], far.status], [20_000, { n: 1, goal: 50 }, 'fini']);
  assert.match(far.message.at(-1)[0], /^Objectif non atteint/);
  assert.equal((await make({ dense: 500 }).go(300, 200)).radius, 300);
  const down = await make({ overture: { search: async () => { throw new Error('en panne'); } } }).go(300, 200);
  assert.deepEqual([down.radius, down.status, down.message.length], [300, 'fini', 3]); // panne, objectif, nouvel essai
});

test('objectif : l’utilisateur l’arrête en cours de route, et un ajout à la main survit à l’élargissement', async () => {
  let open;
  const gate = new Promise((ok) => (open = ok));
  const { s } = make({ web: { visit: async () => (await gate, page()), gone: async () => false, discover: async () => null } }, [row(1, { website: 'https://k1.test/' , emails: [] }), ...Array.from({ length: 99 }, (_, i) => row(i + 2))]);
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 200, sections: [], goal: 5 });
  await until(() => s.get(id).status === 'contacts');
  s.complete(id, 'k1', { emails: ['moi@courrier.test'] });
  open();
  await until(() => s.idle);
  assert.ok(s.get(id).radius >= 500);
  assert.deepEqual(s.companies(id).find((c) => c.key === 'k1').emails, ['moi@courrier.test']);
  let free;
  const wait = new Promise((ok) => (free = ok));
  const b = make({ web: { visit: async () => (await wait, page()), gone: async () => false, discover: async () => null } }, [row(1, { website: 'https://k1.test/', emails: [] }), row(9)]).s;
  const two = b.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 200, sections: [], goal: 5 }).id;
  await until(() => b.get(two).status === 'contacts');
  b.aim(two, 0);
  free();
  await until(() => b.idle);
  assert.deepEqual([b.get(two).radius, b.get(two).status], [200, 'fini']);
});

const no = (code) => Promise.reject(Object.assign(new Error(code), { code }));
test('adresse morte : seulement si le domaine n’existe plus ou refuse le courrier, jamais pour une panne', async () => {
  const dig = (up = true) => ({
    resolveMx: async (d) => ({ 'gmail.com': up ? [{ exchange: 'mx.gmail.test' }] : null, 'bon1.test': [{ exchange: 'mx' }], 'refus1.test': [{ exchange: '.' }] })[d] ?? no(d.startsWith('panne') ? 'ESERVFAIL' : d.startsWith('site') ? 'ENODATA' : 'ENOTFOUND'),
    resolve4: async () => ['1.2.3.4'],
  });
  const dead = [];
  for (const d of ['bon1', 'refus1', 'mort1', 'panne1', 'site1']) if (await undeliverable(`x@${d}.test`, dig())) dead.push(d);
  assert.deepEqual(dead, ['refus1', 'mort1']);
});

test('adresses mortes : retirées de la liste, sauf celles ajoutées ou importées par l’utilisateur', async () => {
  const checked = [];
  const web = { visit: async () => page({ emails: ['vieux@mort.test', 'bon@k2.test'] }), gone: async () => false, discover: async () => null };
  const { s, go } = make({ web, undeliverable: async (e) => (checked.push(e), e.endsWith('@mort.test')) }, [row(1, { emails: ['a@mort.test', 'b@k1.test'] }), row(2, { emails: [], website: 'https://k2.test/' }), row(3, { emails: ['c@mort.test'] })]);
  const { id } = await go(1000, 0);
  const mails = () => Object.fromEntries(s.companies(id).map((c) => [c.key, c.emails]));
  assert.deepEqual(mails(), { k1: ['b@k1.test'], k2: ['bon@k2.test'], k3: [] });
  s.complete(id, 'k3', { emails: ['Moi@Mort.test'] });
  s.import(id, [{ name: 'Zinzolin1', siret: '', key: 'k1', phones: [], emails: ['fichier@mort.test'], website: '', links: [], address: '', postcode: '', city: '', lat: '', lon: '', activity: '' }]);
  await until(() => s.idle);
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual(mails(), { k1: ['b@k1.test', 'fichier@mort.test'], k2: ['bon@k2.test'], k3: ['moi@mort.test'] });
  assert.ok(!checked.includes('moi@mort.test') && !checked.includes('fichier@mort.test'));
  assert.deepEqual((await s.read(id, 'k3')).found, [], 'une adresse morte n’est pas montrée comme trouvée');
});

test('par le réseau : objectif borné, modifiable, connexion exigée', async (t) => {
  const { s } = make();
  const auth = new Auth(s.db);
  const web = createServer({ auth, searches: s, places: null, version: '1.0.0', log: quiet });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  t.after(() => (web.closeAllConnections(), web.close()));
  let cookie = '';
  const call = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${web.address().port}/api/${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, data: await res.json() };
  };
  const at = { label: 'x', country: 'CA', lat: 48.65, lon: -2.02, radius: 200 };
  assert.equal((await call('recherches', at)).status, 401);
  await call('installation', { code: auth.code(), password: 'motdepasse-de-test' });
  for (const goal of [-1, 5001, 'x']) assert.equal((await call('recherches', { ...at, goal })).status, 400, String(goal));
  assert.equal((await call('recherches', at)).data.goal, 0);
  const { data } = await call('recherches', { ...at, goal: 3 });
  assert.equal(data.goal, 3);
  assert.equal((await call(`recherches/${data.id}/objectif`, { goal: 0 })).data.goal, 0);
  assert.equal((await call(`recherches/${data.id}/objectif`, {})).status, 400);
  await until(() => s.idle);
});

test('un tour plus large qui échoue, ou à qui il manque une base, laisse la bonne liste et son rayon', async () => {
  for (const [name, more] of [
    ['base muette', { overture: { search: async ({ radius }) => { if (radius > 300) throw new Error('en panne'); return { companies: [] }; } } }],
    ['tout en panne', Object.fromEntries(['overture', 'osm'].map((k) => [k, { search: async ({ radius }) => { if (radius > 300) throw new Error('504'); return { companies: k === 'osm' ? [row(1), row(2)] : [] }; } }]))],
  ]) {
    const { s, go } = make(more);
    const r = await go(300, 50);
    assert.deepEqual([r.status, r.radius, r.total, s.companies(r.id).length], ['fini', 300, name === 'base muette' ? 3 : 2, name === 'base muette' ? 3 : 2], name);
    assert.match(r.message[0][0], /^La recherche plus large/, name);
    assert.match(r.message.at(-1)[0], /^Objectif non atteint/, name);
  }
});

test('un tour plus large tronqué ne remplace pas la liste, et ne s’y mélange pas', async () => {
  const { s, go } = make({ osm: { search: async ({ radius }) => (radius > 300 ? { companies: [row(3), row(5)], partial: true } : { companies: [row(1), row(2), row(3)] }) } });
  const r = await go(300, 50);
  assert.deepEqual([r.status, r.radius, s.companies(r.id).map((c) => c.key), r.message[0][0].slice(0, 9)], ['fini', 300, ['k1', 'k2', 'k3'], 'Plus loin']);
});

test('« Ne plus élargir » : arrête un tour en attente ou déjà parti, sans toucher à la liste', async () => {
  for (const queued of [true, false]) {
    let go;
    const gate = new Promise((ok) => (go = ok));
    const { s, asked } = make({ osm: { search: async ({ radius, signal }) => {
      asked.push(radius);
      if (radius === (queued ? 101 : 500)) await Promise.race([gate, new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))]);
      return { companies: [row(1), row(2)] };
    } } });
    const at = { label: 'x', lat: 48.65, lon: -2.02, country: 'CA', sections: [] };
    const { id } = s.create({ ...at, radius: 300, goal: 50 });
    if (queued) s.create({ ...at, radius: 101 });
    await until(() => s.get(id).status === (queued ? 'attente' : 'encours') && s.get(id).message.length);
    const r = s.aim(id, 0);
    assert.deepEqual([r.status, r.radius, r.goal, r.message[0][0]], ['fini', 300, 0, 'Élargissement arrêté : {n} entreprises avec e-mail.']);
    go();
    await until(() => s.idle);
    assert.deepEqual([asked.filter((x) => x > 300).length, s.get(id).status, s.companies(id).length], [queued ? 0 : 1, 'fini', 2]);
  }
});

test('un import, ou des annuaires encore en téléchargement, ne relancent pas la recherche plus loin', async () => {
  const { s, asked, go } = make({ dense: 500 });
  const { id } = await go(300, 200);
  asked.length = 0;
  s.import(id, [{ name: 'Zinzolin1', siret: '', key: 'k1', phones: ['+15145550142'], emails: [], website: '', links: [], address: '', postcode: '', city: '', lat: '', lon: '', activity: '' }]);
  await until(() => s.idle);
  assert.deepEqual([asked, s.get(id).message.map(([k]) => k.slice(0, 8))], [[], ['Import :']]);
});

test('adresse ajoutée à la main pendant la lecture : jamais retirée', async () => {
  let open;
  const gate = new Promise((ok) => (open = ok));
  const { s } = make({ undeliverable: async (e) => e.endsWith('@mort.test'), web: { visit: async () => (await gate, page()), gone: async () => false, discover: async () => null } }, [row(1, { emails: [], website: 'https://k1.test/' })]);
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 300, sections: [] });
  await until(() => s.get(id).status === 'contacts');
  s.complete(id, 'k1', { emails: ['moi@mort.test'] });
  open();
  await until(() => s.idle);
  assert.deepEqual(s.companies(id)[0].emails, ['moi@mort.test']);
});

test('réseau qui répond « inconnu » pour tout : aucune adresse condamnée, ni pendant ni après', async () => {
  let up = true;
  const dig = { resolveMx: async (d) => (up && !d.startsWith('fini') ? [{ exchange: 'mx' }] : no('ENOTFOUND')), resolve4: async () => no('ENOTFOUND') };
  assert.equal(await undeliverable('x@fini2.test', dig), true);
  up = false;
  assert.equal(await undeliverable('x@vivant2.test', dig), false);
  up = true;
  assert.equal(await undeliverable('x@vivant2.test', dig), false);
  const six = { resolveMx: async (d) => (d === 'gmail.com' ? [{ exchange: 'mx' }] : no('ENODATA')), resolve4: async () => no('ENODATA'), resolve6: async () => ['2001:db8::1'] };
  assert.equal(await undeliverable('x@six2.test', six), false, 'joignable en IPv6 seulement');
});

test('un tour plus large qui trouve moins d’e-mails : la recherche s’arrête et le dit', async () => {
  const { s, asked, go } = make();
  s.osm = { search: async ({ radius }) => (asked.push(radius), { companies: structuredClone(radius > 300 ? [row(1), row(2, { emails: [] }), row(5, { emails: [] })] : [row(1), row(2)]) }) };
  const r = await go(300, 9);
  assert.deepEqual([asked, r.status, r.radius, r.message[0][1]], [[300, 500], 'fini', 500, { n: 1, had: 2 }]);
});

test('un annuaire en panne au tour suivant : la liste d’avant reste', async () => {
  const { s, go } = make({ labels: [{ contacts: async ({ radius }) => { if (radius > 300) throw new Error('504'); return []; } }] });
  s.registry = { search: async () => ({ companies: [] }) };
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 300, sections: [], goal: 50 });
  await until(() => s.idle);
  assert.deepEqual([s.get(id).radius, s.get(id).total, s.get(id).message[0][1]], [300, 3, { sources: ['annuaires'] }]);
  assert.ok(go);
});

test('retirer un ajout ne touche pas à la voisine, même si les deux fiches ont changé de clé et de nom', async () => {
  let wide = false;
  const as = (i) => (wide ? row(i, { key: `1111111110001${i}`, name: `ZINZOLIN${i}`, names: [`ZINZOLIN${i}`], emails: [] }) : row(i, { emails: [] }));
  const { s } = make({ osm: { search: async () => ({ companies: [as(1), as(2)] }) } });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 300, sections: [] });
  await until(() => s.idle);
  for (const k of ['k1', 'k2']) s.complete(id, k, { emails: ['patron@deux.test'] });
  wide = true;
  s.again(id);
  await until(() => s.idle);
  s.withdraw(id, '11111111100011', 'patron@deux.test');
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual(s.companies(id).map((c) => c.emails), [[], ['patron@deux.test']]);
});

test('retirer un ajout ne touche pas au même contact ajouté à une voisine', async () => {
  const { s } = make({}, [row(1, { emails: [] }), row(2, { emails: [] })]);
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 300, sections: [] });
  await until(() => s.idle);
  for (const k of ['k1', 'k2']) s.complete(id, k, { emails: ['patron@deux.test'] });
  s.withdraw(id, 'k1', 'patron@deux.test');
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual(s.companies(id).map((c) => [c.key, c.mine]), [['k1', undefined], ['k2', ['patron@deux.test']]]);
});

test('une fiche absorbée au tour suivant par une entreprise qui refuse la prospection ne revient pas', async () => {
  const card = row(1, { key: 'osm-1', name: 'Cabinet du Port', names: ['Cabinet du Port'], emails: ['contact@port.test'], address: '4 quai Neuf', distance: 290 });
  const firm = row(1, { key: '11111111100011', siret: '11111111100011', siren: '111111111', name: 'Cabinet du Port', names: ['Cabinet du Port'], emails: [], address: '4 QUAI NEUF', distance: 310, optout: true, sources: ['registre'] });
  const { s } = make({ registry: { search: async ({ radius }) => ({ companies: radius > 300 ? [structuredClone(firm)] : [] }) } }, [card, ...[5].map((i) => row(i))]);
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'FR', radius: 300, sections: [], goal: 9 });
  await until(() => s.idle);
  assert.ok(s.get(id).radius >= 500);
  assert.deepEqual(s.companies(id).filter((c) => /Port/.test(c.name)).map((c) => [c.key, c.optout]), [['11111111100011', true]]);
});

test('un ajout à la main se retire pour de bon, même si la fiche a changé de clé et de nom', async () => {
  let wide = false;
  const { s } = make({ osm: { search: async () => ({ companies: [wide ? row(1, { key: '11111111100011', name: 'ZINZOLIN1', names: ['ZINZOLIN1'], emails: [] }) : row(1, { emails: [] })] }) } });
  const { id } = s.create({ label: 'x', lat: 48.65, lon: -2.02, country: 'CA', radius: 300, sections: [] });
  await until(() => s.idle);
  s.complete(id, 'k1', { emails: ['faux@ailleurs.test'] });
  wide = true;
  s.again(id);
  await until(() => s.idle);
  const [c] = s.companies(id);
  assert.deepEqual([c.key, c.emails], ['11111111100011', ['faux@ailleurs.test']]);
  s.withdraw(id, c.key, 'faux@ailleurs.test');
  s.again(id);
  await until(() => s.idle);
  assert.deepEqual(s.companies(id).map((x) => x.emails), [[]]);
});

test('aucune base activée : le rayon demandé ne bouge pas', async () => {
  const { s, go } = make();
  s.configure({ osm: false, overture: false });
  const r = await go(300, 50);
  assert.deepEqual([r.radius, r.status, r.total], [300, 'fini', 0]);
});
