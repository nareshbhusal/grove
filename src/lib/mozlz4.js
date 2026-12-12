// Firefox keeps some of its files (search.json.mozlz4, bookmark backups, session store) in "mozlz4":
//   8 bytes   the text "mozLz40" and a zero byte
//   4 bytes   the size of the data once unpacked (little-endian)
//   the rest  one LZ4 block
// This reads that, with no library. `bytes` is a Uint8Array (or ArrayBuffer); the result is a string.

const MAGIC = [0x6d, 0x6f, 0x7a, 0x4c, 0x7a, 0x34, 0x30, 0x00]; // "mozLz40\0"
const MAX_OUT = 64 * 1024 * 1024; // a search list is a few KB; this only stops a corrupt size from eating memory

export function lz4Block(src, size) {
  const out = new Uint8Array(size);
  let i = 0;
  let o = 0;
  while (i < src.length) {
    const token = src[i++];
    let lit = token >> 4;
    if (lit === 15) {
      let b;
      do {
        if (i >= src.length) throw new Error("The file ends early");
        b = src[i++];
        lit += b;
      } while (b === 255);
    }
    if (i + lit > src.length || o + lit > size) throw new Error("The file is damaged");
    for (let k = 0; k < lit; k++) out[o++] = src[i++];
    if (i >= src.length) break; // the last sequence has literals only
    const offset = src[i] | (src[i + 1] << 8);
    i += 2;
    if (!offset || offset > o) throw new Error("The file is damaged");
    let len = token & 15;
    if (len === 15) {
      let b;
      do {
        if (i >= src.length) throw new Error("The file ends early");
        b = src[i++];
        len += b;
      } while (b === 255);
    }
    len += 4;
    if (o + len > size) throw new Error("The file is damaged");
    for (let k = 0; k < len; k++, o++) out[o] = out[o - offset]; // may overlap itself: byte by byte
  }
  if (o !== size) throw new Error("The file is damaged");
  return out;
}

export function readMozlz4(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12 || MAGIC.some((b, k) => bytes[k] !== b)) throw new Error("This is not a Firefox mozlz4 file");
  const size = (bytes[8] | (bytes[9] << 8) | (bytes[10] << 16) | (bytes[11] << 24)) >>> 0;
  if (size > MAX_OUT) throw new Error("The file claims to be too large");
  return new TextDecoder().decode(lz4Block(bytes.subarray(12), size));
}

// The other way, for tests and for writing files Firefox can read: literals only (valid, just not smaller).
export function writeMozlz4(text) {
  const data = new TextEncoder().encode(text);
  const head = [];
  let n = data.length;
  let token = Math.min(n, 15) << 4;
  if (n >= 15) {
    n -= 15;
    while (n >= 255) { head.push(255); n -= 255; }
    head.push(n);
  }
  const out = new Uint8Array(12 + 1 + head.length + data.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(8, data.length, true);
  out[12] = token;
  out.set(head, 13);
  out.set(data, 13 + head.length);
  return out;
}

// base64 <-> bytes: the options page reads the file and sends it to the background as text.
export function bytesFromBase64(b64) {
  const bin = atob(String(b64).replace(/^data:[^,]*,/, "").replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
  return out;
}
