// src/notation/glyphs.js
// SMuFL code points for notation symbols, in the music font the app already loads (Leland).
// Every code point below was checked against the Leland font file itself (and the official SMuFL
// glyph-name list), so each one really draws. Two SMuFL names are deliberately absent because Leland
// has no glyph for them: articSoftAccentAbove and wiggleVibratoSmallFast.
//
//   ARTICULATION_GLYPH  the marks a note can carry today (ids match the renderer / MusicXML mapping)
//   MORE_GLYPHS         further marks from the reference, ready for the renderer to draw

export const ARTICULATION_GLYPH = {
  staccato:      '\uE4A2', // articStaccatoAbove
  tenuto:        '\uE4A4', // articTenutoAbove
  marcato:       '\uE4AC', // articMarcatoAbove
  accent:        '\uE4A0', // articAccentAbove
  staccatissimo: '\uE4A6', // articStaccatissimoAbove
  portato:       '\uE4B2', // articTenutoStaccatoAbove (louré / portato)
  trill:         '\uE566', // ornamentTrill
  mordent:       '\uE56D', // ornamentMordent
  turn:          '\uE567', // ornamentTurn
  fermata:       '\uE4C0', // fermataAbove
  harmonic:      '\uE614', // stringsHarmonic
  'snap-pizz':   '\uE631', // pluckedSnapPizzicatoAbove
}

export const MORE_GLYPHS = {
  accentStaccato:   '\uE4B0', // articAccentStaccatoAbove
  marcatoStaccato:  '\uE4AE', // articMarcatoStaccatoAbove
  marcatoTenuto:    '\uE4BC', // articMarcatoTenutoAbove
  shortTrill:       '\uE56C', // ornamentShortTrill (upper mordent / pralltriller)
  tremblement:      '\uE56E', // ornamentTremblement
  turnInverted:     '\uE568', // ornamentTurnInverted
  fermataBelow:     '\uE4C1',
  fermataShort:     '\uE4C4',
  fermataLong:      '\uE4C6',
  fermataVeryLong:  '\uE4C8',
  breathComma:      '\uE4CE', // breathMarkComma
  caesura:          '\uE4D1',
  downBow:          '\uE610', // stringsDownBow
  upBow:            '\uE612', // stringsUpBow
  pedalPed:         '\uE650', // keyboardPedalPed
  pedalUp:          '\uE655', // keyboardPedalUp
}