// Une adresse ne sert que si son domaine reçoit encore du courrier. Seul le DNS est interrogé : aucun serveur mail n'est contacté.
import dns from 'node:dns';

const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });
const known = new Map(); // domaine -> { at, ok }
const DAY = 24 * 3600_000;

async function ask(domain, dig) {
  try {
    const list = await dig.resolveMx(domain);
    return list.some((m) => m.exchange && m.exchange !== '.'); // « . » : ce domaine refuse tout courrier
  } catch (e) {
    if (e.code === 'ENOTFOUND') return false;
    if (e.code !== 'ENODATA') return undefined;
  }
  let sure = true;
  for (const kind of ['resolve4', 'resolve6']) {
    const there = await dig[kind]?.(domain).then(() => true, (e) => (['ENOTFOUND', 'ENODATA'].includes(e.code) ? false : undefined));
    if (there) return true;
    if (there === undefined && dig[kind]) sure = false;
  }
  return sure ? false : undefined;
}

/** Vrai, faux, ou undefined si une panne empêche de le dire. */
async function state(domain, dig) {
  if (!(Date.now() - known.get(domain)?.at < DAY)) {
    if (known.size > 20_000) known.clear();
    known.set(domain, { at: Date.now(), ok: ask(domain, dig) });
  }
  const ok = await known.get(domain).ok;
  if (ok === undefined) known.delete(domain);
  return ok;
}

/** Vrai si le domaine de l'adresse peut recevoir du courrier. En cas de panne du réseau, l'adresse est écartée sans être condamnée. */
export const delivers = async (address, dig = resolver) => (await state(address.split('@')[1], dig)) === true;

/**
 * Vrai seulement si l'on est sûr que rien n'arrive à cette adresse : le domaine n'existe plus ou refuse tout courrier.
 * Un réseau en panne peut répondre « inconnu » pour tout : la question est posée deux fois, puis à un domaine qui reçoit toujours du courrier.
 */
export async function undeliverable(address, dig = resolver) {
  const domain = address.split('@')[1];
  if ((await state(domain, dig)) !== false) return false;
  if ((await ask(domain, dig)) === false && (await ask('gmail.com', dig)) === true) return true;
  known.delete(domain);
  return false;
}
