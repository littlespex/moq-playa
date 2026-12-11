/**
 * Edit list detection for a CMAF Header.
 *
 * The boxes are located and read with `@svta/cml-iso-bmff`.
 *
 * @see ISO/IEC 14496-12 section 8.6.6 (Edit List Box)
 * @module
 */

import { createIsoBoxReadCursor, readElst, readInt64AsBigInt, seekIsoBoxes } from '@svta/cml-iso-bmff';

/**
 * Whether an edit list of the Header can shift the presentation, so that the
 * raw sample PTS does not date the presentation.
 *
 * The result is true for an `elst` box whose first entry has a `media_time`
 * other than 0. The check fails closed: the result is also true for a Header
 * that cannot be read. CML throws a RangeError for a truncated box, a box with
 * a size below its header size, a box that passes the end of its parent, and
 * an `elst` box too short for its entries. CML returns `undefined` for an
 * `elst` box with a version other than 0 and 1.
 */
export function hasPresentationEdit(bytes: Uint8Array): boolean {
  try {
    const root = createIsoBoxReadCursor(bytes, { int64: readInt64AsBigInt, truncated: 'throw' });
    for (const cursor of seekIsoBoxes(root, ['moov', 'trak', 'edts', 'elst'])) {
      const elst = readElst(cursor);
      if (!elst) return true;
      const first = elst.entries[0];
      if (first && BigInt(first.mediaTime) !== 0n) return true;
    }
    return false;
  } catch (error) {
    // Any other error is a defect, not a malformed Header.
    if (!(error instanceof RangeError)) throw error;
    return true;
  }
}
