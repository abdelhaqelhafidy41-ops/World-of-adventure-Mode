import { GLB_CHUNK_BIN, GLB_CHUNK_JSON, GLB_MAGIC, GLB_VERSION } from './canonicalAssetUri';

export type ProceduralTextureVariant =
  | 'slate_albedo'
  | 'slate_normal'
  | 'aether_shard_icon'
  | 'sky_tonic_icon'
  | 'relic_broadsword_icon'
  | 'skyguard_cuirass_icon'
  | 'solid';

export type ProceduralGlbVariant =
  | 'clockwork_sentinel'
  | 'warden_kael'
  | 'skyguard_cuirass'
  | 'iron_gate'
  | 'lancet_window'
  | 'generic_prop';

function buildCrc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrc32Table();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function encodeUncompressedZlib(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const totalLen = 2 + raw.length + blockCount * 5 + 4;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  // CMF=0x78 (deflate, 32K window), FLG=0x01 (FCHECK divisible by 31)
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  let offset = 0;
  do {
    const len = Math.min(maxBlock, raw.length - offset);
    const isFinal = offset + len >= raw.length ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, offset + len), pos);
      pos += len;
    }
    offset += len;
  } while (offset < raw.length);

  const adler = adler32(raw);
  const view = new DataView(out.buffer);
  view.setUint32(pos, adler, false);
  return out.subarray(0, pos + 4);
}

function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b, alpha];
    }
  }
  return [148, 163, 184, alpha];
}

/**
 * Generates a valid, non-empty RGBA PNG texture with proper CRC32 & zlib Adler32 checksums.
 */
export function createValidPngBytes(options?: {
  width?: number;
  height?: number;
  variant?: ProceduralTextureVariant;
  primaryHex?: string;
  accentHex?: string;
}): Uint8Array {
  const width = Math.max(4, Math.min(256, options?.width ?? 32));
  const height = Math.max(4, Math.min(256, options?.height ?? 32));
  const variant = options?.variant ?? 'solid';
  const primary = hexToRgba(options?.primaryHex ?? '#334155');
  const accent = hexToRgba(options?.accentHex ?? '#38BDF8');

  const stride = 1 + width * 4;
  const rawScanlines = new Uint8Array(stride * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    rawScanlines[rowStart] = 0; // filter type 0 (None)
    const ny = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width;
      const px = rowStart + 1 + x * 4;
      let r = primary[0];
      let g = primary[1];
      let b = primary[2];
      let a = 255;

      if (variant === 'slate_normal') {
        // Subtle bevel/chisel normal map centered around tangent-space neutral (128, 128, 255)
        const vein = Math.sin((nx * 6 + ny * 3) * Math.PI) * 24;
        const grain = (((x * 13 + y * 29) % 11) - 5) * 3;
        r = Math.max(0, Math.min(255, Math.round(128 + vein + grain)));
        g = Math.max(0, Math.min(255, Math.round(128 - vein * 0.7 + grain)));
        b = 248;
      } else if (variant === 'slate_albedo') {
        const checker = ((x >> 2) + (y >> 2)) % 2 === 0;
        const vein = Math.abs(nx - ny * 0.85 - 0.1) < 0.06 || Math.abs(nx + ny - 1.1) < 0.04;
        if (vein) {
          r = accent[0];
          g = accent[1];
          b = accent[2];
        } else {
          const delta = checker ? 10 : -8;
          r = Math.max(0, Math.min(255, primary[0] + delta));
          g = Math.max(0, Math.min(255, primary[1] + delta));
          b = Math.max(0, Math.min(255, primary[2] + delta));
        }
      } else if (variant === 'aether_shard_icon') {
        const dx = Math.abs(nx - 0.5);
        const dy = Math.abs(ny - 0.5);
        if (dx * 1.4 + dy < 0.42) {
          r = nx < 0.5 ? 56 : 125;
          g = ny < 0.5 ? 189 : 211;
          b = 248;
        } else {
          r = 15;
          g = 23;
          b = 42;
        }
      } else if (variant === 'sky_tonic_icon') {
        const dist = Math.hypot(nx - 0.5, ny - 0.58);
        const isNeck = Math.abs(nx - 0.5) < 0.14 && ny >= 0.14 && ny < 0.34;
        if (dist < 0.3) {
          r = ny > 0.52 ? 56 : 186;
          g = ny > 0.52 ? 189 : 230;
          b = 253;
        } else if (isNeck) {
          r = 226;
          g = 232;
          b = 240;
        } else {
          r = 20;
          g = 28;
          b = 44;
        }
      } else if (variant === 'relic_broadsword_icon') {
        const onBlade = Math.abs(nx + ny - 1.0) < 0.08 && nx > 0.22 && nx < 0.82;
        const onGuard = Math.abs(nx - ny - 0.32) < 0.06 && nx > 0.18 && nx < 0.46;
        if (onGuard) {
          r = 245;
          g = 158;
          b = 11;
        } else if (onBlade) {
          r = 125;
          g = 211;
          b = 252;
        } else {
          r = 15;
          g = 23;
          b = 42;
        }
      } else if (variant === 'skyguard_cuirass_icon') {
        const inTorso =
          nx > 0.22 &&
          nx < 0.78 &&
          ny > 0.2 &&
          ny < 0.84 &&
          !(Math.abs(nx - 0.5) < 0.12 && ny < 0.3);
        if (inTorso) {
          const trim = Math.abs(nx - 0.5) < 0.05 || Math.abs(ny - 0.45) < 0.04;
          r = trim ? 56 : 148;
          g = trim ? 189 : 163;
          b = trim ? 248 : 184;
        } else {
          r = 15;
          g = 23;
          b = 42;
        }
      }

      rawScanlines[px] = r;
      rawScanlines[px + 1] = g;
      rawScanlines[px + 2] = b;
      rawScanlines[px + 3] = a;
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idatPayload = encodeUncompressedZlib(rawScanlines);
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', idatPayload);
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const total = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let cursor = 0;
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    total.set(part, cursor);
    cursor += part.length;
  }
  return total;
}

/**
 * Generates a valid 16-bit PCM mono WAV file with audible synthesized tone data.
 */
export function createValidWavBytes(options?: {
  durationSeconds?: number;
  sampleRate?: number;
  baseFreqHz?: number;
  overtoneFreqHz?: number;
}): Uint8Array {
  const sampleRate = options?.sampleRate ?? 22050;
  const durationSeconds = Math.max(0.1, options?.durationSeconds ?? 0.45);
  const numSamples = Math.max(512, Math.floor(sampleRate * durationSeconds));
  const dataSize = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const baseFreq = options?.baseFreqHz ?? 520;
  const overtoneFreq = options?.overtoneFreqHz ?? 1040;
  for (let i = 0; i < numSamples; i++) {
    const tSec = i / sampleRate;
    const envelope = Math.exp(-tSec * 6.5);
    const wave =
      0.65 * Math.sin(2 * Math.PI * baseFreq * tSec) +
      0.35 * Math.sin(2 * Math.PI * overtoneFreq * tSec);
    const sample = Math.max(-32767, Math.min(32767, Math.round(wave * envelope * 22000)));
    view.setInt16(44 + i * 2, sample, true);
  }
  return new Uint8Array(buf);
}

interface BoxPartSpec {
  name: string;
  center: [number, number, number];
  size: [number, number, number];
  materialIndex: number;
}

interface MaterialSpec {
  name: string;
  baseColorFactor: [number, number, number, number];
  metallicFactor: number;
  roughnessFactor: number;
  emissiveFactor?: [number, number, number];
  externalTextureIndex?: number;
}

function buildBoxGeometryArrays(
  parts: BoxPartSpec[]
): {
  meshParts: Array<{
    name: string;
    materialIndex: number;
    positions: Float32Array;
    normals: Float32Array;
    uvs: Float32Array;
    indices: Uint16Array;
    min: [number, number, number];
    max: [number, number, number];
  }>;
} {
  // 24 vertices per box (4 per face) so normals and UVs are crisp
  const faceDefs: Array<{
    normal: [number, number, number];
    corners: Array<[number, number, number]>;
  }> = [
    {
      normal: [0, 0, 1],
      corners: [
        [-0.5, -0.5, 0.5],
        [0.5, -0.5, 0.5],
        [0.5, 0.5, 0.5],
        [-0.5, 0.5, 0.5],
      ],
    },
    {
      normal: [0, 0, -1],
      corners: [
        [0.5, -0.5, -0.5],
        [-0.5, -0.5, -0.5],
        [-0.5, 0.5, -0.5],
        [0.5, 0.5, -0.5],
      ],
    },
    {
      normal: [1, 0, 0],
      corners: [
        [0.5, -0.5, 0.5],
        [0.5, -0.5, -0.5],
        [0.5, 0.5, -0.5],
        [0.5, 0.5, 0.5],
      ],
    },
    {
      normal: [-1, 0, 0],
      corners: [
        [-0.5, -0.5, -0.5],
        [-0.5, -0.5, 0.5],
        [-0.5, 0.5, 0.5],
        [-0.5, 0.5, -0.5],
      ],
    },
    {
      normal: [0, 1, 0],
      corners: [
        [-0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        [0.5, 0.5, -0.5],
        [-0.5, 0.5, -0.5],
      ],
    },
    {
      normal: [0, -1, 0],
      corners: [
        [-0.5, -0.5, -0.5],
        [0.5, -0.5, -0.5],
        [0.5, -0.5, 0.5],
        [-0.5, -0.5, 0.5],
      ],
    },
  ];

  const meshParts = parts.map((part) => {
    const positions = new Float32Array(24 * 3);
    const normals = new Float32Array(24 * 3);
    const uvs = new Float32Array(24 * 2);
    const indices = new Uint16Array(36);
    const [cx, cy, cz] = part.center;
    const [sx, sy, sz] = part.size;

    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

    let v = 0;
    let idx = 0;
    for (const face of faceDefs) {
      const baseVertex = v;
      const faceUvs: Array<[number, number]> = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      for (let c = 0; c < 4; c++) {
        const px = cx + face.corners[c][0] * sx;
        const py = cy + face.corners[c][1] * sy;
        const pz = cz + face.corners[c][2] * sz;
        positions[v * 3] = px;
        positions[v * 3 + 1] = py;
        positions[v * 3 + 2] = pz;
        normals[v * 3] = face.normal[0];
        normals[v * 3 + 1] = face.normal[1];
        normals[v * 3 + 2] = face.normal[2];
        uvs[v * 2] = faceUvs[c][0];
        uvs[v * 2 + 1] = faceUvs[c][1];
        if (px < min[0]) min[0] = px;
        if (py < min[1]) min[1] = py;
        if (pz < min[2]) min[2] = pz;
        if (px > max[0]) max[0] = px;
        if (py > max[1]) max[1] = py;
        if (pz > max[2]) max[2] = pz;
        v++;
      }
      indices[idx++] = baseVertex;
      indices[idx++] = baseVertex + 1;
      indices[idx++] = baseVertex + 2;
      indices[idx++] = baseVertex;
      indices[idx++] = baseVertex + 2;
      indices[idx++] = baseVertex + 3;
    }

    return {
      name: part.name,
      materialIndex: part.materialIndex,
      positions,
      normals,
      uvs,
      indices,
      min,
      max,
    };
  });

  return { meshParts };
}

function getPartsAndMaterialsForVariant(
  variant: ProceduralGlbVariant,
  externalTextureUris: string[]
): { parts: BoxPartSpec[]; materials: MaterialSpec[] } {
  const texIdx = externalTextureUris.length > 0 ? 0 : undefined;

  if (variant === 'clockwork_sentinel') {
    return {
      materials: [
        {
          name: 'BrassChassis',
          baseColorFactor: [0.78, 0.56, 0.24, 1],
          metallicFactor: 0.78,
          roughnessFactor: 0.3,
          ...(texIdx !== undefined ? { externalTextureIndex: texIdx } : {}),
        },
        {
          name: 'SlateArmor',
          baseColorFactor: [0.22, 0.27, 0.35, 1],
          metallicFactor: 0.35,
          roughnessFactor: 0.55,
        },
        {
          name: 'AetherCore',
          baseColorFactor: [0.22, 0.74, 0.97, 1],
          metallicFactor: 0.1,
          roughnessFactor: 0.2,
          emissiveFactor: [0.15, 0.55, 0.85],
        },
      ],
      parts: [
        { name: 'SentinelTorso', center: [0, 1.15, 0], size: [0.9, 0.95, 0.6], materialIndex: 1 },
        { name: 'SentinelCore', center: [0, 1.18, 0.26], size: [0.28, 0.28, 0.16], materialIndex: 2 },
        { name: 'SentinelHead', center: [0, 1.82, 0], size: [0.46, 0.38, 0.42], materialIndex: 0 },
        { name: 'SentinelVisor', center: [0, 1.82, 0.2], size: [0.32, 0.12, 0.08], materialIndex: 2 },
        { name: 'SentinelPauldronL', center: [-0.66, 1.48, 0], size: [0.36, 0.34, 0.48], materialIndex: 0 },
        { name: 'SentinelPauldronR', center: [0.66, 1.48, 0], size: [0.36, 0.34, 0.48], materialIndex: 0 },
        { name: 'SentinelArmL', center: [-0.66, 0.96, 0.08], size: [0.24, 0.72, 0.28], materialIndex: 1 },
        { name: 'SentinelArmR', center: [0.66, 0.96, 0.08], size: [0.24, 0.72, 0.28], materialIndex: 1 },
        { name: 'SentinelLegL', center: [-0.26, 0.38, 0], size: [0.28, 0.76, 0.32], materialIndex: 0 },
        { name: 'SentinelLegR', center: [0.26, 0.38, 0], size: [0.28, 0.76, 0.32], materialIndex: 0 },
      ],
    };
  }

  if (variant === 'warden_kael') {
    return {
      materials: [
        {
          name: 'WardenCloak',
          baseColorFactor: [0.19, 0.29, 0.44, 1],
          metallicFactor: 0.12,
          roughnessFactor: 0.68,
          ...(texIdx !== undefined ? { externalTextureIndex: texIdx } : {}),
        },
        {
          name: 'WardenLeather',
          baseColorFactor: [0.45, 0.3, 0.2, 1],
          metallicFactor: 0.1,
          roughnessFactor: 0.72,
        },
        {
          name: 'WaystoneAccent',
          baseColorFactor: [0.96, 0.62, 0.04, 1],
          metallicFactor: 0.65,
          roughnessFactor: 0.3,
          emissiveFactor: [0.3, 0.18, 0.02],
        },
      ],
      parts: [
        { name: 'WardenLegs', center: [0, 0.42, 0], size: [0.48, 0.84, 0.32], materialIndex: 1 },
        { name: 'WardenTorso', center: [0, 1.14, 0], size: [0.58, 0.68, 0.36], materialIndex: 0 },
        { name: 'WardenCape', center: [0, 1.02, -0.2], size: [0.62, 0.96, 0.1], materialIndex: 0 },
        { name: 'WardenHead', center: [0, 1.68, 0], size: [0.34, 0.36, 0.34], materialIndex: 1 },
        { name: 'WardenHood', center: [0, 1.72, -0.04], size: [0.4, 0.4, 0.4], materialIndex: 0 },
        { name: 'WardenStaff', center: [0.44, 0.96, 0.12], size: [0.08, 1.75, 0.08], materialIndex: 1 },
        { name: 'WardenStaffLantern', center: [0.44, 1.88, 0.12], size: [0.16, 0.2, 0.16], materialIndex: 2 },
      ],
    };
  }

  if (variant === 'skyguard_cuirass') {
    return {
      materials: [
        {
          name: 'TemperedSteel',
          baseColorFactor: [0.56, 0.64, 0.74, 1],
          metallicFactor: 0.82,
          roughnessFactor: 0.28,
          ...(texIdx !== undefined ? { externalTextureIndex: texIdx } : {}),
        },
        {
          name: 'SilverFiligree',
          baseColorFactor: [0.85, 0.92, 0.98, 1],
          metallicFactor: 0.9,
          roughnessFactor: 0.18,
          emissiveFactor: [0.06, 0.2, 0.32],
        },
      ],
      parts: [
        { name: 'CuirassChest', center: [0, 0.7, 0], size: [0.68, 0.76, 0.42], materialIndex: 0 },
        { name: 'CuirassCrest', center: [0, 0.78, 0.22], size: [0.24, 0.32, 0.06], materialIndex: 1 },
        { name: 'CuirassCollar', center: [0, 1.12, 0], size: [0.42, 0.14, 0.34], materialIndex: 1 },
        { name: 'CuirassPauldronL', center: [-0.46, 0.94, 0], size: [0.28, 0.24, 0.38], materialIndex: 0 },
        { name: 'CuirassPauldronR', center: [0.46, 0.94, 0], size: [0.28, 0.24, 0.38], materialIndex: 0 },
      ],
    };
  }

  if (variant === 'iron_gate') {
    return {
      materials: [
        {
          name: 'WroughtIron',
          baseColorFactor: [0.24, 0.27, 0.32, 1],
          metallicFactor: 0.75,
          roughnessFactor: 0.42,
          ...(texIdx !== undefined ? { externalTextureIndex: texIdx } : {}),
        },
      ],
      parts: [
        { name: 'GateFrameL', center: [-0.75, 1.2, 0], size: [0.14, 2.4, 0.14], materialIndex: 0 },
        { name: 'GateFrameR', center: [0.75, 1.2, 0], size: [0.14, 2.4, 0.14], materialIndex: 0 },
        { name: 'GateCrossbarTop', center: [0, 2.3, 0], size: [1.6, 0.16, 0.14], materialIndex: 0 },
        { name: 'GateBar1', center: [-0.35, 1.15, 0], size: [0.08, 2.1, 0.08], materialIndex: 0 },
        { name: 'GateBar2', center: [0, 1.15, 0], size: [0.08, 2.1, 0.08], materialIndex: 0 },
        { name: 'GateBar3', center: [0.35, 1.15, 0], size: [0.08, 2.1, 0.08], materialIndex: 0 },
      ],
    };
  }

  if (variant === 'lancet_window') {
    return {
      materials: [
        {
          name: 'SlateMullion',
          baseColorFactor: [0.3, 0.35, 0.42, 1],
          metallicFactor: 0.3,
          roughnessFactor: 0.6,
        },
        {
          name: 'AstralGlass',
          baseColorFactor: [0.35, 0.78, 0.96, 0.85],
          metallicFactor: 0.1,
          roughnessFactor: 0.15,
          emissiveFactor: [0.08, 0.25, 0.4],
          ...(texIdx !== undefined ? { externalTextureIndex: texIdx } : {}),
        },
      ],
      parts: [
        { name: 'WindowFrameL', center: [-0.42, 0.9, 0], size: [0.1, 1.8, 0.14], materialIndex: 0 },
        { name: 'WindowFrameR', center: [0.42, 0.9, 0], size: [0.1, 1.8, 0.14], materialIndex: 0 },
        { name: 'WindowSill', center: [0, 0.05, 0], size: [0.94, 0.1, 0.18], materialIndex: 0 },
        { name: 'WindowPane', center: [0, 0.9, 0], size: [0.74, 1.65, 0.04], materialIndex: 1 },
      ],
    };
  }

  return {
    materials: [
      {
        name: 'StandardMaterial',
        baseColorFactor: [0.45, 0.54, 0.66, 1],
        metallicFactor: 0.4,
        roughnessFactor: 0.45,
        ...(texIdx !== undefined ? { externalTextureIndex: texIdx } : {}),
      },
    ],
    parts: [
      { name: 'PropBody', center: [0, 0.5, 0], size: [1.0, 1.0, 1.0], materialIndex: 0 },
    ],
  };
}

/**
 * Generates a valid, standards-compliant glTF 2.0 binary (.glb) container with real
 * meshes, normals, UV coordinates, indices, bounds, PBR materials, and optional external texture URIs.
 */
export function createProceduralGlbBytes(
  variant: ProceduralGlbVariant = 'generic_prop',
  options?: {
    externalTextureUris?: string[];
  }
): Uint8Array {
  const externalTextureUris = options?.externalTextureUris ?? [];
  const { parts, materials } = getPartsAndMaterialsForVariant(variant, externalTextureUris);
  const { meshParts } = buildBoxGeometryArrays(parts);

  // Calculate total BIN byte length cleanly (4-byte aligned per view)
  let totalBinBytes = 0;
  for (const part of meshParts) {
    totalBinBytes +=
      part.positions.byteLength +
      part.normals.byteLength +
      part.uvs.byteLength +
      part.indices.byteLength;
    const rem = part.indices.byteLength % 4;
    if (rem !== 0) totalBinBytes += 4 - rem;
  }

  const binBuffer = new ArrayBuffer(totalBinBytes);
  const binBytes = new Uint8Array(binBuffer);
  let binOffset = 0;

  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const meshes: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];

  for (let i = 0; i < meshParts.length; i++) {
    const part = meshParts[i];

    // POSITION
    const posOffset = binOffset;
    binBytes.set(new Uint8Array(part.positions.buffer, part.positions.byteOffset, part.positions.byteLength), binOffset);
    binOffset += part.positions.byteLength;
    const posViewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: posOffset,
      byteLength: part.positions.byteLength,
      target: 34962,
    });
    const posAccIdx = accessors.length;
    accessors.push({
      bufferView: posViewIdx,
      componentType: 5126,
      count: 24,
      type: 'VEC3',
      min: part.min,
      max: part.max,
    });

    // NORMAL
    const normOffset = binOffset;
    binBytes.set(new Uint8Array(part.normals.buffer, part.normals.byteOffset, part.normals.byteLength), binOffset);
    binOffset += part.normals.byteLength;
    const normViewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: normOffset,
      byteLength: part.normals.byteLength,
      target: 34962,
    });
    const normAccIdx = accessors.length;
    accessors.push({
      bufferView: normViewIdx,
      componentType: 5126,
      count: 24,
      type: 'VEC3',
    });

    // TEXCOORD_0
    const uvOffset = binOffset;
    binBytes.set(new Uint8Array(part.uvs.buffer, part.uvs.byteOffset, part.uvs.byteLength), binOffset);
    binOffset += part.uvs.byteLength;
    const uvViewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: uvOffset,
      byteLength: part.uvs.byteLength,
      target: 34962,
    });
    const uvAccIdx = accessors.length;
    accessors.push({
      bufferView: uvViewIdx,
      componentType: 5126,
      count: 24,
      type: 'VEC2',
    });

    // INDICES
    const idxOffset = binOffset;
    binBytes.set(new Uint8Array(part.indices.buffer, part.indices.byteOffset, part.indices.byteLength), binOffset);
    binOffset += part.indices.byteLength;
    const rem = part.indices.byteLength % 4;
    if (rem !== 0) binOffset += 4 - rem;
    const idxViewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: idxOffset,
      byteLength: part.indices.byteLength,
      target: 34963,
    });
    const idxAccIdx = accessors.length;
    accessors.push({
      bufferView: idxViewIdx,
      componentType: 5123,
      count: part.indices.length,
      type: 'SCALAR',
    });

    meshes.push({
      name: part.name,
      primitives: [
        {
          attributes: {
            POSITION: posAccIdx,
            NORMAL: normAccIdx,
            TEXCOORD_0: uvAccIdx,
          },
          indices: idxAccIdx,
          material: part.materialIndex,
        },
      ],
    });
    nodes.push({
      name: part.name,
      mesh: i,
    });
  }

  const gltfMaterials = materials.map((m) => ({
    name: m.name,
    pbrMetallicRoughness: {
      baseColorFactor: m.baseColorFactor,
      metallicFactor: m.metallicFactor,
      roughnessFactor: m.roughnessFactor,
      ...(m.externalTextureIndex !== undefined
        ? { baseColorTexture: { index: m.externalTextureIndex } }
        : {}),
    },
    ...(m.emissiveFactor ? { emissiveFactor: m.emissiveFactor } : {}),
  }));

  const images = externalTextureUris.map((uri) => ({ uri }));
  const textures = externalTextureUris.map((_, index) => ({ source: index }));

  const gltfDoc: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'WOA-Procedural-GLB-Exporter' },
    scene: 0,
    scenes: [{ name: `${variant}_scene`, nodes: nodes.map((_, idx) => idx) }],
    nodes,
    meshes,
    materials: gltfMaterials,
    ...(images.length > 0 ? { images, textures } : {}),
    buffers: [{ byteLength: totalBinBytes }],
    bufferViews,
    accessors,
  };

  const jsonBytesRaw = new TextEncoder().encode(JSON.stringify(gltfDoc));
  const jsonPad = (4 - (jsonBytesRaw.length % 4)) % 4;
  const jsonChunkLen = jsonBytesRaw.length + jsonPad;
  const binPad = (4 - (totalBinBytes % 4)) % 4;
  const binChunkLen = totalBinBytes + binPad;

  const totalLength = 12 + 8 + jsonChunkLen + 8 + binChunkLen;
  const out = new ArrayBuffer(totalLength);
  const outView = new DataView(out);
  const outBytes = new Uint8Array(out);

  outView.setUint32(0, GLB_MAGIC, true);
  outView.setUint32(4, GLB_VERSION, true);
  outView.setUint32(8, totalLength, true);

  outView.setUint32(12, jsonChunkLen, true);
  outView.setUint32(16, GLB_CHUNK_JSON, true);
  outBytes.set(jsonBytesRaw, 20);
  for (let p = 0; p < jsonPad; p++) {
    outBytes[20 + jsonBytesRaw.length + p] = 0x20; // space padding per GLB spec
  }

  const binHeaderOffset = 20 + jsonChunkLen;
  outView.setUint32(binHeaderOffset, binChunkLen, true);
  outView.setUint32(binHeaderOffset + 4, GLB_CHUNK_BIN, true);
  outBytes.set(binBytes, binHeaderOffset + 8);

  return outBytes;
}
