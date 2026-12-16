'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const GeoTIFF = require('geotiff');
const geokeysToProj4 = require('geotiff-geokeys-to-proj4');
const proj4 = require('proj4');

const deflateAsync = promisify(zlib.deflate);

const TILE_SIZE = 256;
const WORLD_HALF_M = 20037508.342789244;
const GRID_STEPS = 16; // 17x17 reprojection control grid per 256x256 tile
const MAX_READ_DIM = 768;
const MAX_OPEN_HANDLES = 16;
const TILE_CACHE_VERSION = 'v2';

// Precompute CRC32 table for fast pure-Node PNG encoding
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaToPng(rgba, width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// PERF-BE-01: Async PNG deflate di libuv threadpool agar render tile tidak memblokir event loop
async function encodeRgbaToPngAsync(rgba, width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = await deflateAsync(raw, { level: 3 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const TRANSPARENT_TILE_PNG = encodeRgbaToPng(Buffer.alloc(4), 1, 1);

function sanitizePathSegment(value) {
  return String(value || 'unknown')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64) || 'unknown';
}

function getTagValue(image, name) {
  try {
    const fd = image?.fileDirectory;
    if (!fd) return undefined;
    if (typeof fd.getValue === 'function') return fd.getValue(name);
    return fd[name];
  } catch {
    return undefined;
  }
}

function isMaskIfd(image) {
  const subfile = Number(getTagValue(image, 'NewSubfileType') || 0);
  const photo = Number(getTagValue(image, 'PhotometricInterpretation') ?? -1);
  if ((subfile & 4) !== 0) return true; // Bit 2 = Transparency mask
  if (photo === 4) return true; // PhotometricInterpretation 4 = Transparency Mask
  return false;
}

function buildFallbackProj4FromGeoKeys(geoKeys, bbox) {
  const projCode = Number(geoKeys?.ProjectedCSTypeGeoKey || 0);
  const geoCode = Number(geoKeys?.GeographicTypeGeoKey || 0);

  if (projCode === 3857 || projCode === 900913 || projCode === 3785) {
    return {
      proj4Str:
        '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs',
      crsLabel: `EPSG:${projCode}`,
      convertParams: null,
    };
  }
  if (projCode >= 32601 && projCode <= 32660) {
    const zone = projCode - 32600;
    return {
      proj4Str: `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`,
      crsLabel: `EPSG:${projCode} (UTM ${zone}N)`,
      convertParams: null,
    };
  }
  if (projCode >= 32701 && projCode <= 32760) {
    const zone = projCode - 32700;
    return {
      proj4Str: `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs`,
      crsLabel: `EPSG:${projCode} (UTM ${zone}S)`,
      convertParams: null,
    };
  }
  if (geoCode === 4326) {
    return {
      proj4Str: '+proj=longlat +datum=WGS84 +no_defs',
      crsLabel: 'EPSG:4326 (WGS84)',
      convertParams: null,
    };
  }

  if (
    Array.isArray(bbox) &&
    bbox.length === 4 &&
    bbox[0] >= -180.5 &&
    bbox[2] <= 180.5 &&
    bbox[1] >= -90.5 &&
    bbox[3] <= 90.5
  ) {
    return {
      proj4Str: '+proj=longlat +datum=WGS84 +no_defs',
      crsLabel: 'EPSG:4326 (WGS84)',
      convertParams: null,
    };
  }

  return null;
}

function resolveProjection(image) {
  const geoKeys = image.getGeoKeys() || {};
  let bbox = null;
  try {
    bbox = image.getBoundingBox();
  } catch {
    bbox = null;
  }

  if (!bbox || bbox.length !== 4 || bbox.some((n) => typeof n !== 'number' || !Number.isFinite(n))) {
    throw new Error(
      'File TIFF tidak memiliki koordinat georeference (GeoTIFF). Pastikan file diekspor sebagai GeoTIFF dengan sistem koordinat.'
    );
  }

  let proj4Str = null;
  let crsLabel = null;
  let convertParams = null;

  try {
    const res = geokeysToProj4.toProj4(geoKeys);
    if (res && res.proj4 && typeof res.proj4 === 'string' && res.proj4.trim()) {
      proj4Str = res.proj4.trim();
      if (res.shouldConvertCoordinates && res.coordinatesConversionParameters) {
        convertParams = res.coordinatesConversionParameters;
      }
      const code = geoKeys.ProjectedCSTypeGeoKey || geoKeys.GeographicTypeGeoKey;
      crsLabel = code ? `EPSG:${code}` : proj4Str.slice(0, 48);
    }
  } catch {
    // fallback below
  }

  if (!proj4Str) {
    const fb = buildFallbackProj4FromGeoKeys(geoKeys, bbox);
    if (fb) {
      proj4Str = fb.proj4Str;
      crsLabel = fb.crsLabel;
      convertParams = fb.convertParams;
    }
  }

  if (!proj4Str) {
    throw new Error(
      'Proyeksi koordinat (CRS) pada GeoTIFF tidak dikenali. Gunakan WGS84 (EPSG:4326), Web Mercator (EPSG:3857), atau UTM (mis. EPSG:32750 / EPSG:32751).'
    );
  }

  let toWgs84;
  let fromMercator;
  try {
    toWgs84 = proj4(proj4Str, 'EPSG:4326');
    fromMercator = proj4('EPSG:3857', proj4Str);
  } catch (err) {
    const fb = buildFallbackProj4FromGeoKeys(geoKeys, bbox);
    if (!fb) {
      throw new Error(`Proyeksi GeoTIFF tidak didukung (${crsLabel || 'unknown'}): ${err.message}`);
    }
    proj4Str = fb.proj4Str;
    crsLabel = fb.crsLabel;
    convertParams = null;
    toWgs84 = proj4(proj4Str, 'EPSG:4326');
    fromMercator = proj4('EPSG:3857', proj4Str);
  }

  const nativeToProj = (x, y) => {
    if (!convertParams) return [x, y];
    const p = geokeysToProj4.convertCoordinates(x, y, convertParams);
    return [p.x, p.y];
  };

  const projToNative = (x, y) => {
    if (!convertParams) return [x, y];
    const scaleX = convertParams.x || 1;
    const scaleY = convertParams.y || 1;
    return [x / scaleX, y / scaleY];
  };

  const [minX, minY, maxX, maxY] = bbox;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;

  for (let iy = 0; iy <= 4; iy += 1) {
    for (let ix = 0; ix <= 4; ix += 1) {
      const nx = minX + ((maxX - minX) * ix) / 4;
      const ny = minY + ((maxY - minY) * iy) / 4;
      const [px, py] = nativeToProj(nx, ny);
      const [lon, lat] = toWgs84.forward([px, py]);
      if (Number.isFinite(lon) && Number.isFinite(lat)) {
        if (lon < west) west = lon;
        if (lon > east) east = lon;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
  }

  if (
    !Number.isFinite(west) ||
    !Number.isFinite(east) ||
    !Number.isFinite(south) ||
    !Number.isFinite(north) ||
    south < -90 ||
    north > 90 ||
    west < -180.5 ||
    east > 180.5
  ) {
    throw new Error('Koordinat GeoTIFF berada di luar batas geografis bumi (WGS84). Periksa ulang CRS file.');
  }

  const centerLatRad = (((south + north) / 2) * Math.PI) / 180;
  const widthMeters = Math.abs(east - west) * 111320 * Math.max(0.1, Math.cos(centerLatRad));
  const metersPerPixel = widthMeters / Math.max(1, image.getWidth());
  const rawMaxZoom = metersPerPixel > 0 ? Math.ceil(Math.log2(156543.03392 / metersPerPixel)) + 1 : 19;
  const maxZoom = Math.max(14, Math.min(22, rawMaxZoom));

  return {
    proj4Str,
    crsLabel: crsLabel || 'GeoTIFF',
    convertParams,
    nativeBbox: bbox,
    boundsWgs84: {
      south: Number(south.toFixed(7)),
      west: Number(west.toFixed(7)),
      north: Number(north.toFixed(7)),
      east: Number(east.toFixed(7)),
    },
    center: {
      lat: Number(((south + north) / 2).toFixed(7)),
      lng: Number(((west + east) / 2).toFixed(7)),
    },
    minZoom: 4,
    maxZoom,
    fromMercator,
    projToNative,
  };
}

function tileToMercatorBbox(z, x, y) {
  const n = Math.pow(2, z);
  const tileSpan = (2 * WORLD_HALF_M) / n;
  const minX = -WORLD_HALF_M + x * tileSpan;
  const maxX = minX + tileSpan;
  const maxY = WORLD_HALF_M - y * tileSpan;
  const minY = maxY - tileSpan;
  return [minX, minY, maxX, maxY];
}

class CustomMapEngine {
  constructor({
    tileCacheDir,
    maxCacheMb = 1024,
    maxCacheFiles = 25000,
    maxConcurrentRenders = 4,
    logger = null,
  }) {
    this.tileCacheDir = tileCacheDir;
    this.maxCacheBytes = Math.max(16, Number(maxCacheMb) || 1024) * 1024 * 1024;
    this.maxCacheFiles = Math.max(100, Number(maxCacheFiles) || 25000);
    // PERF-BE-01: Bounded concurrency semaphore agar burst pan/zoom tidak memblokir SSE heartbeat
    this.maxConcurrentRenders = Math.max(1, Math.min(16, Number(maxConcurrentRenders) || 4));
    this.activeRenders = 0;
    this.renderWaitQueue = [];
    this.logger = logger;
    fs.mkdirSync(this.tileCacheDir, { recursive: true });
    this.handles = new Map();
    this.inFlight = new Map();
    this.pruneInitTimer = null;
    this.pruneTimer = null;
    this.pruneRunning = false;
    this.lastPruneStats = null;
  }

  _acquireRenderSlot() {
    if (this.activeRenders < this.maxConcurrentRenders) {
      this.activeRenders += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.renderWaitQueue.push(resolve);
    });
  }

  _releaseRenderSlot() {
    const next = this.renderWaitQueue.shift();
    if (next) {
      next();
    } else {
      this.activeRenders = Math.max(0, this.activeRenders - 1);
    }
  }

  async inspectGeoTiff(filePath) {
    const tiff = await GeoTIFF.fromFile(filePath);
    try {
      const imageCount = await tiff.getImageCount();
      if (imageCount < 1) {
        throw new Error('File TIFF kosong (tidak memiliki image).');
      }
      const primary = await tiff.getImage(0);
      const proj = resolveProjection(primary);
      const width = primary.getWidth();
      const height = primary.getHeight();
      const samplesPerPixel = primary.getSamplesPerPixel();
      const bitsPerSample = primary.getBitsPerSample();
      const nodata = primary.getGDALNoData();

      let overviewCount = 0;
      for (let i = 1; i < imageCount; i += 1) {
        try {
          const ov = await tiff.getImage(i);
          if (!isMaskIfd(ov) && ov.getSamplesPerPixel() === samplesPerPixel) {
            overviewCount += 1;
          }
        } catch {
          // ignore malformed overview
        }
      }

      const stat = fs.statSync(filePath);
      return {
        width,
        height,
        fileSize: stat.size,
        samplesPerPixel,
        bitsPerSample: Array.isArray(bitsPerSample) ? bitsPerSample[0] : Number(bitsPerSample || 8),
        isTiled: Boolean(primary.isTiled),
        overviewCount,
        nodata: nodata !== null && nodata !== undefined && Number.isFinite(Number(nodata)) ? Number(nodata) : null,
        crs: proj.crsLabel,
        proj4: proj.proj4Str,
        nativeBbox: proj.nativeBbox,
        bounds: proj.boundsWgs84,
        center: proj.center,
        minZoom: proj.minZoom,
        maxZoom: proj.maxZoom,
      };
    } finally {
      try {
        await tiff.close();
      } catch {
        // ignore
      }
    }
  }

  async _getHandle(mapRecord) {
    const existing = this.handles.get(mapRecord.id);
    if (existing) {
      existing.lastUsedAt = Date.now();
      return existing;
    }

    if (!fs.existsSync(mapRecord.filePath)) {
      throw new Error('File GeoTIFF tidak ditemukan di server');
    }

    if (this.handles.size >= MAX_OPEN_HANDLES) {
      let oldestKey = null;
      let oldestTs = Infinity;
      for (const [k, h] of this.handles.entries()) {
        if (h.lastUsedAt < oldestTs) {
          oldestTs = h.lastUsedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        const old = this.handles.get(oldestKey);
        this.handles.delete(oldestKey);
        old?.tiff?.close?.().catch?.(() => {});
      }
    }

    const tiff = await GeoTIFF.fromFile(mapRecord.filePath);
    const imageCount = await tiff.getImageCount();
    const primary = await tiff.getImage(0);
    const proj = resolveProjection(primary);
    const primarySamples = primary.getSamplesPerPixel();
    const primaryPhoto = Number(getTagValue(primary, 'PhotometricInterpretation') ?? 2);
    const primaryBbox = proj.nativeBbox;
    const primaryW = primary.getWidth();
    const primaryH = primary.getHeight();
    const primaryRes = primary.getResolution();
    const nodataRaw = primary.getGDALNoData();
    const nodata =
      nodataRaw !== null && nodataRaw !== undefined && Number.isFinite(Number(nodataRaw))
        ? Number(nodataRaw)
        : null;
    const bitsArr = primary.getBitsPerSample();
    const bitsPerSample = Array.isArray(bitsArr) ? bitsArr[0] : Number(bitsArr || 8);

    // Gunakan readRGB untuk YCbCr (6), CMYK (5), Palette (3), Lab (8/9/10), atau 3-band RGB
    // agar warna JPEG-compressed COG (YCbCr) terkonversi sempurna ke RGB!
    const useReadRGB =
      primaryPhoto === 6 ||
      primaryPhoto === 5 ||
      primaryPhoto === 3 ||
      primaryPhoto === 8 ||
      primaryPhoto === 9 ||
      primaryPhoto === 10 ||
      (primaryPhoto === 2 && primarySamples === 3 && bitsPerSample === 8);

    const flipY = primaryRes ? primaryRes[1] < 0 : true;
    const colorLevels = [
      {
        index: 0,
        image: primary,
        maskImage: null,
        width: primaryW,
        height: primaryH,
        resX: Math.abs((primaryBbox[2] - primaryBbox[0]) / primaryW),
        resY: Math.abs((primaryBbox[3] - primaryBbox[1]) / primaryH),
        flipY,
      },
    ];
    const maskByDim = new Map(); // "WxH" -> maskImage

    for (let i = 1; i < imageCount; i += 1) {
      try {
        const ov = await tiff.getImage(i);
        const w = ov.getWidth();
        const h = ov.getHeight();
        if (w < 16 || h < 16) continue;

        if (isMaskIfd(ov)) {
          const dimKey = `${w}x${h}`;
          if (!maskByDim.has(dimKey)) maskByDim.set(dimKey, ov);
          continue;
        }

        if (ov.getSamplesPerPixel() !== primarySamples) continue;
        colorLevels.push({
          index: i,
          image: ov,
          maskImage: null,
          width: w,
          height: h,
          resX: Math.abs((primaryBbox[2] - primaryBbox[0]) / w),
          resY: Math.abs((primaryBbox[3] - primaryBbox[1]) / h),
          flipY,
        });
      } catch {
        // skip unreadable overview
      }
    }

    // Pasangkan setiap level RGB dengan 1-bit Transparency Mask IFD berdimensi sama
    for (const lvl of colorLevels) {
      const exact = maskByDim.get(`${lvl.width}x${lvl.height}`);
      if (exact) {
        lvl.maskImage = exact;
      }
    }

    // Urutkan dari resolusi paling kasar (overview terkecil) ke paling halus (index 0)
    colorLevels.sort((a, b) => b.resX - a.resX);

    const handle = {
      mapId: mapRecord.id,
      tiff,
      proj,
      bbox: primaryBbox,
      samplesPerPixel: primarySamples,
      bitsPerSample,
      nodata,
      useReadRGB,
      levels: colorLevels,
      lastUsedAt: Date.now(),
    };

    this.handles.set(mapRecord.id, handle);
    return handle;
  }

  getTileCachePath(userId, mapId, z, x, y) {
    return path.join(
      this.tileCacheDir,
      TILE_CACHE_VERSION,
      sanitizePathSegment(userId),
      sanitizePathSegment(mapId),
      String(z),
      String(x),
      `${y}.png`
    );
  }

  async renderTile(mapRecord, z, x, y) {
    const cachePath = this.getTileCachePath(mapRecord.userId, mapRecord.id, z, x, y);
    try {
      return await fsp.readFile(cachePath);
    } catch {
      // cache miss
    }

    const inflightKey = `${mapRecord.id}:${z}:${x}:${y}`;
    if (this.inFlight.has(inflightKey)) {
      return this.inFlight.get(inflightKey);
    }

    const job = (async () => {
      await this._acquireRenderSlot();
      try {
        return await this._computeTile(mapRecord, z, x, y, cachePath);
      } finally {
        this._releaseRenderSlot();
      }
    })().finally(() => {
      this.inFlight.delete(inflightKey);
    });
    this.inFlight.set(inflightKey, job);
    return job;
  }

  async _computeTile(mapRecord, z, x, y, cachePath) {
    const handle = await this._getHandle(mapRecord);
    const { proj, bbox, levels, samplesPerPixel, bitsPerSample, nodata, useReadRGB } = handle;
    const [geoMinX, geoMinY, geoMaxX, geoMaxY] = bbox;

    const [mMinX, mMinY, mMaxX, mMaxY] = tileToMercatorBbox(z, x, y);
    const mSpanX = mMaxX - mMinX;
    const mSpanY = mMaxY - mMinY;

    // 1. Proyeksi control grid 17x17 dari Web Mercator -> Source CRS
    const gridN = GRID_STEPS + 1;
    const gridX = new Float64Array(gridN * gridN);
    const gridY = new Float64Array(gridN * gridN);

    let sMinX = Infinity;
    let sMaxX = -Infinity;
    let sMinY = Infinity;
    let sMaxY = -Infinity;

    for (let gy = 0; gy < gridN; gy += 1) {
      const my = mMaxY - (gy / GRID_STEPS) * mSpanY;
      for (let gx = 0; gx < gridN; gx += 1) {
        const mx = mMinX + (gx / GRID_STEPS) * mSpanX;
        const [px, py] = proj.fromMercator.forward([mx, my]);
        const [nx, ny] = proj.projToNative(px, py);
        const idx = gy * gridN + gx;
        gridX[idx] = nx;
        gridY[idx] = ny;
        if (nx < sMinX) sMinX = nx;
        if (nx > sMaxX) sMaxX = nx;
        if (ny < sMinY) sMinY = ny;
        if (ny > sMaxY) sMaxY = ny;
      }
    }

    // 2. Cek irisan dengan GeoTIFF bounds
    if (sMaxX <= geoMinX || sMinX >= geoMaxX || sMaxY <= geoMinY || sMinY >= geoMaxY) {
      return null;
    }

    const clipMinX = Math.max(sMinX, geoMinX);
    const clipMaxX = Math.min(sMaxX, geoMaxX);
    const clipMinY = Math.max(sMinY, geoMinY);
    const clipMaxY = Math.min(sMaxY, geoMaxY);

    // 3. Pilih level overview pyramid yang paling tajam (minimal setara atau lebih halus dari resolusi tile!)
    const reqResX = (sMaxX - sMinX) / TILE_SIZE;
    let level = levels[levels.length - 1]; // default resolusi paling halus
    for (let i = 0; i < levels.length; i += 1) {
      if (levels[i].resX <= reqResX * 0.9) {
        level = levels[i];
        break;
      }
    }

    // 4. Hitung window pixel pada level overview terpilih (+2px padding untuk bilinear sampling tepi)
    const spanGeoX = geoMaxX - geoMinX;
    const spanGeoY = geoMaxY - geoMinY;

    const rawCol0 = Math.floor(((clipMinX - geoMinX) / spanGeoX) * level.width) - 2;
    const rawCol1 = Math.ceil(((clipMaxX - geoMinX) / spanGeoX) * level.width) + 2;

    let rawRow0;
    let rawRow1;
    if (level.flipY) {
      rawRow0 = Math.floor(((geoMaxY - clipMaxY) / spanGeoY) * level.height) - 2;
      rawRow1 = Math.ceil(((geoMaxY - clipMinY) / spanGeoY) * level.height) + 2;
    } else {
      rawRow0 = Math.floor(((clipMinY - geoMinY) / spanGeoY) * level.height) - 2;
      rawRow1 = Math.ceil(((clipMaxY - geoMinY) / spanGeoY) * level.height) + 2;
    }

    const col0 = Math.max(0, Math.min(level.width - 1, rawCol0));
    const col1 = Math.max(col0 + 1, Math.min(level.width, rawCol1));
    const row0 = Math.max(0, Math.min(level.height - 1, rawRow0));
    const row1 = Math.max(row0 + 1, Math.min(level.height, rawRow1));

    const winW = col1 - col0;
    const winH = row1 - row0;
    if (winW <= 0 || winH <= 0) return null;

    const readW = Math.min(winW, MAX_READ_DIM);
    const readH = Math.min(winH, MAX_READ_DIM);
    const scaleReadX = readW / winW;
    const scaleReadY = readH / winH;

    const readOpts = {
      window: [col0, row0, col1, row1],
      width: readW,
      height: readH,
      interleave: true,
    };

    // Baca raster warna (dengan konversi YCbCr/CMYK -> RGB via readRGB) + 1-bit Transparency Mask paralel
    const colorPromise = useReadRGB
      ? level.image.readRGB({ ...readOpts, enableAlpha: false })
      : level.image.readRasters(readOpts);
    const maskPromise = level.maskImage
      ? level.maskImage.readRasters(readOpts).catch(() => null)
      : Promise.resolve(null);

    const [raster, maskRaster] = await Promise.all([colorPromise, maskPromise]);

    const effectiveSamples = useReadRGB ? 3 : samplesPerPixel;
    const is16Bit = !useReadRGB && bitsPerSample === 16;
    const hasEmbeddedAlpha = !useReadRGB && (samplesPerPixel >= 4 || samplesPerPixel === 2);
    const isGray = !useReadRGB && samplesPerPixel <= 2;

    // 5. Resample bilinear ke buffer RGBA 256x256 (tajam, bebas bergerigi, collar 100% transparan)
    const out = Buffer.alloc(TILE_SIZE * TILE_SIZE * 4);
    const cellSpan = TILE_SIZE / GRID_STEPS; // 16px
    const invSpanGeoX = level.width / spanGeoX;
    const invSpanGeoY = level.height / spanGeoY;

    const samplePixel = (ix, iy) => {
      const mIdx = iy * readW + ix;
      if (maskRaster && maskRaster[mIdx] === 0) {
        return null;
      }
      const srcIdx = mIdx * effectiveSamples;
      let r;
      let g;
      let b;
      let a = 255;

      if (isGray) {
        const v = raster[srcIdx];
        if (nodata !== null && v === nodata) return null;
        const v8 = is16Bit ? v >> 8 : v;
        r = v8;
        g = v8;
        b = v8;
        if (hasEmbeddedAlpha) {
          const av = raster[srcIdx + 1];
          a = is16Bit ? av >> 8 : av;
        }
      } else {
        const rv = raster[srcIdx];
        const gv = raster[srcIdx + 1];
        const bv = raster[srcIdx + 2];
        if (nodata !== null && rv === nodata && gv === nodata && bv === nodata) {
          return null;
        }
        r = is16Bit ? rv >> 8 : rv;
        g = is16Bit ? gv >> 8 : gv;
        b = is16Bit ? bv >> 8 : bv;
        if (hasEmbeddedAlpha) {
          const av = raster[srcIdx + 3];
          a = is16Bit ? av >> 8 : av;
        }
      }
      if (a <= 0) return null;
      return [r, g, b, a];
    };

    let hasOpaquePixel = false;

    for (let py = 0; py < TILE_SIZE; py += 1) {
      const fy = (py + 0.5) / cellSpan;
      const gy0 = Math.min(GRID_STEPS - 1, Math.floor(fy));
      const gy1 = gy0 + 1;
      const ty = fy - gy0;
      const rowOff0 = gy0 * gridN;
      const rowOff1 = gy1 * gridN;

      for (let px = 0; px < TILE_SIZE; px += 1) {
        const fx = (px + 0.5) / cellSpan;
        const gx0 = Math.min(GRID_STEPS - 1, Math.floor(fx));
        const gx1 = gx0 + 1;
        const tx = fx - gx0;

        const i00 = rowOff0 + gx0;
        const i10 = rowOff0 + gx1;
        const i01 = rowOff1 + gx0;
        const i11 = rowOff1 + gx1;

        const sxTop = gridX[i00] + (gridX[i10] - gridX[i00]) * tx;
        const sxBot = gridX[i01] + (gridX[i11] - gridX[i01]) * tx;
        const srcX = sxTop + (sxBot - sxTop) * ty;

        const syTop = gridY[i00] + (gridY[i10] - gridY[i00]) * tx;
        const syBot = gridY[i01] + (gridY[i11] - gridY[i01]) * tx;
        const srcY = syTop + (syBot - syTop) * ty;

        if (srcX < geoMinX || srcX > geoMaxX || srcY < geoMinY || srcY > geoMaxY) {
          continue;
        }

        const fCol = (srcX - geoMinX) * invSpanGeoX;
        const fRow = level.flipY
          ? (geoMaxY - srcY) * invSpanGeoY
          : (srcY - geoMinY) * invSpanGeoY;

        // Koordinat float dalam buffer yang dibaca (pusat piksel = index + 0.5)
        const rColF = (fCol - col0) * scaleReadX - 0.5;
        const rRowF = (fRow - row0) * scaleReadY - 0.5;

        const x0 = Math.floor(rColF);
        const y0 = Math.floor(rRowF);
        const x1 = x0 + 1;
        const y1 = y0 + 1;

        if (x1 < 0 || x0 >= readW || y1 < 0 || y0 >= readH) {
          continue;
        }

        const wx = Math.max(0, Math.min(1, rColF - x0));
        const wy = Math.max(0, Math.min(1, rRowF - y0));

        const cx0 = Math.max(0, Math.min(readW - 1, x0));
        const cx1 = Math.max(0, Math.min(readW - 1, x1));
        const cy0 = Math.max(0, Math.min(readH - 1, y0));
        const cy1 = Math.max(0, Math.min(readH - 1, y1));

        const p00 = samplePixel(cx0, cy0);
        const p10 = samplePixel(cx1, cy0);
        const p01 = samplePixel(cx0, cy1);
        const p11 = samplePixel(cx1, cy1);

        // Hanya blend piksel valid (menghindari border hitam di tepi mask!)
        const w00 = p00 ? (1 - wx) * (1 - wy) : 0;
        const w10 = p10 ? wx * (1 - wy) : 0;
        const w01 = p01 ? (1 - wx) * wy : 0;
        const w11 = p11 ? wx * wy : 0;
        const wSum = w00 + w10 + w01 + w11;

        if (wSum <= 0.25) continue;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let aSum = 0;

        if (w00 > 0) {
          rSum += p00[0] * w00;
          gSum += p00[1] * w00;
          bSum += p00[2] * w00;
          aSum += p00[3] * w00;
        }
        if (w10 > 0) {
          rSum += p10[0] * w10;
          gSum += p10[1] * w10;
          bSum += p10[2] * w10;
          aSum += p10[3] * w10;
        }
        if (w01 > 0) {
          rSum += p01[0] * w01;
          gSum += p01[1] * w01;
          bSum += p01[2] * w01;
          aSum += p01[3] * w01;
        }
        if (w11 > 0) {
          rSum += p11[0] * w11;
          gSum += p11[1] * w11;
          bSum += p11[2] * w11;
          aSum += p11[3] * w11;
        }

        const outIdx = (py * TILE_SIZE + px) * 4;
        out[outIdx] = Math.round(rSum / wSum);
        out[outIdx + 1] = Math.round(gSum / wSum);
        out[outIdx + 2] = Math.round(bSum / wSum);
        // Anti-aliased alpha di tepi polygon mask
        out[outIdx + 3] = Math.min(255, Math.round(aSum));
        hasOpaquePixel = true;
      }
    }

    if (!hasOpaquePixel) {
      return null;
    }

    const png = await encodeRgbaToPngAsync(out, TILE_SIZE, TILE_SIZE);

    try {
      await fsp.mkdir(path.dirname(cachePath), { recursive: true });
      const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(tmpPath, png);
      await fsp.rename(tmpPath, cachePath);
    } catch {
      // ignore cache write race
    }

    return png;
  }

  async invalidateMap(userId, mapId) {
    const h = this.handles.get(mapId);
    if (h) {
      this.handles.delete(mapId);
      try {
        await h.tiff.close();
      } catch {
        // ignore
      }
    }
    const dir = path.join(
      this.tileCacheDir,
      TILE_CACHE_VERSION,
      sanitizePathSegment(userId),
      sanitizePathSegment(mapId)
    );
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  pruneTileCache() {
    const started = Date.now();
    const versionRoot = path.join(this.tileCacheDir, TILE_CACHE_VERSION);
    if (!fs.existsSync(versionRoot)) {
      this.lastPruneStats = {
        at: new Date().toISOString(),
        scannedFiles: 0,
        deletedFiles: 0,
        freedBytes: 0,
        remainingFiles: 0,
        remainingBytes: 0,
        durationMs: Date.now() - started,
      };
      return this.lastPruneStats;
    }

    const files = [];
    let totalBytes = 0;

    const walk = (dirPath) => {
      let entries;
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name.endsWith('.png')) {
          try {
            const st = fs.statSync(full);
            totalBytes += st.size;
            files.push({
              filePath: full,
              size: st.size,
              touchMs: Math.max(st.atimeMs || 0, st.mtimeMs || 0),
            });
          } catch {
            // file may have been deleted concurrently
          }
        }
      }
    };

    walk(versionRoot);

    let deletedFiles = 0;
    let freedBytes = 0;
    let remainingFiles = files.length;
    let remainingBytes = totalBytes;

    if (totalBytes > this.maxCacheBytes || files.length > this.maxCacheFiles) {
      // Pangkas hingga 90% kuota agar tidak langsung mentok lagi di render berikutnya
      const targetBytes = Math.floor(this.maxCacheBytes * 0.9);
      const targetFiles = Math.floor(this.maxCacheFiles * 0.9);
      files.sort((a, b) => a.touchMs - b.touchMs);

      for (const f of files) {
        if (remainingBytes <= targetBytes && remainingFiles <= targetFiles) break;
        try {
          fs.unlinkSync(f.filePath);
          deletedFiles += 1;
          freedBytes += f.size;
          remainingFiles -= 1;
          remainingBytes -= f.size;
        } catch {
          // ignore race
        }
      }

      // Bersihkan direktori kosong bottom-up
      const removeEmptyDirs = (dirPath) => {
        let entries;
        try {
          entries = fs.readdirSync(dirPath, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          if (entry.isDirectory()) {
            removeEmptyDirs(path.join(dirPath, entry.name));
          }
        }
        if (dirPath !== versionRoot) {
          try {
            if (fs.readdirSync(dirPath).length === 0) {
              fs.rmdirSync(dirPath);
            }
          } catch {
            // ignore
          }
        }
      };
      removeEmptyDirs(versionRoot);
    }

    this.lastPruneStats = {
      at: new Date().toISOString(),
      scannedFiles: files.length,
      deletedFiles,
      freedBytes,
      remainingFiles,
      remainingBytes,
      durationMs: Date.now() - started,
    };

    if (deletedFiles > 0) {
      if (this.logger) {
        this.logger.info('Custom map tile cache pruned', {
          deletedFiles,
          freedMb: Number((freedBytes / 1048576).toFixed(2)),
          remainingFiles,
          remainingMb: Number((remainingBytes / 1048576).toFixed(2)),
        });
      }
    }

    return this.lastPruneStats;
  }

  // PERF-BE-01: Pruning tile cache non-blocking (fs.promises) untuk jadwal background produksi
  async pruneTileCacheAsync() {
    if (this.pruneRunning) return this.lastPruneStats;
    this.pruneRunning = true;
    const started = Date.now();
    const versionRoot = path.join(this.tileCacheDir, TILE_CACHE_VERSION);
    try {
      try {
        await fsp.access(versionRoot);
      } catch {
        this.lastPruneStats = {
          at: new Date().toISOString(),
          scannedFiles: 0,
          deletedFiles: 0,
          freedBytes: 0,
          remainingFiles: 0,
          remainingBytes: 0,
          durationMs: Date.now() - started,
        };
        return this.lastPruneStats;
      }

      const files = [];
      let totalBytes = 0;
      const walk = async (dirPath) => {
        let entries;
        try {
          entries = await fsp.readdir(dirPath, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const full = path.join(dirPath, entry.name);
          if (entry.isDirectory()) {
            await walk(full);
          } else if (entry.isFile() && entry.name.endsWith('.png')) {
            try {
              const st = await fsp.stat(full);
              totalBytes += st.size;
              files.push({
                filePath: full,
                size: st.size,
                touchMs: Math.max(st.atimeMs || 0, st.mtimeMs || 0),
              });
            } catch {}
          }
        }
      };

      await walk(versionRoot);

      let deletedFiles = 0;
      let freedBytes = 0;
      let remainingFiles = files.length;
      let remainingBytes = totalBytes;

      if (totalBytes > this.maxCacheBytes || files.length > this.maxCacheFiles) {
        const targetBytes = Math.floor(this.maxCacheBytes * 0.9);
        const targetFiles = Math.floor(this.maxCacheFiles * 0.9);
        files.sort((a, b) => a.touchMs - b.touchMs);

        for (const f of files) {
          if (remainingBytes <= targetBytes && remainingFiles <= targetFiles) break;
          try {
            await fsp.unlink(f.filePath);
            deletedFiles += 1;
            freedBytes += f.size;
            remainingFiles -= 1;
            remainingBytes -= f.size;
          } catch {}
        }

        const removeEmptyDirs = async (dirPath) => {
          let entries;
          try {
            entries = await fsp.readdir(dirPath, { withFileTypes: true });
          } catch {
            return;
          }
          for (const entry of entries) {
            if (entry.isDirectory()) {
              await removeEmptyDirs(path.join(dirPath, entry.name));
            }
          }
          if (dirPath !== versionRoot) {
            try {
              const rest = await fsp.readdir(dirPath);
              if (rest.length === 0) await fsp.rmdir(dirPath);
            } catch {}
          }
        };
        await removeEmptyDirs(versionRoot);
      }

      this.lastPruneStats = {
        at: new Date().toISOString(),
        scannedFiles: files.length,
        deletedFiles,
        freedBytes,
        remainingFiles,
        remainingBytes,
        durationMs: Date.now() - started,
      };
      if (deletedFiles > 0 && this.logger) {
        this.logger.info('Custom map tile cache pruned (async)', {
          deletedFiles,
          freedMb: Number((freedBytes / 1048576).toFixed(2)),
          remainingFiles,
          remainingMb: Number((remainingBytes / 1048576).toFixed(2)),
        });
      }
      return this.lastPruneStats;
    } finally {
      this.pruneRunning = false;
    }
  }

  startCachePruner(intervalMs = 30 * 60 * 1000) {
    if (this.pruneTimer || this.pruneInitTimer) return;
    this.pruneInitTimer = setTimeout(() => {
      this.pruneInitTimer = null;
      this.pruneTileCacheAsync().catch((err) => {
        if (this.logger) this.logger.warn('Tile cache initial prune failed', { err });
      });
    }, 15000);
    if (this.pruneInitTimer.unref) this.pruneInitTimer.unref();

    this.pruneTimer = setInterval(() => {
      this.pruneTileCacheAsync().catch((err) => {
        if (this.logger) this.logger.warn('Tile cache periodic prune failed', { err });
      });
    }, Math.max(60000, intervalMs));
    if (this.pruneTimer.unref) this.pruneTimer.unref();
  }

  stopCachePruner() {
    if (this.pruneInitTimer) {
      clearTimeout(this.pruneInitTimer);
      this.pruneInitTimer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
  }

  getStats() {
    return {
      openHandles: this.handles.size,
      inFlightTiles: this.inFlight.size,
      activeRenders: this.activeRenders,
      queuedRenders: this.renderWaitQueue.length,
      maxConcurrentRenders: this.maxConcurrentRenders,
      maxCacheMb: Math.round(this.maxCacheBytes / 1048576),
      maxCacheFiles: this.maxCacheFiles,
      lastPrune: this.lastPruneStats,
    };
  }

  async closeAll() {
    this.stopCachePruner();
    const list = Array.from(this.handles.values());
    this.handles.clear();
    for (const h of list) {
      try {
        await h.tiff.close();
      } catch {
        // ignore
      }
    }
  }
}

module.exports = {
  CustomMapEngine,
  TRANSPARENT_TILE_PNG,
  TILE_CACHE_VERSION,
  sanitizePathSegment,
};
