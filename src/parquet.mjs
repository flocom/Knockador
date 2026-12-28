// Lecture à distance de quelques colonnes d'un fichier Parquet, bloc par bloc.
// Couvre ce qu'écrit Overture : zstd ou snappy, pages simples ou par dictionnaire, listes à un niveau.
import { zstdDecompressSync } from 'node:zlib';
import { Thrift } from './thrift.mjs';

const MAX_PAGE = 256 << 20;

/** Taille de l'en-tête, lue dans les 8 derniers octets du fichier. */
export function footerSize(tail) {
  if (tail.length !== 8 || tail.toString('latin1', 4) !== 'PAR1') throw new Error('fichier Parquet illisible');
  return tail.readUInt32LE(0);
}

/**
 * Index réduit aux colonnes utiles.
 * Rend [{ rows, start, end, columns: { nom: { start, end, type, def, rep, min, max } } }].
 */
export function readIndex(footer, wanted) {
  const meta = new Thrift(footer).struct();
  const leaves = levels(meta[2]);
  return meta[4].map((g) => {
    const columns = {};
    for (const chunk of g[1]) {
      const m = chunk[3];
      const name = m[3].map(String).join('.');
      if (!wanted.includes(name)) continue;
      const start = m[11] > 0 ? Math.min(m[11], m[9]) : m[9];
      const s = m[12] ?? {};
      const stat = (b) => (m[1] === 4 && b?.length === 4 ? b.readFloatLE() : m[1] === 5 && b?.length === 8 ? b.readDoubleLE() : undefined);
      columns[name] = { start, end: start + m[7], codec: m[4], ...leaves.get(name), min: stat(s[6] ?? s[2]), max: stat(s[5] ?? s[1]) };
    }
    for (const w of wanted) if (!columns[w]) throw new Error(`colonne absente : ${w}`);
    const all = Object.values(columns);
    return { rows: g[3], start: Math.min(...all.map((c) => c.start)), end: Math.max(...all.map((c) => c.end)), columns };
  });
}

function levels(schema) {
  const out = new Map();
  let i = 1;
  const walk = (count, path, def, rep) => {
    for (let n = 0; n < count; n++) {
      const s = schema[i++];
      const d = def + (s[3] === 0 ? 0 : 1);
      const r = rep + (s[3] === 2 ? 1 : 0);
      const p = [...path, String(s[4])];
      if (s[5]) walk(s[5], p, d, r);
      else out.set(p.join('.'), { type: s[1], def: d, rep: r });
    }
  };
  walk(schema[0][5], [], 0, 0);
  return out;
}

/** Une valeur par ligne (ou null) ; pour une liste, un tableau par ligne. */
export function readColumn(buf, base, col) {
  const out = [];
  const end = col.end - base;
  let pos = col.start - base;
  let dict = null;
  while (pos < end) {
    const t = new Thrift(buf, pos);
    const h = t.struct();
    const raw = buf.subarray(t.pos, t.pos + h[3]);
    pos = t.pos + h[3];
    if (h[1] === 2) {
      const page = inflate(raw, h[2], col.codec);
      dict = plain(page, 0, h[7][1], col.type);
    } else if (h[1] === 0) {
      dataPage(inflate(raw, h[2], col.codec), h[5][1], h[5][2], col, dict, out);
    } else if (h[1] === 3) {
      const v = h[8];
      const head = v[5] + v[6];
      const body = v[7] === false ? raw.subarray(head) : inflate(raw.subarray(head), h[2] - head, col.codec);
      const rep = col.rep ? hybrid(raw, 0, v[6], bits(col.rep), v[1]) : null;
      const def = col.def ? hybrid(raw, v[6], head, bits(col.def), v[1]) : null;
      assemble(body, 0, v[1], v[4], col, dict, rep, def, out);
    }
  }
  return out;
}

function inflate(raw, size, codec) {
  if (codec === 0) return raw;
  if (codec === 1) return unsnap(raw, size);
  if (codec !== 6) throw new Error(`compression Parquet inconnue : ${codec}`);
  return zstdDecompressSync(raw, { maxOutputLength: Math.min(MAX_PAGE, Math.max(1, size)) });
}

const bits = (max) => 32 - Math.clz32(max);

function dataPage(page, count, encoding, col, dict, out) {
  let pos = 0;
  const level = (max) => {
    if (!max) return null;
    const n = page.readUInt32LE(pos);
    const v = hybrid(page, pos + 4, pos + 4 + n, bits(max), count);
    pos += 4 + n;
    return v;
  };
  const rep = level(col.rep);
  const def = level(col.def);
  assemble(page, pos, count, encoding, col, dict, rep, def, out);
}

function assemble(page, pos, count, encoding, col, dict, rep, def, out) {
  let present = count;
  if (def) {
    present = 0;
    for (const d of def) if (d === col.def) present++;
  }
  let values;
  if (encoding === 0) values = plain(page, pos, present, col.type);
  else if (encoding === 2 || encoding === 8) {
    const width = page[pos];
    values = present ? Array.from(hybrid(page, pos + 1, page.length, width, present), (i) => dict[i]) : [];
  } else throw new Error(`encodage Parquet inconnu : ${encoding}`);
  let v = 0;
  for (let i = 0; i < count; i++) {
    const value = !def || def[i] === col.def ? values[v++] : null;
    if (!col.rep) out.push(value);
    else if (rep[i] === 0) out.push([value]);
    else out[out.length - 1].push(value);
  }
}

/** Suites répétées et paquets de bits (RLE hybride). */
function hybrid(buf, pos, end, width, count) {
  const out = new Uint32Array(count);
  const size = Math.ceil(width / 8);
  const t = new Thrift(buf, pos);
  let n = 0;
  while (n < count && t.pos < end) {
    const h = t.varint();
    if (h & 1) {
      const total = (h >> 1) * 8;
      let bit = t.pos * 8;
      for (let i = 0; i < total; i++, bit += width) {
        if (n >= count) break;
        let v = 0;
        for (let k = 0; k < width; ) {
          const at = bit + k;
          const take = Math.min(8 - (at & 7), width - k);
          v += ((buf[at >> 3] >> (at & 7)) & ((1 << take) - 1)) * 2 ** k;
          k += take;
        }
        out[n++] = v;
      }
      t.pos += (h >> 1) * width;
    } else {
      let v = 0;
      for (let k = 0; k < size; k++) v += buf[t.pos + k] * 2 ** (8 * k);
      t.pos += size;
      const stop = Math.min(count, n + (h >> 1));
      while (n < stop) out[n++] = v;
    }
  }
  if (n < count) throw new Error('page Parquet tronquée');
  return out;
}

function plain(buf, pos, count, type) {
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    if (type === 6) {
      const n = buf.readUInt32LE(pos);
      out[i] = buf.toString('utf8', pos + 4, pos + 4 + n);
      pos += 4 + n;
    } else if (type === 4) {
      out[i] = buf.readFloatLE(pos);
      pos += 4;
    } else if (type === 5) {
      out[i] = buf.readDoubleLE(pos);
      pos += 8;
    } else if (type === 1) {
      out[i] = buf.readInt32LE(pos);
      pos += 4;
    } else if (type === 2) {
      out[i] = String(buf.readBigInt64LE(pos)); // des identifiants, trop longs pour un nombre
      pos += 8;
    } else throw new Error(`type Parquet inconnu : ${type}`);
  }
  return out;
}

/** Décompresse un bloc Snappy : des morceaux de texte et des renvois à ce qui précède. */
export function unsnap(src, max = MAX_PAGE) {
  let i = 0;
  let size = 0;
  for (let shift = 0; ; shift += 7) {
    const b = src[i++];
    size += (b & 127) * 2 ** shift;
    if (b < 128) break;
    if (!(shift < 28)) throw new Error('bloc Snappy illisible');
  }
  if (size > max) throw new Error('page Parquet trop grosse');
  const out = Buffer.alloc(size);
  let o = 0;
  while (i < src.length) {
    const tag = src[i++];
    let n = (tag >> 2) + 1;
    let back = 0;
    if ((tag & 3) === 0) {
      if (n > 60) {
        const more = n - 60;
        n = src.readUIntLE(i, more) + 1;
        i += more;
      }
      if (i + n > src.length || o + n > size) throw new Error('bloc Snappy illisible');
      src.copy(out, o, i, i + n);
      i += n;
      o += n;
      continue;
    }
    if ((tag & 3) === 1) {
      n = ((tag >> 2) & 7) + 4;
      back = ((tag >> 5) << 8) | src[i++];
    } else {
      const wide = (tag & 3) === 2 ? 2 : 4;
      back = src.readUIntLE(i, wide);
      i += wide;
    }
    if (!back || back > o || o + n > size) throw new Error('bloc Snappy illisible');
    for (; n > 0; n--, o++) out[o] = out[o - back]; // le renvoi peut se recouvrir lui-même
  }
  if (o !== size) throw new Error('bloc Snappy illisible');
  return out;
}
