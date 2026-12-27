// Décodeur du format compact de Thrift, celui des en-têtes Parquet. Une structure devient { numéro de champ: valeur }.
export class Thrift {
  constructor(buf, pos = 0) {
    this.buf = buf;
    this.pos = pos;
  }

  varint() {
    let r = 0;
    let m = 1;
    for (;;) {
      const b = this.buf[this.pos++];
      if (b === undefined) throw new Error('en-tête Parquet tronqué');
      r += (b & 127) * m;
      if (b < 128) return r;
      m *= 128;
    }
  }

  zigzag() {
    const n = this.varint();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  }

  struct() {
    const out = {};
    let id = 0;
    for (;;) {
      const h = this.buf[this.pos++];
      if (h === undefined) throw new Error('en-tête Parquet tronqué');
      if (h === 0) return out;
      id = h >> 4 ? id + (h >> 4) : this.zigzag();
      const type = h & 15;
      out[id] = type === 1 ? true : type === 2 ? false : this.value(type);
    }
  }

  value(type) {
    switch (type) {
      case 1: case 2: return this.buf[this.pos++] === 1;
      case 3: return this.buf.readInt8(this.pos++);
      case 4: case 5: case 6: return this.zigzag();
      case 7: this.pos += 8; return this.buf.readDoubleLE(this.pos - 8);
      case 8: {
        const n = this.varint();
        this.pos += n;
        return this.buf.subarray(this.pos - n, this.pos);
      }
      case 9: case 10: {
        const h = this.buf[this.pos++];
        const n = h >> 4 === 15 ? this.varint() : h >> 4;
        return Array.from({ length: n }, () => this.value(h & 15));
      }
      case 12: return this.struct();
      default: throw new Error(`type Thrift inconnu : ${type}`);
    }
  }
}
