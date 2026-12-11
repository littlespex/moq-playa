/**
 * DASH event message boxes (`emsg`, ISO/IEC 23009-1 section 5.10.3.3) carried
 * as genBox elements of an event-only track (section 14). LOCMAF passes each
 * emsg through verbatim ahead of the chunk's locmafHeader; this module reads
 * the two box versions so a receiver can dispatch the timed events without
 * reassembling a CMAF chunk first. The fields are read with the `readEmsg`
 * reader of `@svta/cml-iso-bmff`.
 *
 * @see draft-einarsson-moq-locmaf-01 section 8, section 14
 * @module
 */
import { createIsoBoxReadCursor, readEmsg, readInt64AsBigInt } from '@svta/cml-iso-bmff';
import { LocmafFormatError } from './errors.js';
import type { GenBox } from './model.js';

/** One parsed `emsg` box. */
export interface EmsgEvent {
    /** Box version: 0 (presentation_time_delta) or 1 (absolute presentation_time). */
    readonly version: 0 | 1;
    readonly schemeIdUri: string;
    readonly value: string;
    /** Timescale of the presentation time and duration fields. */
    readonly timescale: number;
    /**
     * Version 1: the absolute presentation time. Version 0: the delta from the
     * earliest presentation time of the chunk the box arrived with, which for
     * a LOCMAF event-only chunk is its tfdt base media decode time.
     */
    readonly presentationTime: bigint;
    /** Whether {@link presentationTime} is a version-0 delta rather than absolute. */
    readonly presentationTimeIsDelta: boolean;
    /** Event duration in timescale ticks; 0xFFFFFFFF means unknown. */
    readonly eventDuration: number;
    readonly id: number;
    /** Scheme-specific payload, verbatim. */
    readonly messageData: Uint8Array;
}

const SECTION = '14';

/**
 * Parse the payload of an `emsg` box (everything after the box header).
 *
 * @throws {LocmafFormatError} on a truncated box, a string with no NUL
 *   terminator, or an unknown version.
 */
export function parseEmsgPayload(payload: Uint8Array): EmsgEvent {
    let box: ReturnType<typeof readEmsg<bigint>>;
    try {
        box = readEmsg(createIsoBoxReadCursor(payload, { int64: readInt64AsBigInt }));
    } catch (error) {
        // CML throws a RangeError for a field that passes the end of the box.
        // Any other error is a defect, not a malformed box.
        if (!(error instanceof RangeError)) throw error;
        throw new LocmafFormatError(SECTION, 0, 'emsg box too short for its fields');
    }
    // CML returns undefined for a version other than 0 and 1.
    if (box === undefined) throw new LocmafFormatError(SECTION, 0, `unknown emsg version ${payload[0]}`);
    // CML reads a string with no NUL to the end of the box. In version 0 the
    // fixed fields follow the strings, so that read has already failed. In
    // version 1 the strings are last, after 24 bytes of fields, so the check
    // for the two terminators is here.
    if (box.version === 1) {
        const schemeEnd = payload.indexOf(0, 24);
        if (schemeEnd < 0 || payload.indexOf(0, schemeEnd + 1) < 0) {
            throw new LocmafFormatError(SECTION, 24, 'emsg string is not NUL-terminated');
        }
    }
    const { schemeIdUri, value, timescale, eventDuration, id } = box;
    return {
        version: box.version,
        schemeIdUri,
        value,
        timescale,
        presentationTime: box.version === 1 ? box.presentationTime : BigInt(box.presentationTimeDelta),
        presentationTimeIsDelta: box.version === 0,
        eventDuration,
        id,
        // CML returns a view of the payload. The event keeps its own copy.
        messageData: box.messageData.slice(),
    };
}

/** The parsed `emsg` boxes among a chunk's genBoxes, in order; other box types are skipped. */
export function parseEmsgBoxes(genBoxes: readonly GenBox[]): EmsgEvent[] {
    const events: EmsgEvent[] = [];
    for (const box of genBoxes) {
        if (box.type === 'emsg') events.push(parseEmsgPayload(box.payload));
    }
    return events;
}
