// HEVC（H.265）码流解析：Annex-B 切分、参数集提取、hvcC 构造、codec 串推导。
//
// 为什么需要这一层：WebCodecs 的 VideoDecoder 要的是「hvcC 描述 + 长度前缀样本」，
// 而 UDP 图传给的是 Annex-B 起始码流。这段转换不自己做，就只能退回
// 「解码后转 JPEG」的老路——1080p60 下重编码的开销比解码本身还大。
//
// 只解析解码必需的部分；SPS 解析失败一律降级到默认值，绝不抛错，
// 让图传继续走，而不是整条链路因为一个字段挂掉。

export interface NalUnit {
  /** NAL 单元类型，HEVC 取 nal_unit_header 的 bit 1..6。 */
  type: number;
  /** 完整 NAL 单元（含 2 字节 header）：hvcC 与长度前缀样本都用这个形态。 */
  data: Uint8Array;
}

export const HEVC_NAL = {
  BLA_W_LP: 16,
  BLA_W_RADL: 17,
  BLA_N_LP: 18,
  IDR_W_RADL: 19,
  IDR_N_LP: 20,
  CRA_NUT: 21,
  VPS: 32,
  SPS: 33,
  PPS: 34,
  AUD: 35,
  PREFIX_SEI: 39,
  SUFFIX_SEI: 40,
} as const;

export interface ParameterSets {
  vps: Uint8Array;
  sps: Uint8Array;
  pps: Uint8Array;
}

export interface SpsInfo {
  profileSpace: number;
  tierFlag: number;
  profileIdc: number;
  /** 32 位 general_profile_compatibility_flags。 */
  compatFlags: number;
  /** 6 字节 general_constraint_indicator_flags。 */
  constraintFlags: Uint8Array;
  levelIdc: number;
  chromaFormat: number;
  bitDepthLuma: number;
  bitDepthChroma: number;
  /** 编码分辨率（未裁切，可能带 8 像素对齐的填充）。 */
  codedWidth: number;
  codedHeight: number;
  /** 裁切后的显示分辨率。 */
  width: number;
  height: number;
}

const DEFAULT_SPS: SpsInfo = {
  profileSpace: 0,
  tierFlag: 0,
  profileIdc: 1,
  compatFlags: 0,
  constraintFlags: new Uint8Array(6),
  levelIdc: 0,
  chromaFormat: 1,
  bitDepthLuma: 8,
  bitDepthChroma: 8,
  codedWidth: 0,
  codedHeight: 0,
  width: 0,
  height: 0,
};

/** 取 NAL 单元类型：第一个字节的 bit 1..6（0-based 第 1 位起 6 位）。 */
export function nalUnitType(nal: Uint8Array): number {
  const head = nal[0];
  return head === undefined ? 0 : (head >> 1) & 0x3f;
}

/** 是否关键帧（含 IDR / CRA / BLA）。解码器在 reset 后必须先收到一个。 */
export function isKeyframeType(type: number): boolean {
  return type >= HEVC_NAL.BLA_W_LP && type <= HEVC_NAL.CRA_NUT;
}

/** 去掉起始码的 NAL 单元尾部填充零（属于下一段的 start code 前缀）。 */
function trimTrailingZeros(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return bytes.subarray(0, end);
}

/**
 * 按 Annex-B 起始码切分（兼容 3 字节与 4 字节起始码、以及混合出现）。
 *
 * 返回的 data 是复制出来的独立缓冲区：UDP 重组缓冲会被复用，
 * 直接把视图交给解码器会读到下一帧的数据。
 */
export function splitAnnexB(bytes: Uint8Array): NalUnit[] {
  const units: NalUnit[] = [];
  let start = -1;

  const push = (end: number): void => {
    if (start < 0) return;
    const unit = trimTrailingZeros(bytes.subarray(start, end));
    if (unit.length >= 2) units.push({ type: nalUnitType(unit), data: unit.slice() });
  };

  for (let i = 0; i + 3 <= bytes.length; i++) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    if (b0 !== 0 || b1 !== 0) continue;

    const fourByte =
      b2 === 0 && i + 4 <= bytes.length && bytes[i + 3] === 1 ? 4 : 0;
    const threeByte = b2 === 1 ? 3 : 0;
    const header = fourByte || threeByte;
    if (header === 0) continue;

    push(i);
    start = i + header;
    i += header - 1;
  }
  push(bytes.length);

  return units;
}

/** 去掉防竞争字节（emulation prevention）：00 00 03 → 00 00。 */
export function stripEmulationPrevention(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let written = 0;
  let zeros = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (byte === undefined) break;
    if (zeros >= 2 && byte === 3) {
      zeros = 0;
      continue;
    }
    out[written++] = byte;
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, written);
}

/** MSB 优先的位读取器，只覆盖 SPS 头需要的那点语法。 */
class BitReader {
  private readonly bytes: Uint8Array;
  private bit = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get remaining(): number {
    return this.bytes.length * 8 - this.bit;
  }

  u(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++) {
      const byte = this.bytes[this.bit >> 3];
      if (byte === undefined) throw new RangeError("SPS 位读取越界");
      value = value * 2 + ((byte >> (7 - (this.bit & 7))) & 1);
      this.bit++;
    }
    return value;
  }

  skip(count: number): void {
    this.bit += count;
  }

  /** 无符号 Exp-Golomb。 */
  ue(): number {
    let leadingZeros = 0;
    while (this.u(1) === 0) {
      leadingZeros++;
      if (leadingZeros > 31) throw new RangeError("Exp-Golomb 码过长");
    }
    if (leadingZeros === 0) return 0;
    return 2 ** leadingZeros - 1 + this.u(leadingZeros);
  }
}

interface ProfileTierLevel {
  profileSpace: number;
  tierFlag: number;
  profileIdc: number;
  compatFlags: number;
  constraintFlags: Uint8Array;
  levelIdc: number;
}

function parseProfileTierLevel(reader: BitReader, maxSubLayersMinus1: number): ProfileTierLevel {
  const profileSpace = reader.u(2);
  const tierFlag = reader.u(1);
  const profileIdc = reader.u(5);
  const compatFlags = reader.u(32) >>> 0;

  const constraintFlags = new Uint8Array(6);
  for (let i = 0; i < 6; i++) constraintFlags[i] = reader.u(8);

  const levelIdc = reader.u(8);

  // 子层的 profile/level 存在标志；绝大多数图传流是单层（maxSubLayersMinus1 = 0）。
  const profilePresent: number[] = [];
  const levelPresent: number[] = [];
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    profilePresent.push(reader.u(1));
    levelPresent.push(reader.u(1));
  }
  if (maxSubLayersMinus1 > 0) {
    for (let i = maxSubLayersMinus1; i < 8; i++) reader.skip(2);
  }
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    if (profilePresent[i] === 1) reader.skip(88);
    if (levelPresent[i] === 1) reader.skip(8);
  }

  return { profileSpace, tierFlag, profileIdc, compatFlags, constraintFlags, levelIdc };
}

/** 解析 SPS。失败返回默认值（Main / 4:2:0 / 8bit），调用方不需要 try/catch。 */
export function parseSps(nal: Uint8Array): SpsInfo {
  try {
    if (nal.length < 4) return { ...DEFAULT_SPS, constraintFlags: new Uint8Array(6) };

    const rbsp = stripEmulationPrevention(nal.subarray(2));
    const reader = new BitReader(rbsp);

    reader.skip(4); // sps_video_parameter_set_id
    const maxSubLayersMinus1 = reader.u(3);
    reader.skip(1); // sps_temporal_id_nesting_flag

    const ptl = parseProfileTierLevel(reader, maxSubLayersMinus1);

    reader.ue(); // sps_seq_parameter_set_id
    const chromaFormat = reader.ue();
    if (chromaFormat === 3) reader.skip(1); // separate_colour_plane_flag

    const codedWidth = reader.ue();
    const codedHeight = reader.ue();

    let width = codedWidth;
    let height = codedHeight;
    if (reader.u(1) === 1) {
      // conformance_window_flag：按色度采样比例裁掉编码填充
      const left = reader.ue();
      const right = reader.ue();
      const top = reader.ue();
      const bottom = reader.ue();
      const subWidth = chromaFormat === 1 || chromaFormat === 2 ? 2 : 1;
      const subHeight = chromaFormat === 1 ? 2 : 1;
      width = Math.max(0, codedWidth - subWidth * (left + right));
      height = Math.max(0, codedHeight - subHeight * (top + bottom));
    }

    const bitDepthLuma = reader.ue() + 8;
    const bitDepthChroma = reader.ue() + 8;

    return { ...ptl, chromaFormat, bitDepthLuma, bitDepthChroma, codedWidth, codedHeight, width, height };
  } catch {
    return { ...DEFAULT_SPS, constraintFlags: new Uint8Array(6) };
  }
}

/**
 * 从 SPS 推导 RFC 6381 的 codec 串，例如 `hvc1.1.6.L120.B0`。
 *
 * 字段顺序：profile_space + profile_idc、profile_compatibility（去掉尾部零）、
 * tier + level_idc、constraint bytes。constraint 只在非全零时追加，
 * 且按整字节裁掉尾部零，避免出现奇数长度的十六进制而被浏览器判为非法。
 */
export function buildCodecString(sps: SpsInfo): string {
  const space = ["", "A", "B", "C"][sps.profileSpace] ?? "";
  const compat = sps.compatFlags.toString(16).replace(/0+$/, "") || "0";
  const tier = sps.tierFlag === 1 ? "H" : "L";
  const base = `hvc1.${space}${sps.profileIdc}.${compat}.${tier}${sps.levelIdc}`;

  let end = sps.constraintFlags.length;
  while (end > 0 && sps.constraintFlags[end - 1] === 0) end--;
  if (end === 0) return base;

  const constraints = [...sps.constraintFlags.subarray(0, end)]
    .map((byte) => byte.toString(16).padStart(2, "0").toUpperCase())
    .join("");
  return `${base}.${constraints}`;
}

/** 从一串 NAL 里取最后一组参数集（带 repeat-headers 的流每个 IDR 前都会重发）。 */
export function findParameterSets(units: readonly NalUnit[]): ParameterSets | undefined {
  const vps = units.findLast((u) => u.type === HEVC_NAL.VPS)?.data;
  const sps = units.findLast((u) => u.type === HEVC_NAL.SPS)?.data;
  const pps = units.findLast((u) => u.type === HEVC_NAL.PPS)?.data;
  if (!vps || !sps || !pps) return undefined;
  return { vps, sps, pps };
}

/**
 * 构造 HEVCDecoderConfigurationRecord（hvcC），作为 VideoDecoder.configure 的
 * description。WebCodecs 用它拿到 VPS/SPS/PPS，不必在每个样本里重复携带。
 */
export function buildHvcC(
  sets: ParameterSets,
  options: { lengthSizeMinusOne?: number; numTemporalLayers?: number } = {},
): Uint8Array {
  const sps = parseSps(sets.sps);
  const lengthSizeMinusOne = options.lengthSizeMinusOne ?? 3;
  const numTemporalLayers = options.numTemporalLayers ?? 0;

  const arrays: Array<readonly [type: number, data: Uint8Array]> = [
    [HEVC_NAL.VPS, sets.vps],
    [HEVC_NAL.SPS, sets.sps],
    [HEVC_NAL.PPS, sets.pps],
  ];

  const size = 23 + arrays.reduce((sum, [, data]) => sum + 3 + 2 + data.byteLength, 0);
  const out = new Uint8Array(size);
  let p = 0;

  out[p++] = 1; // configurationVersion
  out[p++] = ((sps.profileSpace & 0x3) << 6) | ((sps.tierFlag & 0x1) << 5) | (sps.profileIdc & 0x1f);
  writeUint(out, p, sps.compatFlags, 4);
  p += 4;
  out.set(sps.constraintFlags, p);
  p += 6;
  out[p++] = sps.levelIdc & 0xff;

  writeUint(out, p, 0xf000, 2); // min_spatial_segmentation_idc
  p += 2;
  out[p++] = 0xfc; // parallelismType
  out[p++] = 0xfc | (sps.chromaFormat & 0x3);
  out[p++] = 0xf8 | ((sps.bitDepthLuma - 8) & 0x7);
  out[p++] = 0xf8 | ((sps.bitDepthChroma - 8) & 0x7);
  writeUint(out, p, 0, 2); // avgFrameRate
  p += 2;
  out[p++] = ((numTemporalLayers & 0x7) << 3) | (lengthSizeMinusOne & 0x3);
  out[p++] = arrays.length;

  for (const [type, data] of arrays) {
    out[p++] = 0x80 | (type & 0x3f); // array_completeness = 1
    writeUint(out, p, 1, 2); // numNalus
    p += 2;
    writeUint(out, p, data.byteLength, 2);
    p += 2;
    out.set(data, p);
    p += data.byteLength;
  }

  return out;
}

/**
 * 把多个 NAL 拼成 WebCodecs 要的长度前缀样本（每个 NAL 前加 lengthSize 字节长度）。
 * lengthSize 必须与 hvcC 里的 lengthSizeMinusOne 一致。
 */
export function toLengthPrefixedSample(units: readonly Uint8Array[], lengthSize = 4): Uint8Array {
  if (lengthSize < 1 || lengthSize > 4) throw new RangeError(`lengthSize 必须是 1..4，收到 ${lengthSize}`);

  let total = 0;
  for (const unit of units) total += lengthSize + unit.byteLength;

  const out = new Uint8Array(total);
  let p = 0;
  for (const unit of units) {
    writeUint(out, p, unit.byteLength, lengthSize);
    p += lengthSize;
    out.set(unit, p);
    p += unit.byteLength;
  }
  return out;
}

function writeUint(target: Uint8Array, offset: number, value: number, width: number): void {
  for (let i = 0; i < width; i++) {
    target[offset + i] = (value >>> (8 * (width - 1 - i))) & 0xff;
  }
}
