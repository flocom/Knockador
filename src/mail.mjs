// Une adresse ancienne ne sert que si son domaine reçoit encore du courrier.
import dns from 'node:dns';

const resolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });
const known = new Map();

async function ask(domain, dig) {
  try {
    const list = await dig.resolveMx(domain);
    return list.some((m) => m.exchange && m.exchange !== '.'); // « . » : ce domaine refuse tout courrier
  } catch (e) {
    if (e.code === 'ENOTFOUND') return false;
    if (e.code !== 'ENODATA') return undefined;
  }
  return dig.resolve4(domain).then(() => true, (e) => (['ENOTFOUND', 'ENODATA'].includes(e.code) ? false : undefined));
}

/** Vrai si le domaine de l'adresse peut recevoir du courrier. En cas de panne du réseau, l'adresse est écartée sans être condamnée. */
export async function delivers(address, dig = resolver) {
  const domain = address.split('@')[1];
  if (!known.has(domain)) {
    if (known.size > 20_000) known.clear();
    known.set(domain, ask(domain, dig));
  }
  const ok = await known.get(domain);
  if (ok === undefined) known.delete(domain);
  return ok === true;
}
