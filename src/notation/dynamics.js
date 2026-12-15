// src/notation/dynamics.js
// How loud each dynamic marking plays, 0 (silent) … 1 (as loud as the instrument goes).
// The sustained levels rise steadily; the sudden / combined ones are the level their attack reaches.
// (Dynamics are relative intensity, not fixed MIDI velocities — these are sensible playback defaults.)
export const DYNAMIC_VELOCITY = {
  n: 0.02,
  pppppp: 0.05, ppppp: 0.08, pppp: 0.11, ppp: 0.15, pp: 0.25, p: 0.35, mp: 0.5, mf: 0.65,
  f: 0.8, ff: 0.92, fff: 1, ffff: 1, fffff: 1, ffffff: 1,
  fp: 0.85, ffp: 0.92, pf: 0.5, sf: 0.9, sfz: 0.95, sff: 0.97, sffz: 1, sfp: 0.9, sfpp: 0.9,
  sffp: 0.95, sfffz: 1, fz: 0.92, rf: 0.85, rfz: 0.88, rffz: 0.95, fzp: 0.92,
}

/** Playback level for a dynamic marking, or undefined when the word isn't a dynamic. */
export const dynamicVelocity = (value) => DYNAMIC_VELOCITY[String(value || '').trim().toLowerCase()]