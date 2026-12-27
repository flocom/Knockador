const RAD = Math.PI / 180;
const EARTH = 6371008.8;

/** Distance en mètres entre deux points. */
export function distance(a, b, c, d) {
  const h = Math.sin(((c - a) * RAD) / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin(((d - b) * RAD) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Sept disques de rayon moitié recouvrent entièrement un disque. */
export function split({ lat, lon, radius }) {
  const out = [{ lat, lon, radius: radius / 2 }];
  const d = (radius * Math.sqrt(3)) / 2 / EARTH;
  const la = lat * RAD;
  for (let i = 0; i < 6; i++) {
    const t = i * 60 * RAD;
    const y = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
    const x = Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(y));
    out.push({ lat: y / RAD, lon: ((lon + x / RAD + 540) % 360) - 180, radius: radius / 2 });
  }
  return out;
}
