// src/utils/solfaBeat.js
// Tonic sol-fa beat subdivision marks.
//
// A beat is 4 quarter-units. Inside it the HALF-beat boundary is marked with a dot (.) and the
// QUARTER boundaries with a comma (,):
//
//   |d,d.d,d|   four quarters:  d , d . d , d
//   |d,d.d |    quarter, quarter, half
//   |d.d,d |    half, quarter, quarter
//   |d.,d  |    three-quarter note, quarter note
//   |- . d |    sustain for a half, then a half-note d
//   |  . d |    EMPTY first half, then d on the second half
//
// The mark is determined by where the NEXT event starts inside the beat — not by how long the
// event before it is — and it is written whether the slot before it holds a note, a sustain or
// nothing at all (a rest). That is what makes an empty half show its dot.
//
//   next event starts at 1/4 → ","
//   next event starts at 1/2 → "."
//   next event starts at 3/4 → ".," from a slot that began in the first half (it runs over the
//                              half-beat), "," from a slot that began in the second half

/** Separator written after event `i` of a beat; "" for the last event. */
export function beatSuffixes(events) {
  const evs = events || []
  const starts = []
  let off = 0
  for (const ev of evs) { starts.push(off); off += ev.duration }
  return evs.map((ev, i) => {
    if (i === evs.length - 1) return ''
    // triplet members: equal thirds of a beat, separated by one comma
    if (ev?.tuplet) return starts[i] + ev.duration >= 4 - 0.01 ? '' : ','
    const next = starts[i + 1]
    if (next >= 4) return ''
    if (next === 1) return ','
    if (next === 2) return '.'
    if (next === 3) return starts[i] >= 2 ? ',' : '.,'
    return ''
  })
}

/**
 * Lay out `span` quarter-units (starting at some offset inside a beat) as consecutive empty slots
 * of `slot` quarter-units each; the last slot takes whatever is left.
 *   tileSlots(4, 2) → [2, 2]   tileSlots(4, 1) → [1, 1, 1, 1]   tileSlots(4, 3) → [3, 1]
 */
export function tileSlots(span, slot) {
  const out = []
  let left = span
  while (left > 0) { const d = Math.min(slot, left); out.push(d); left -= d }
  return out
}