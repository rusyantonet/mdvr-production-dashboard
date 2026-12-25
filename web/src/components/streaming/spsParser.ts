/**
 * Lightweight Annex-B SPS parser (HEVC / H.265 & AVC / H.264) untuk mengekstrak
 * dimensi video aktual (width × height) sebelum VideoDecoder.configure().
 *
 * Penting bagi Microsoft Edge / Windows D3D11 WebCodecs: bila codedWidth/codedHeight
 * tidak dikirim ke VideoDecoder.configure(), Edge memaksa default 1280×720 yang
 * menyebabkan stream 1920×1080 (MDVR 300 HD) terpotong ke sudut kiri-atas 1280×720
 * dan stream 352×240 (SD) melaporkan displayWidth 1280×720.
 */

export interface VideoDimensions {
  width: number;
  height: number;
  codec: 'hevc' | 'h264';
}

class BitReader {
  private readonly bytes: Uint8Array;
  private bitPos = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get bitsRemaining(): number {
    return this.bytes.length * 8 - this.bitPos;
  }

  readBits(n: number): number {
    if (n <= 0) return 0;
    if (this.bitPos + n > this.bytes.length * 8) {
      throw new RangeError('SPS_EOF');
    }
    let val = 0;
    for (let i = 0; i < n; i += 1) {
      const byteIdx = this.bitPos >> 3;
      const bitIdx = 7 - (this.bitPos & 7);
      val = val * 2 + ((this.bytes[byteIdx] >> bitIdx) & 1);
      this.bitPos += 1;
    }
    return val;
  }

  skipBits(n: number): void {
    if (this.bitPos + n > this.bytes.length * 8) {
      throw new RangeError('SPS_EOF');
    }
    this.bitPos += n;
  }

  readUE(): number {
    let leadingZeros = 0;
    while (this.readBits(1) === 0) {
      leadingZeros += 1;
      if (leadingZeros > 31) throw new RangeError('SPS_UE_OVERFLOW');
    }
    if (leadingZeros === 0) return 0;
    return (1 << leadingZeros) - 1 + this.readBits(leadingZeros);
  }

  readSE(): number {
    const codeNum = this.readUE();
    return codeNum % 2 === 0 ? -(codeNum / 2) : (codeNum + 1) / 2;
  }
}

function removeEmulationPreventionBytes(nal: Uint8Array): Uint8Array {
  const out = new Uint8Array(nal.length);
  let j = 0;
  let zeros = 0;
  for (let i = 0; i < nal.length; i += 1) {
    const b = nal[i];
    if (zeros === 2 && b === 0x03) {
      zeros = 0;
      continue;
    }
    out[j] = b;
    j += 1;
    if (b === 0x00) {
      zeros += 1;
    } else {
      zeros = 0;
    }
  }
  return out.subarray(0, j);
}

function extractAnnexBNals(data: Uint8Array): Uint8Array[] {
  const nals: Uint8Array[] = [];
  const len = data.length;
  let i = 0;
  while (i < len - 3) {
    let startLen = 0;
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
      startLen = 3;
    } else if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1) {
      startLen = 4;
    }
    if (startLen === 0) {
      i += 1;
      continue;
    }
    const nalStart = i + startLen;
    let nalEnd = len;
    for (let k = nalStart; k < len - 2; k += 1) {
      if (
        data[k] === 0 &&
        data[k + 1] === 0 &&
        (data[k + 2] === 1 || (k + 3 < len && data[k + 2] === 0 && data[k + 3] === 1))
      ) {
        nalEnd = k;
        break;
      }
    }
    if (nalEnd > nalStart) {
      nals.push(data.subarray(nalStart, nalEnd));
    }
    i = nalEnd;
  }
  return nals;
}

function parseHevcSps(nal: Uint8Array): VideoDimensions | null {
  if (nal.length < 16) return null;
  try {
    // 2-byte HEVC NAL header followed by RBSP
    const rbsp = removeEmulationPreventionBytes(nal.subarray(2));
    const br = new BitReader(rbsp);

    br.skipBits(4); // sps_video_parameter_set_id
    const maxSubLayersMinus1 = br.readBits(3);
    br.skipBits(1); // sps_temporal_id_nesting_flag

    // profile_tier_level(1, maxSubLayersMinus1)
    br.skipBits(2 + 1 + 5 + 32 + 48 + 8); // general_profile_space..general_level_idc (96 bits = 12 bytes)
    const subLayerProfilePresent: number[] = [];
    const subLayerLevelPresent: number[] = [];
    for (let i = 0; i < maxSubLayersMinus1; i += 1) {
      subLayerProfilePresent.push(br.readBits(1));
      subLayerLevelPresent.push(br.readBits(1));
    }
    if (maxSubLayersMinus1 > 0) {
      for (let i = maxSubLayersMinus1; i < 8; i += 1) {
        br.skipBits(2);
      }
    }
    for (let i = 0; i < maxSubLayersMinus1; i += 1) {
      if (subLayerProfilePresent[i]) {
        br.skipBits(88);
      }
      if (subLayerLevelPresent[i]) {
        br.skipBits(8);
      }
    }

    br.readUE(); // sps_seq_parameter_set_id
    const chromaFormatIdc = br.readUE();
    let separateColourPlaneFlag = 0;
    if (chromaFormatIdc === 3) {
      separateColourPlaneFlag = br.readBits(1);
    }

    const picWidth = br.readUE();
    const picHeight = br.readUE();
    const conformanceWindowFlag = br.readBits(1);

    let cropLeft = 0;
    let cropRight = 0;
    let cropTop = 0;
    let cropBottom = 0;
    if (conformanceWindowFlag) {
      cropLeft = br.readUE();
      cropRight = br.readUE();
      cropTop = br.readUE();
      cropBottom = br.readUE();
    }

    const chromaArrayType = separateColourPlaneFlag === 0 ? chromaFormatIdc : 0;
    const subWidthC = chromaArrayType === 1 || chromaArrayType === 2 ? 2 : 1;
    const subHeightC = chromaArrayType === 1 ? 2 : 1;

    const width = picWidth - (cropLeft + cropRight) * subWidthC;
    const height = picHeight - (cropTop + cropBottom) * subHeightC;

    if (width >= 64 && width <= 7680 && height >= 64 && height <= 4320) {
      return { width, height, codec: 'hevc' };
    }
    return null;
  } catch {
    return null;
  }
}

function skipH264ScalingList(br: BitReader, size: number): void {
  let lastScale = 8;
  let nextScale = 8;
  for (let j = 0; j < size; j += 1) {
    if (nextScale !== 0) {
      const deltaScale = br.readSE();
      nextScale = (lastScale + deltaScale + 256) % 256;
    }
    lastScale = nextScale === 0 ? lastScale : nextScale;
  }
}

function parseH264Sps(nal: Uint8Array): VideoDimensions | null {
  if (nal.length < 6) return null;
  try {
    // 1-byte AVC NAL header followed by RBSP
    const rbsp = removeEmulationPreventionBytes(nal.subarray(1));
    const br = new BitReader(rbsp);

    const profileIdc = br.readBits(8);
    br.skipBits(8); // constraint flags
    br.skipBits(8); // level_idc
    br.readUE(); // seq_parameter_set_id

    let chromaFormatIdc = 1;
    let separateColourPlaneFlag = 0;
    const highProfiles = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);
    if (highProfiles.has(profileIdc)) {
      chromaFormatIdc = br.readUE();
      if (chromaFormatIdc === 3) {
        separateColourPlaneFlag = br.readBits(1);
      }
      br.readUE(); // bit_depth_luma_minus8
      br.readUE(); // bit_depth_chroma_minus8
      br.skipBits(1); // qpprime_y_zero_transform_bypass_flag
      const seqScalingMatrixPresent = br.readBits(1);
      if (seqScalingMatrixPresent) {
        const count = chromaFormatIdc !== 3 ? 8 : 12;
        for (let i = 0; i < count; i += 1) {
          if (br.readBits(1)) {
            skipH264ScalingList(br, i < 6 ? 16 : 64);
          }
        }
      }
    }

    br.readUE(); // log2_max_frame_num_minus4
    const picOrderCntType = br.readUE();
    if (picOrderCntType === 0) {
      br.readUE(); // log2_max_pic_order_cnt_lsb_minus4
    } else if (picOrderCntType === 1) {
      br.skipBits(1);
      br.readSE();
      br.readSE();
      const numRefFrames = br.readUE();
      for (let i = 0; i < numRefFrames; i += 1) {
        br.readSE();
      }
    }

    br.readUE(); // max_num_ref_frames
    br.skipBits(1); // gaps_in_frame_num_value_allowed_flag

    const picWidthInMbsMinus1 = br.readUE();
    const picHeightInMapUnitsMinus1 = br.readUE();
    const frameMbsOnlyFlag = br.readBits(1);
    if (!frameMbsOnlyFlag) {
      br.skipBits(1); // mb_adaptive_frame_field_flag
    }
    br.skipBits(1); // direct_8x8_inference_flag

    let cropLeft = 0;
    let cropRight = 0;
    let cropTop = 0;
    let cropBottom = 0;
    if (br.readBits(1)) {
      cropLeft = br.readUE();
      cropRight = br.readUE();
      cropTop = br.readUE();
      cropBottom = br.readUE();
    }

    const chromaArrayType = separateColourPlaneFlag === 0 ? chromaFormatIdc : 0;
    const cropUnitX = chromaArrayType === 0 ? 1 : chromaArrayType === 1 || chromaArrayType === 2 ? 2 : 1;
    const cropUnitY =
      (chromaArrayType === 0 ? 1 : chromaArrayType === 1 ? 2 : 1) * (2 - frameMbsOnlyFlag);

    const width = (picWidthInMbsMinus1 + 1) * 16 - (cropLeft + cropRight) * cropUnitX;
    const height = (2 - frameMbsOnlyFlag) * (picHeightInMapUnitsMinus1 + 1) * 16 - (cropTop + cropBottom) * cropUnitY;

    if (width >= 64 && width <= 7680 && height >= 64 && height <= 4320) {
      return { width, height, codec: 'h264' };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ekstrak resolusi video aktual dari paket Annex-B (CONFIG 0x01 atau keyframe 0x02).
 * Mendukung HEVC (H.265 SPS NAL 33) dan AVC (H.264 SPS NAL 7).
 */
export function parseVideoDimensionsFromAnnexB(
  data: Uint8Array | null | undefined,
  preferredCodec?: 'hevc' | 'h264'
): VideoDimensions | null {
  if (!data || data.byteLength < 8) return null;
  const nals = extractAnnexBNals(data);
  if (nals.length === 0) return null;

  for (const nal of nals) {
    if (nal.length < 4) continue;
    const b0 = nal[0];
    const hevcType = (b0 >> 1) & 0x3f;
    const avcType = b0 & 0x1f;

    if (preferredCodec === 'h264') {
      if (avcType === 7) {
        const res = parseH264Sps(nal);
        if (res) return res;
      }
      continue;
    }

    if (preferredCodec === 'hevc') {
      if (hevcType === 33) {
        const res = parseHevcSps(nal);
        if (res) return res;
      }
      continue;
    }

    // Auto-detect: cek HEVC SPS dulu (forbidden_zero_bit=0, nal_unit_type=33 -> b0=0x42/0x43) lalu H.264 SPS (avcType=7)
    if (hevcType === 33 && (b0 & 0x80) === 0) {
      const res = parseHevcSps(nal);
      if (res) return res;
    }
    if (avcType === 7 && (b0 & 0x80) === 0) {
      const res = parseH264Sps(nal);
      if (res) return res;
    }
  }
  return null;
}
