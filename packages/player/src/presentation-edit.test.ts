import { describe, it, expect } from 'vitest';
import { hasPresentationEdit } from './presentation-edit.js';

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function u16(value: number): Uint8Array {
  return Uint8Array.of(value >>> 8, value & 0xff);
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

function u64(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value);
  return out;
}

function box(type: string, ...body: Uint8Array[]): Uint8Array {
  const content = concat(...body);
  return concat(u32(8 + content.length), new TextEncoder().encode(type), content);
}

function largeBox(type: string, ...body: Uint8Array[]): Uint8Array {
  const content = concat(...body);
  return concat(u32(1), new TextEncoder().encode(type), u64(BigInt(16 + content.length)), content);
}

/** An elst with the given entries, each a (edit_duration, media_time) pair. */
function elst(version: number, entries: readonly bigint[], declared = entries.length): Uint8Array {
  const field = (value: bigint) => version === 1 ? u64(BigInt.asUintN(64, value)) : u32(Number(BigInt.asUintN(32, value)));
  return box('elst', Uint8Array.of(version, 0, 0, 0), u32(declared),
    ...entries.map((mediaTime) => concat(field(0n), field(mediaTime), u16(1), u16(0))));
}

function header(...trakChildren: Uint8Array[]): Uint8Array {
  return concat(box('ftyp', u32(0)), box('moov', box('mvhd', u32(0)), box('trak', box('tkhd', u32(0)), ...trakChildren)));
}

describe('hasPresentationEdit', () => {
  it('is false for a Header with no edit list', () => {
    expect(hasPresentationEdit(header())).toBe(false);
    expect(hasPresentationEdit(new Uint8Array(0))).toBe(false);
  });

  it.each([0, 1])('is false for a version %i edit list with no entry or a media_time of 0', (version) => {
    expect(hasPresentationEdit(header(box('edts', elst(version, []))))).toBe(false);
    expect(hasPresentationEdit(header(box('edts', elst(version, [0n]))))).toBe(false);
  });

  it.each([0, 1])('is true for a version %i edit list with a media_time other than 0', (version) => {
    expect(hasPresentationEdit(header(box('edts', elst(version, [1024n]))))).toBe(true);
    // An empty edit has a media_time of -1.
    expect(hasPresentationEdit(header(box('edts', elst(version, [-1n]))))).toBe(true);
  });

  it('reads a 64-bit media_time exactly', () => {
    expect(hasPresentationEdit(header(box('edts', elst(1, [1n << 53n]))))).toBe(true);
  });

  it('finds an edit list in a later trak and in a box with a largesize header', () => {
    const edited = box('trak', largeBox('edts', elst(0, [512n])));
    const init = concat(box('ftyp', u32(0)), largeBox('moov', box('trak', box('tkhd', u32(0))), edited));
    expect(hasPresentationEdit(init)).toBe(true);
  });

  it('is true for an edit list with an unknown version', () => {
    expect(hasPresentationEdit(header(box('edts', elst(2, [0n]))))).toBe(true);
  });

  it('is true for an edit list too short for its entries', () => {
    expect(hasPresentationEdit(header(box('edts', box('elst', Uint8Array.of(0, 0, 0)))))).toBe(true);
    expect(hasPresentationEdit(header(box('edts', elst(0, [0n], 2))))).toBe(true);
  });

  it('is true for a Header with a truncated box', () => {
    const init = header(box('edts', elst(0, [0n])));
    expect(hasPresentationEdit(init.subarray(0, init.length - 1))).toBe(true);
    expect(hasPresentationEdit(concat(init, Uint8Array.of(0, 0, 0)))).toBe(true);
    const short = header();
    new DataView(short.buffer).setUint32(short.length - 12, 4); // tkhd size below its header size
    expect(hasPresentationEdit(short)).toBe(true);
  });
});
