/**
 * Pure TypeScript ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1..14).
 * Zero external dependencies; renders a crisp SVG path suitable for scanning links up to ~220 UTF-8 bytes.
 */

type EcVersionSpec = {
  version: number;
  totalCodewords: number;
  ecCodewordsPerBlock: number;
  blocks: Array<[count: number, dataCodewords: number]>;
  alignmentCenters: number[];
};

// Error Correction Level M specs for QR Versions 1..14 (ISO/IEC 18004 Table 9 & Annex E)
const QR_SPECS_M: EcVersionSpec[] = [
  { version: 1, totalCodewords: 26, ecCodewordsPerBlock: 10, blocks: [[1, 16]], alignmentCenters: [] },
  { version: 2, totalCodewords: 44, ecCodewordsPerBlock: 16, blocks: [[1, 28]], alignmentCenters: [6, 18] },
  { version: 3, totalCodewords: 70, ecCodewordsPerBlock: 26, blocks: [[1, 44]], alignmentCenters: [6, 22] },
  { version: 4, totalCodewords: 100, ecCodewordsPerBlock: 18, blocks: [[2, 32]], alignmentCenters: [6, 26] },
  { version: 5, totalCodewords: 134, ecCodewordsPerBlock: 24, blocks: [[2, 43]], alignmentCenters: [6, 30] },
  { version: 6, totalCodewords: 172, ecCodewordsPerBlock: 16, blocks: [[4, 27]], alignmentCenters: [6, 34] },
  { version: 7, totalCodewords: 196, ecCodewordsPerBlock: 18, blocks: [[4, 31]], alignmentCenters: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecCodewordsPerBlock: 22, blocks: [[2, 38], [2, 39]], alignmentCenters: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecCodewordsPerBlock: 22, blocks: [[3, 36], [2, 37]], alignmentCenters: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecCodewordsPerBlock: 26, blocks: [[4, 43], [1, 44]], alignmentCenters: [6, 28, 50] },
  { version: 11, totalCodewords: 404, ecCodewordsPerBlock: 30, blocks: [[1, 50], [4, 51]], alignmentCenters: [6, 30, 54] },
  { version: 12, totalCodewords: 466, ecCodewordsPerBlock: 22, blocks: [[6, 36], [2, 37]], alignmentCenters: [6, 32, 58] },
  { version: 13, totalCodewords: 532, ecCodewordsPerBlock: 22, blocks: [[8, 37], [1, 38]], alignmentCenters: [6, 34, 62] },
  { version: 14, totalCodewords: 581, ecCodewordsPerBlock: 24, blocks: [[4, 40], [5, 41]], alignmentCenters: [6, 26, 46, 66] },
];

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, root)) & 0xff;
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ rem[0]!;
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1]!;
    }
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return rem;
}

function totalDataCodewords(spec: EcVersionSpec): number {
  return spec.blocks.reduce((sum, [count, dataLen]) => sum + count * dataLen, 0);
}

function chooseSpec(byteLen: number): EcVersionSpec {
  for (const spec of QR_SPECS_M) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const totalBits = totalDataCodewords(spec) * 8;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= totalBits) return spec;
  }
  throw new Error('QR payload exceeds supported version 14 capacity');
}

function encodeDataCodewords(bytes: Uint8Array, spec: EcVersionSpec): Uint8Array {
  const totalData = totalDataCodewords(spec);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator = 0100
  pushBits(0b0100, 4);
  const countBits = spec.version <= 9 ? 8 : 16;
  pushBits(bytes.length, countBits);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i]!, 8);
  }

  const maxBits = totalData * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(totalData);
  const filledBytes = bits.length / 8;
  for (let i = 0; i < filledBytes; i += 1) {
    let b = 0;
    for (let k = 0; k < 8; k += 1) {
      b = (b << 1) | bits[i * 8 + k]!;
    }
    out[i] = b;
  }

  let padToggle = true;
  for (let i = filledBytes; i < totalData; i += 1) {
    out[i] = padToggle ? 0xec : 0x11;
    padToggle = !padToggle;
  }
  return out;
}

function interleaveCodewords(data: Uint8Array, spec: EcVersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, dataLen] of spec.blocks) {
    for (let i = 0; i < count; i += 1) {
      const slice = data.subarray(offset, offset + dataLen);
      offset += dataLen;
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecCodewordsPerBlock));
    }
  }

  const out = new Uint8Array(spec.totalCodewords);
  let pos = 0;
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let col = 0; col < maxDataLen; col += 1) {
    for (const block of dataBlocks) {
      if (col < block.length) {
        out[pos++] = block[col]!;
      }
    }
  }
  for (let col = 0; col < spec.ecCodewordsPerBlock; col += 1) {
    for (const block of ecBlocks) {
      out[pos++] = block[col]!;
    }
  }
  return out;
}

function computeFormatBits(mask: number): number {
  // Error correction level M = 00
  const data = (0b00 << 3) | (mask & 0b111);
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function buildMatrix(spec: EcVersionSpec, codewords: Uint8Array): { size: number; modules: boolean[] } {
  const size = spec.version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    const idx = r * size + c;
    modules[idx] = dark ? 1 : 0;
    isFunction[idx] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 ||
            dr === 6 ||
            dc === 0 ||
            dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  const centers = spec.alignmentCenters;
  for (const r of centers) {
    for (const c of centers) {
      if (isFunction[r * size + c]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFn(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info areas & dark module
  for (let i = 0; i < 9; i += 1) {
    if (!isFunction[8 * size + i]) setFn(8, i, false);
    if (!isFunction[i * size + 8]) setFn(i, 8, false);
  }
  for (let i = size - 8; i < size; i += 1) {
    setFn(8, i, false);
    setFn(i, 8, false);
  }
  setFn(size - 8, 8, true);

  // Version info areas (Version >= 7)
  if (spec.version >= 7) {
    const vBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = Boolean((vBits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  // Place data bits in upward/downward 2-column zig-zag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        const idx = r * size + c;
        if (isFunction[idx]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >>> 3]!;
          dark = Boolean((byte >>> (7 - (bitIdx & 7))) & 1);
          bitIdx += 1;
        }
        modules[idx] = dark ? 1 : 0;
      }
    }
    upward = !upward;
  }

  // Pick best mask (0..7) minimizing penalty
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = modules;

  const applyFormat = (buf: Uint8Array, mask: number) => {
    const fBits = computeFormatBits(mask);
    for (let i = 0; i <= 5; i += 1) buf[8 * size + i] = (fBits >>> (14 - i)) & 1;
    buf[8 * size + 7] = (fBits >>> 8) & 1;
    buf[8 * size + 8] = (fBits >>> 7) & 1;
    buf[7 * size + 8] = (fBits >>> 6) & 1;
    for (let i = 9; i < 15; i += 1) buf[(14 - i) * size + 8] = (fBits >>> (14 - i)) & 1;

    for (let i = 0; i < 8; i += 1) buf[8 * size + (size - 1 - i)] = (fBits >>> i) & 1;
    for (let i = 0; i < 7; i += 1) buf[(size - 7 + i) * size + 8] = (fBits >>> (14 - i)) & 1;
    buf[(size - 8) * size + 8] = 1;
  };

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(modules);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        const idx = r * size + c;
        if (!isFunction[idx] && maskCondition(mask, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    applyFormat(candidate, mask);
    const score = scorePenalty(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;

  return {
    size,
    modules: Array.from(bestModules, (v) => v === 1),
  };
}

function scorePenalty(modules: Uint8Array, size: number): number {
  let penalty = 0;
  // Rule 1: adjacent modules in row/column
  for (let r = 0; r < size; r += 1) {
    let runVal = modules[r * size]!;
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      const val = modules[r * size + c]!;
      if (val === runVal) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runVal = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let runVal = modules[c]!;
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      const val = modules[r * size + c]!;
      if (val === runVal) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runVal = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r * size + c]!;
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        penalty += 3;
      }
    }
  }
  // Rule 4: dark ratio balance
  let darkCount = 0;
  for (let i = 0; i < modules.length; i += 1) {
    if (modules[i]) darkCount += 1;
  }
  const percent = (darkCount * 100) / (size * size);
  const dev = Math.floor(Math.abs(percent - 50) / 5);
  penalty += dev * 10;
  return penalty;
}

export type QrMatrixSvg = {
  size: number;
  quietZone: number;
  viewBoxSize: number;
  pathData: string;
  modules: boolean[];
};

export function encodeQrSvg(text: string, quietZone = 3): QrMatrixSvg | null {
  if (!text.trim()) return null;
  try {
    const bytes = new TextEncoder().encode(text);
    const spec = chooseSpec(bytes.length);
    const data = encodeDataCodewords(bytes, spec);
    const codewords = interleaveCodewords(data, spec);
    const { size, modules } = buildMatrix(spec, codewords);

    const parts: string[] = [];
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (modules[r * size + c]) {
          parts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
        }
      }
    }
    return {
      size,
      quietZone,
      viewBoxSize: size + quietZone * 2,
      pathData: parts.join(''),
      modules,
    };
  } catch {
    return null;
  }
}
