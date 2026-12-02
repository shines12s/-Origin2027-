// 图传码流层测试：用 ffmpeg/libx265 生成的真实 Annex-B 样本验证解析结果。
//
// 样本：320x180、libx265 默认参数、repeat-headers，含 VPS/SPS/PPS 与 IDR。
// 这类测试必须用真实码流：手工拼的 SPS 很容易「看起来对」，但位偏移一错就全错。

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  HEVC_NAL,
  buildCodecString,
  buildHvcC,
  findParameterSets,
  isKeyframeType,
  parseSps,
  splitAnnexB,
  stripEmulationPrevention,
  toLengthPrefixedSample,
} from "../src/video/bitstream.ts";
import { decideFallbackPath, describeProbe, probeHevcDecoder } from "../src/video/hevcSupport.ts";

const stream = new Uint8Array(readFileSync(new URL("./fixtures/sample.h265", import.meta.url)));
const units = splitAnnexB(stream);

test("Annex-B 切分出参数集与 IDR", () => {
  assert.ok(units.length >= 4, `只切出 ${units.length} 个 NAL`);

  assert.deepEqual(
    units.slice(0, 3).map((unit) => unit.type),
    [HEVC_NAL.VPS, HEVC_NAL.SPS, HEVC_NAL.PPS],
    "前三段应该是 VPS / SPS / PPS",
  );

  assert.ok(units.some((unit) => isKeyframeType(unit.type)), "样本里应该有 IDR");
  assert.ok(!isKeyframeType(HEVC_NAL.SPS));
  assert.ok(!isKeyframeType(2), "TRAIL_R 不是关键帧");
});

test("SPS 解析出真实分辨率与 profile", () => {
  const sets = findParameterSets(units);
  assert.ok(sets, "应该能找到完整参数集");

  const sps = parseSps(sets.sps);
  assert.equal(sps.profileIdc, 1, "libx265 默认是 Main profile");
  assert.equal(sps.chromaFormat, 1, "4:2:0");
  assert.equal(sps.bitDepthLuma, 8);
  assert.equal(sps.bitDepthChroma, 8);
  assert.equal(sps.width, 320);
  assert.equal(sps.height, 180);
  assert.ok(sps.levelIdc > 0 && sps.levelIdc <= 186, `level_idc=${sps.levelIdc}`);
});

test("codec 串符合 RFC 6381 形状", () => {
  const sets = findParameterSets(units);
  assert.ok(sets);

  const codec = buildCodecString(parseSps(sets.sps));
  assert.match(codec, /^hvc1\.1\.6\.L\d+(\.[0-9A-F]{2})+$/, codec);
});

test("hvcC 结构与参数集内容一致", () => {
  const sets = findParameterSets(units);
  assert.ok(sets);

  const sps = parseSps(sets.sps);
  const hvcC = buildHvcC(sets);
  const config = parseHvcC(hvcC);

  assert.equal(config.configurationVersion, 1);
  assert.equal(config.profileIdc, sps.profileIdc);
  assert.equal(config.levelIdc, sps.levelIdc);
  assert.equal(config.compatFlags, sps.compatFlags);
  assert.equal(config.lengthSizeMinusOne, 3);
  assert.deepEqual(config.arrayTypes, [HEVC_NAL.VPS, HEVC_NAL.SPS, HEVC_NAL.PPS]);
  assert.deepEqual([...config.nalus[0] ?? []], [...sets.vps]);
  assert.deepEqual([...config.nalus[1] ?? []], [...sets.sps]);
  assert.deepEqual([...config.nalus[2] ?? []], [...sets.pps]);
});

test("长度前缀样本可以按 4 字节长度还原", () => {
  const idr = units.find((unit) => isKeyframeType(unit.type));
  assert.ok(idr);

  const sample = toLengthPrefixedSample([idr.data]);
  assert.equal(sample.byteLength, idr.data.byteLength + 4);
  assert.equal(readUint(sample, 0, 4), idr.data.byteLength);
  assert.deepEqual([...sample.subarray(4)], [...idr.data]);

  assert.throws(() => toLengthPrefixedSample([idr.data], 5), RangeError);
});

test("防竞争字节被正确剥离", () => {
  const raw = Uint8Array.from([0x00, 0x00, 0x03, 0x00, 0x00, 0x01]);
  assert.deepEqual([...stripEmulationPrevention(raw)], [0x00, 0x00, 0x00, 0x00, 0x01]);
});

test("畸形 SPS 不抛错，退回默认值", () => {
  const junk = Uint8Array.from([0x42, 0x01, 0xff, 0xff, 0xff]);
  const sps = parseSps(junk);
  assert.equal(sps.profileIdc, 1);
  assert.equal(sps.width, 0);
});

test("Node 环境没有 WebCodecs，探测应给出降级结论", async () => {
  const sets = findParameterSets(units);
  assert.ok(sets);

  const probe = await probeHevcDecoder(parseSps(sets.sps));
  assert.equal(probe.supported, false);
  assert.equal(probe.reason, "no-webcodecs");
  assert.equal(probe.path, "mjpeg-fallback");
  assert.match(describeProbe(probe), /不可解/);

  assert.equal(decideFallbackPath(probe), "mjpeg-fallback");
  assert.equal(decideFallbackPath(probe, { nativeSurface: true }), "native-surface");
  assert.equal(decideFallbackPath({ ...probe, supported: true }), "webcodecs");
});

interface HvcCConfig {
  configurationVersion: number;
  profileIdc: number;
  compatFlags: number;
  levelIdc: number;
  lengthSizeMinusOne: number;
  arrayTypes: number[];
  nalus: Uint8Array[];
}

/** 测试用的最小 hvcC 读回，只覆盖 buildHvcC 写出去的字段。 */
function parseHvcC(bytes: Uint8Array): HvcCConfig {
  const configurationVersion = bytes[0] ?? -1;
  const profileIdc = (bytes[1] ?? 0) & 0x1f;
  const compatFlags = readUint(bytes, 2, 4);
  const levelIdc = bytes[12] ?? -1;
  const lengthSizeMinusOne = (bytes[21] ?? 0) & 0x03;
  const arrayCount = bytes[22] ?? 0;

  const arrayTypes: number[] = [];
  const nalus: Uint8Array[] = [];
  let p = 23;

  for (let i = 0; i < arrayCount; i++) {
    arrayTypes.push((bytes[p] ?? 0) & 0x3f);
    p += 1;
    const count = readUint(bytes, p, 2);
    p += 2;
    for (let j = 0; j < count; j++) {
      const length = readUint(bytes, p, 2);
      p += 2;
      nalus.push(bytes.subarray(p, p + length));
      p += length;
    }
  }

  return { configurationVersion, profileIdc, compatFlags, levelIdc, lengthSizeMinusOne, arrayTypes, nalus };
}

function readUint(bytes: Uint8Array, offset: number, width: number): number {
  let value = 0;
  for (let i = 0; i < width; i++) value = value * 256 + (bytes[offset + i] ?? 0);
  return value;
}
