/**
 * R13-8A, owner decision O44: what is different about the 40OT (the open-top container).
 *
 *  - It is open on top, so its inside height does not refuse a single layer: a drum or pallet higher than the inside height may be
 *    planned there, marked "Over height: needs the shipping line's approval", and the plan stays PRELIMINARY. The inside heights in
 *    the code stand (2390 mm; 2700 mm for the 40HQ). No second layer goes above the inside height.
 *  - The load goes in through the roof opening, so each drum and pallet must fit it.
 *  - The door is not a limit for a 40OT loaded from the top.
 *
 * The roof opening is the published figure the owner's side gave (a shipping line's specification: example values, not verified by
 * Energya). It is kept here, not on a screen: a plan that uses it lists "roof opening not verified" as missing data.
 */

export const OPEN_TOP_TYPE = '40OT' as const;

export const OPEN_TOP_ROOF_OPENING = {
  widthMm: 2230,
  lengthMm: 11552,
  sourceRef: 'Hapag-Lloyd published specification, example values, not verified by Energya',
} as const;

export const OVER_HEIGHT_WORDS = "Over height: needs the shipping line's approval";
