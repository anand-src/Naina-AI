import fs from 'node:fs';

export const MAX_GLB_FILE_BYTES = 64 * 1024 * 1024; // 64 MB cap for local desktop import
export const MAX_PNG_FILE_BYTES = 25 * 1024 * 1024; // 25 MB cap per 2D PNG layer
export const MAX_GLB_TRIANGLES = 500_000;

export interface GlbValidationSummary {
  ok: boolean;
  error?: string;
  fileBytes: number;
  meshCount: number;
  primitiveCount: number;
  triangles: number;
  textureCount: number;
  embeddedImageCount: number;
  boneCount: number;
  morphTargetCount: number;
  hasFullNainaRig: boolean;
  rigMode: 'full_naina_rig' | 'limited_fallback';
  clipNames: string[];
  morphNames: string[];
}

export interface PngValidationSummary {
  ok: boolean;
  error?: string;
  fileBytes: number;
  width: number;
  height: number;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/ktx2',
]);

function isUnsafeUri(uri: unknown): boolean {
  if (typeof uri !== 'string') return false;
  const trimmed = uri.trim().toLowerCase();
  if (!trimmed) return false;
  // Local .glb models must use embedded bufferViews (never external HTTP/HTTPS/file/relative URIs)
  return true;
}

function collectMorphTargetNames(mesh: Record<string, unknown>, gltfJson: Record<string, unknown>): string[] {
  const names = new Set<string>();
  const meshExtras = mesh.extras as Record<string, unknown> | undefined;
  if (Array.isArray(meshExtras?.targetNames)) {
    for (const item of meshExtras.targetNames) {
      if (typeof item === 'string' && item.trim()) names.add(item.trim());
    }
  }
  const primitives = Array.isArray(mesh.primitives) ? mesh.primitives : [];
  for (const prim of primitives) {
    if (!prim || typeof prim !== 'object') continue;
    const pObj = prim as Record<string, unknown>;
    const pExtras = pObj.extras as Record<string, unknown> | undefined;
    if (Array.isArray(pExtras?.targetNames)) {
      for (const item of pExtras.targetNames) {
        if (typeof item === 'string' && item.trim()) names.add(item.trim());
      }
    }
    const targets = Array.isArray(pObj.targets) ? pObj.targets : [];
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      if (target && typeof target === 'object') {
        const tName = (target as Record<string, unknown>).name;
        if (typeof tName === 'string' && tName.trim()) {
          names.add(tName.trim());
        }
      }
    }
  }
  const accessors = Array.isArray(gltfJson.accessors) ? gltfJson.accessors : [];
  if (names.size === 0 && primitives.length > 0 && accessors.length > 0) {
    // Some exporters put morph count on primitives[].targets without names; count them cleanly if unnamed
    let maxTargets = 0;
    for (const prim of primitives) {
      if (prim && typeof prim === 'object' && Array.isArray((prim as Record<string, unknown>).targets)) {
        maxTargets = Math.max(maxTargets, ((prim as Record<string, unknown>).targets as unknown[]).length);
      }
    }
    for (let i = 0; i < maxTargets; i++) {
      names.add(`target_${i}`);
    }
  }
  return Array.from(names);
}

/**
 * Inspect and strictly validate a binary GLB buffer before allowing local library activation.
 * Rejects malformed headers, external URIs, unembedded textures/buffers, or excessive geometry.
 */
export function validateGlbBuffer(buf: Buffer): GlbValidationSummary {
  const emptyFail = (error: string): GlbValidationSummary => ({
    ok: false,
    error,
    fileBytes: buf.length,
    meshCount: 0,
    primitiveCount: 0,
    triangles: 0,
    textureCount: 0,
    embeddedImageCount: 0,
    boneCount: 0,
    morphTargetCount: 0,
    hasFullNainaRig: false,
    rigMode: 'limited_fallback',
    clipNames: [],
    morphNames: [],
  });

  if (!Buffer.isBuffer(buf) || buf.length < 20) {
    return emptyFail('File is too small to be a valid binary GLB.');
  }
  if (buf.length > MAX_GLB_FILE_BYTES) {
    return emptyFail('GLB file exceeds the 64 MB local import limit.');
  }

  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLen = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) {
    return emptyFail('Invalid GLB header magic (expected binary glTF 2.0 .glb file).');
  }
  if (version !== 2) {
    return emptyFail(`Unsupported glTF version ${version} (expected version 2).`);
  }
  if (declaredLen !== buf.length) {
    return emptyFail('Corrupted GLB header length mismatch.');
  }

  let offset = 12;
  let jsonChunkBuf: Buffer | null = null;
  let binChunkLen = 0;

  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    offset += 8;
    if (offset + chunkLen > buf.length) {
      return emptyFail('Truncated GLB chunk.');
    }
    if (chunkType === 0x4e4f534a && jsonChunkBuf === null) {
      jsonChunkBuf = buf.subarray(offset, offset + chunkLen);
    } else if (chunkType === 0x004e4942) {
      binChunkLen += chunkLen;
    }
    offset += chunkLen;
  }

  if (!jsonChunkBuf) {
    return emptyFail('GLB file is missing its JSON metadata chunk.');
  }

  let gltf: Record<string, unknown>;
  try {
    gltf = JSON.parse(jsonChunkBuf.toString('utf8')) as Record<string, unknown>;
  } catch {
    return emptyFail('GLB JSON metadata is malformed.');
  }
  if (!gltf || typeof gltf !== 'object') {
    return emptyFail('GLB root metadata must be an object.');
  }

  // Reject any external URIs on buffers or images (prevents SSRF / external asset leaks)
  const buffers = Array.isArray(gltf.buffers) ? (gltf.buffers as Record<string, unknown>[]) : [];
  for (const b of buffers) {
    if (b && typeof b === 'object' && isUnsafeUri(b.uri)) {
      return emptyFail('Rejected GLB containing an external buffer URI; all geometry must be embedded inside the .glb.');
    }
  }
  if (buffers.length > 0 && binChunkLen === 0) {
    return emptyFail('GLB declares binary geometry buffers without an embedded BIN chunk.');
  }

  const bufferViews = Array.isArray(gltf.bufferViews)
    ? (gltf.bufferViews as Record<string, unknown>[])
    : [];
  const images = Array.isArray(gltf.images) ? (gltf.images as Record<string, unknown>[]) : [];
  let embeddedImageCount = 0;
  for (const img of images) {
    if (!img || typeof img !== 'object') continue;
    if (isUnsafeUri(img.uri)) {
      return emptyFail('Rejected GLB containing an external texture URI; all textures must be embedded inside the .glb.');
    }
    if (typeof img.bufferView !== 'number' || img.bufferView < 0 || img.bufferView >= bufferViews.length) {
      return emptyFail('GLB texture references an invalid or missing bufferView.');
    }
    if (typeof img.mimeType === 'string' && !ALLOWED_IMAGE_MIME_TYPES.has(img.mimeType.toLowerCase())) {
      return emptyFail(`Unsupported embedded GLB image mimeType: ${img.mimeType}`);
    }
    embeddedImageCount += 1;
  }

  const accessors = Array.isArray(gltf.accessors)
    ? (gltf.accessors as Record<string, unknown>[])
    : [];
  const meshes = Array.isArray(gltf.meshes) ? (gltf.meshes as Record<string, unknown>[]) : [];
  if (meshes.length === 0) {
    return emptyFail('GLB contains no 3D meshes.');
  }

  let primitiveCount = 0;
  let triangles = 0;
  const allMorphNames = new Set<string>();

  for (const mesh of meshes) {
    if (!mesh || typeof mesh !== 'object') continue;
    const primitives = Array.isArray(mesh.primitives)
      ? (mesh.primitives as Record<string, unknown>[])
      : [];
    for (const prim of primitives) {
      if (!prim || typeof prim !== 'object') continue;
      primitiveCount += 1;
      const attrs = (prim.attributes || {}) as Record<string, unknown>;
      const posIdx = typeof attrs.POSITION === 'number' ? attrs.POSITION : -1;
      const idxAcc = typeof prim.indices === 'number' ? prim.indices : -1;
      if (idxAcc >= 0 && idxAcc < accessors.length) {
        const count = Number(accessors[idxAcc]?.count ?? 0);
        if (Number.isFinite(count) && count > 0) {
          triangles += Math.floor(count / 3);
        }
      } else if (posIdx >= 0 && posIdx < accessors.length) {
        const count = Number(accessors[posIdx]?.count ?? 0);
        if (Number.isFinite(count) && count > 0) {
          triangles += Math.floor(count / 3);
        }
      }
    }
    for (const mName of collectMorphTargetNames(mesh, gltf)) {
      allMorphNames.add(mName);
    }
  }

  if (primitiveCount === 0 || triangles <= 0) {
    return emptyFail('GLB contains zero renderable triangles.');
  }
  if (triangles > MAX_GLB_TRIANGLES) {
    return emptyFail(`GLB triangle count (${triangles}) exceeds the ${MAX_GLB_TRIANGLES} limit.`);
  }

  const textures = Array.isArray(gltf.textures) ? gltf.textures : [];
  const skins = Array.isArray(gltf.skins) ? (gltf.skins as Record<string, unknown>[]) : [];
  const jointIndices = new Set<number>();
  for (const skin of skins) {
    if (skin && Array.isArray(skin.joints)) {
      for (const j of skin.joints) {
        if (typeof j === 'number') jointIndices.add(j);
      }
    }
  }

  const nodes = Array.isArray(gltf.nodes) ? (gltf.nodes as Record<string, unknown>[]) : [];
  const nodeNames = new Set(
    nodes
      .map((n) => (n && typeof n.name === 'string' ? n.name.trim() : ''))
      .filter(Boolean)
  );
  const hasLipMorph = allMorphNames.has('viseme_AA') || allMorphNames.has('jawOpen');
  const hasBlinkMorph = allMorphNames.has('eyeBlinkLeft') || allMorphNames.has('eyeBlinkRight');
  const hasHeadBone = nodeNames.has('Head');
  const hasFullNainaRig = hasLipMorph && hasBlinkMorph && hasHeadBone;

  const animations = Array.isArray(gltf.animations)
    ? (gltf.animations as Record<string, unknown>[])
    : [];
  const clipNames = animations
    .map((a) => (a && typeof a.name === 'string' ? a.name.trim() : ''))
    .filter(Boolean);

  return {
    ok: true,
    fileBytes: buf.length,
    meshCount: meshes.length,
    primitiveCount,
    triangles,
    textureCount: textures.length,
    embeddedImageCount,
    boneCount: jointIndices.size,
    morphTargetCount: allMorphNames.size,
    hasFullNainaRig,
    rigMode: hasFullNainaRig ? 'full_naina_rig' : 'limited_fallback',
    clipNames,
    morphNames: Array.from(allMorphNames),
  };
}

export function validateGlbFile(filePath: string): GlbValidationSummary {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error('Selected GLB path is not a regular file.');
  }
  if (stat.size > MAX_GLB_FILE_BYTES) {
    return validateGlbBuffer(Buffer.alloc(0)); // Size guard before loading >64MB
  }
  const buf = fs.readFileSync(filePath);
  return validateGlbBuffer(buf);
}

/**
 * Validate PNG signature, size limits, and IHDR image dimensions.
 */
export function validatePngBuffer(buf: Buffer): PngValidationSummary {
  if (!Buffer.isBuffer(buf) || buf.length < 24) {
    return { ok: false, error: 'File is too small to be a valid PNG image.', fileBytes: buf?.length ?? 0, width: 0, height: 0 };
  }
  if (buf.length > MAX_PNG_FILE_BYTES) {
    return { ok: false, error: 'PNG file exceeds the 25 MB per-layer limit.', fileBytes: buf.length, width: 0, height: 0 };
  }
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) {
    return { ok: false, error: 'Invalid PNG signature.', fileBytes: buf.length, width: 0, height: 0 };
  }
  const ihdrType = buf.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR') {
    return { ok: false, error: 'PNG file is missing IHDR header chunk.', fileBytes: buf.length, width: 0, height: 0 };
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width < 64 || height < 64 || width > 8192 || height > 8192) {
    return {
      ok: false,
      error: `PNG dimensions (${width}x${height}) must be between 64x64 and 8192x8192.`,
      fileBytes: buf.length,
      width,
      height,
    };
  }
  return { ok: true, fileBytes: buf.length, width, height };
}

export function validatePngFile(filePath: string): PngValidationSummary {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    return { ok: false, error: 'Selected PNG path is not a regular file.', fileBytes: 0, width: 0, height: 0 };
  }
  if (stat.size > MAX_PNG_FILE_BYTES) {
    return { ok: false, error: 'PNG file exceeds the 25 MB per-layer limit.', fileBytes: stat.size, width: 0, height: 0 };
  }
  const buf = fs.readFileSync(filePath);
  return validatePngBuffer(buf);
}
