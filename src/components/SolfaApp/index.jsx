// src/components/SolfaApp/index.jsx
// FaithScore — Solfa Editor
//
// HOW INPUT WORKS (duration-based model):
//
// 1. Click any beat on the score to select it (turns blue).
//    Each beat starts as a single rest (blank).
//
// 2. Choose the DURATION of the note you want to enter:
//      ● 4 = whole beat (d)
//      ● 3 = 3/4 beat   (d.,)
//      ● 2 = half beat  (d.)
//      ● 1 = quarter    (d,)
//
// 3. Type a syllable key: d r m f s l t  OR click the syllable button.
//    The note is placed at the current cursor position within the beat.
//    The cursor advances by the note's duration automatically.
//
// 4. If there is space left in the beat, typing another note fills the rest.
//    Example: duration=3 then duration=1 fills a whole beat (3+1=4).
//
// 5. To leave a space (rest): press Space or click ○ Rest.
//    To sustain previous note: press – or click – Hold.
//
// CHANGING AN EXISTING NOTE'S DURATION:
//   Select the event (click it), then press 1/2/3/4 to change its duration.
//   The remaining space in the beat is adjusted automatically.

import ThemeToggle from "../ThemeToggle";
import { useState, useEffect, useCallback, useRef } from "react";
import * as Tone from "tone";
import {
  Download,
  Cloud,
  Mic,
  Music,
  Repeat,
  Metronome,
  SlidersHorizontal,
  FileText,
  Ruler,
  ListMusic,
  PenLine,
  Volume2,
  Zap,
  UploadCloud,
  Music4,
  Info,
} from "lucide-react";
import PublishToFaithLibrary from "../PublishToFaithLibrary";
import SolfaRenderer from "../SolfaRenderer";
import SolfaSidebar from "../SolfaSidebar";
import {
  useSolfaStore,
  VOICE_COMBOS,
  migrateMeasure,
} from "../../store/solfaStore";
import { PAGE_SIZES_MM } from "../../store/scoreStore";
import { useSolfaPlayback } from "../../hooks/useSolfaPlayback";
import {
  exportSolfaPDF,
  exportSolfaAudio,
  solfaPrintTargetPx,
} from "../../utils/exportSolfa";
import { supabase } from "../../lib/supabase";
import { saveRegistry } from "../../utils/saveRegistry.js";
import { FONT_SCORE } from "../../fonts/fonts";

const SYLLABLES = ["d", "r", "m", "f", "s", "l", "t"];
const CHROMATIC = ["de", "ri", "fe", "se", "ta"];
const KEYS = ["C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F"];
const OCTAVE_LEVELS = [-2, -1, 0, 1, 2];

const TIME_SIGS = [
  { label: "2/4", beats: 2, beatType: 4 },
  { label: "3/4", beats: 3, beatType: 4 },
  { label: "4/4", beats: 4, beatType: 4 },
  { label: "5/4", beats: 5, beatType: 4 },
  { label: "6/4", beats: 6, beatType: 4 },
  { label: "7/4", beats: 7, beatType: 4 },
  { label: "8/4", beats: 8, beatType: 4 },
  { label: "3/8", beats: 3, beatType: 8 },
  { label: "5/8", beats: 5, beatType: 8 },
  { label: "6/8", beats: 6, beatType: 8 },
  { label: "7/8", beats: 7, beatType: 8 },
  { label: "8/8", beats: 8, beatType: 8 },
  { label: "9/8", beats: 9, beatType: 8 },
  { label: "12/8", beats: 12, beatType: 8 },
  { label: "2/2", beats: 2, beatType: 2 },
  { label: "4/2", beats: 4, beatType: 2 },
];

const DUR_LABELS = {
  4: { sym: "d", desc: "Whole beat", hint: "d" },
  3: { sym: "d.‚", desc: "3/4 beat", hint: "d.," },
  2: { sym: "d.", desc: "Half beat", hint: "d." },
  1: { sym: "d,", desc: "Quarter beat", hint: "d," },
};

function OctLabel({ o }) {
  const s = {
    fontFamily: FONT_SCORE,
    fontSize: 13,
    lineHeight: 1,
  };
  if (o === 0) return <span style={s}>d</span>;
  if (o === 1)
    return (
      <span style={s}>
        d<sup style={{ fontSize: 8 }}>1</sup>
      </span>
    );
  if (o === 2)
    return (
      <span style={s}>
        d<sup style={{ fontSize: 8 }}>2</sup>
      </span>
    );
  if (o === -1)
    return (
      <span style={s}>
        d<sub style={{ fontSize: 8 }}>1</sub>
      </span>
    );
  if (o === -2)
    return (
      <span style={s}>
        d<sub style={{ fontSize: 8 }}>2</sub>
      </span>
    );
  return null;
}

function formatTime(sec) {
  const s = Math.floor(sec || 0);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

// ── Isolated playback-beat-driven UI ──────────────────────────────────────────
// These own their own local state and subscribe to onBeat directly, so the
// ~60fps beat updates during playback only re-render these small pieces —
// not the whole SolfaApp tree (toolbar/sidebar/menu bar).

function PlaybackSeekBar({
  seekBarRef,
  onBeat,
  getCurrentSec,
  getTotalSecs,
  seekToSec,
  previewSec,
  seekByBeats,
  seekByBars,
}) {
  const curLabelRef = useRef(null);
  const totLabelRef = useRef(null);
  const scrubbing = useRef(false); // true while the thumb is held: the bar must not fight the user

  useEffect(() => {
    if (!onBeat) return;
    const update = () => {
      if (scrubbing.current) return;
      const cur = getCurrentSec();
      const tot = getTotalSecs();
      if (seekBarRef.current) {
        seekBarRef.current.max = String(Math.max(tot, 1));
        seekBarRef.current.value = String(Math.min(cur, Math.max(tot, 1)));
      }
      if (curLabelRef.current)
        curLabelRef.current.textContent = formatTime(cur);
      if (totLabelRef.current)
        totLabelRef.current.textContent = formatTime(tot);
    };
    update();
    return onBeat(update);
  }, [onBeat, getCurrentSec, getTotalSecs, seekBarRef]);

  // Dragging only previews (cursor + time); the audio is re-aimed once, when the thumb is let go.
  const endScrub = (e) => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    seekToSec(Number(e.currentTarget.value));
  };

  return (
    <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 8 }}>
      <span
        ref={curLabelRef}
        style={{
          fontSize: 10,
          color: "#9ca3af",
          minWidth: 36,
          fontFamily: "var(--font-mono)",
        }}
      >
        0:00
      </span>
      <input
        ref={seekBarRef}
        type="range"
        min={0}
        max={1}
        step={0.05}
        defaultValue={0}
        title="Drag to move the playback position · ←/→ while playing: 1 beat · Alt+←/→: 1 beat · Alt+Shift+←/→: 1 bar · Home: start"
        onPointerDown={() => { scrubbing.current = true; }}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onChange={(e) => {
          const sec = Number(e.target.value);
          if (curLabelRef.current) curLabelRef.current.textContent = formatTime(sec);
          if (scrubbing.current) previewSec(sec);
          else seekToSec(sec); // a click on the track, or the slider's own keys
        }}
        onKeyDown={(e) => {
          // On the focused slider the arrows move the position by beats/bars, not by 0.05 s.
          if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const dir = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1;
            if (e.shiftKey) seekByBars(dir);
            else seekByBeats(dir);
          } else if (e.key === "Home") {
            e.preventDefault();
            seekToSec(0);
          }
        }}
        style={{
          flex: 1,
          accentColor: "#22c55e",
          height: 4,
          cursor: "pointer",
        }}
      />
      <span
        ref={totLabelRef}
        style={{
          fontSize: 10,
          color: "#9ca3af",
          minWidth: 36,
          fontFamily: "var(--font-mono)",
        }}
      >
        0:00
      </span>
    </div>
  );
}

function PlaybackBeatReadout({ onBeat }) {
  const spanRef = useRef(null);
  useEffect(() => {
    if (!onBeat) return;
    return onBeat((b) => {
      if (!spanRef.current) return;
      if (b === null || b === undefined) {
        spanRef.current.style.display = "none";
      } else {
        spanRef.current.style.display = "";
        spanRef.current.textContent = `beat ${(b + 1).toFixed(1)}`;
      }
    });
  }, [onBeat]);

  return (
    <span
      ref={spanRef}
      style={{
        display: "none",
        fontSize: 10,
        color: "#6ee7b7",
        fontFamily: "var(--font-mono)",
        minWidth: 60,
      }}
    />
  );
}

export default function SolfaApp({ user, onGoHome, onConvertToStaff }) {
  const score = useSolfaStore((s) => s.score);
  const inputMode = useSolfaStore((s) => s.inputMode);
  const selDuration = useSolfaStore((s) => s.selectedDuration);
  const selOctave = useSolfaStore((s) => s.selectedOctave);
  const selectedPartId = useSolfaStore((s) => s.selectedPartId);
  const selectedMeasureIdx = useSolfaStore((s) => s.selectedMeasureIdx);
  const selectedBeatIdx = useSolfaStore((s) => s.selectedBeatIdx);
  const selectedEventIdx = useSolfaStore((s) => s.selectedEventIdx);

  const setInputMode = useSolfaStore((s) => s.setInputMode);
  const setSelectedDuration = useSolfaStore((s) => s.setSelectedDuration);
  const setTitle = useSolfaStore((s) => s.setTitle);
  const setComposer = useSolfaStore((s) => s.setComposer);
  const setArranger = useSolfaStore((s) => s.setArranger);
  const setCopyright = useSolfaStore((s) => s.setCopyright);
  const setCcli = useSolfaStore((s) => s.setCcli);
  const setPageSettings = useSolfaStore((s) => s.setPageSettings);
  const placeEvent = useSolfaStore((s) => s.placeEvent);
  const setEventInPlace = useSolfaStore((s) => s.setEventInPlace);
  const placeSustain = useSolfaStore((s) => s.placeSustain);
  const changeEventDuration = useSolfaStore((s) => s.changeEventDuration);
  const addMeasure = useSolfaStore((s) => s.addMeasure);
  const deleteMeasure = useSolfaStore((s) => s.deleteMeasure);
  const deleteEvent = useSolfaStore((s) => s.deleteEvent);
  const undo = useSolfaStore((s) => s.undo);
  const selectEvent = useSolfaStore((s) => s.selectEvent);
  const navigateEvent = useSolfaStore((s) => s.navigateEvent);
  const shiftSelectedEventChromatic = useSolfaStore(
    (s) => s.shiftSelectedEventChromatic,
  );
  const slurStart = useSolfaStore((s) => s.slurStart);
  const clearSlurStart = useSolfaStore((s) => s.clearSlurStart);
  const insertTriplet = useSolfaStore((s) => s.insertTriplet);
  const tieStart = useSolfaStore((s) => s.tieStart);
  const clearTieStart = useSolfaStore((s) => s.clearTieStart);

  const setOctave = useCallback((o) => {
    useSolfaStore.getState().setSelectedOctave(o);
    const st = useSolfaStore.getState();
    if (
      st.selectedPartId !== null &&
      st.selectedMeasureIdx !== null &&
      st.selectedBeatIdx !== null &&
      st.selectedEventIdx !== null
    ) {
      useSolfaStore
        .getState()
        .changeEventOctave(
          st.selectedPartId,
          st.selectedMeasureIdx,
          st.selectedBeatIdx,
          st.selectedEventIdx,
          o,
        );
    }
  }, []);

  const {
    play,
    pause,
    stop,
    seekToBeat,
    seekToSec,
    previewSec,
    seekByBeats,
    seekByBars,
    setTempo: setPbTempo,
    toggleMetronome,
    toggleLoop,
    getCurrentSec,
    getTotalSecs,
    getCurrentTempo,
    setPartVolume,
    setPartMute,
    getPartVolume,
    getPartMuted,
    onPlaying,
    onError,
    onBeat,
    isMetronomeOn,
    isLooping,
    isPaused,
  } = useSolfaPlayback();

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [looping, setLooping] = useState(false);
  const [tempoOverride, setTempoOverride] = useState("");
  const seekBarRef = useRef(null);
  // The key handler below is not re-created on every score edit, so it reaches the (score-bound)
  // seek functions through this ref, which is refreshed on every render.
  const seekApiRef = useRef({});
  seekApiRef.current = { seekToSec, seekByBeats, seekByBars };

  // Subscribe to playback events. NOTE: we deliberately do NOT subscribe to
  // onBeat here — that fires ~60x/sec during playback, and setting state on
  // this (large) component for every tick was what made the playback cursor
  // feel laggy: it forced the whole toolbar/sidebar/menu tree to re-render
  // every frame. Beat-driven UI (the cursor, the seek bar, the beat readout)
  // now subscribes to onBeat directly in small isolated components instead.
  useEffect(() => {
    onPlaying((v) => setIsPlaying(v));
    onError((message) => setPlaybackError(message || ""));
  }, [onPlaying, onError]);

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [showChromatic, setShowChromatic] = useState(false);
  const [showMixer, setShowMixer] = useState(false);
  // Lyrics mode: underline ruler beneath lyrics is hidden by default and
  // only shown while this is toggled on (handy while entering/checking
  // lyric alignment); lyric text itself is always visible either way.
  const [lyricsMode, setLyricsMode] = useState(false);
  const [partVolumes, setPartVolumes] = useState({});
  const [zoom, setZoom] = useState(1.0);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Export state
  const rendererRef = useRef(null);
  const [showExport, setShowExport] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [showScoreInfo, setShowScoreInfo] = useState(false);
  const [showPageSettings, setShowPageSettings] = useState(false);
  const [exportTab, setExportTab] = useState("pdf"); // "pdf" | "audio"
  const [exportBpm, setExportBpm] = useState(score.tempo || 80);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportProg, setExportProg] = useState(0);
  const [exportStatus, setExportStatus] = useState("");

  // ── Get current beat cursor offset ────────────────────────────────────────
  // The cursor within a beat = sum of durations of all events up to and
  // including the selected event. This is where the NEXT note will land.
  function getCursorOffset() {
    if (
      selectedPartId === null ||
      selectedMeasureIdx === null ||
      selectedBeatIdx === null
    )
      return 0;
    const part = score.parts.find((p) => p.id === selectedPartId);
    const beat = migrateMeasure(part?.measures[selectedMeasureIdx])?.beats[
      selectedBeatIdx
    ];
    if (!beat?.events) return 0;
    let offset = 0;
    for (let i = 0; i < beat.events.length; i++) {
      if (i === (selectedEventIdx ?? 0)) return offset;
      offset += beat.events[i].duration;
    }
    return offset;
  }

  // ── Selected event info ────────────────────────────────────────────────────
  const selectedEvent = (() => {
    if (
      selectedPartId === null ||
      selectedMeasureIdx === null ||
      selectedBeatIdx === null ||
      selectedEventIdx === null
    )
      return null;
    const part = score.parts.find((p) => p.id === selectedPartId);
    const beat = migrateMeasure(part?.measures[selectedMeasureIdx])?.beats[
      selectedBeatIdx
    ];
    return beat?.events?.[selectedEventIdx] || null;
  })();
  const dispOct =
    selectedEvent?.type === "note" ? selectedEvent.octave : selOctave;
  const dispDur = selectedEvent ? selectedEvent.duration : selDuration;

  // ── Insert note at current cursor ──────────────────────────────────────────
  // Is the currently selected event a triplet member? If so, its duration
  // (4/3) and tuplet tag must be preserved — placeEvent()'s offset/duration
  // rebuild logic doesn't know about triplets and would corrupt the group.
  // Reads score FRESH from the store rather than the component closure:
  // this is called from the keydown listener, whose effect doesn't list
  // `score` as a dependency, so its closure can go stale right after an
  // action like insertTriplet() changes score without also changing
  // selectedEventIdx (e.g. it's already 0) — which was silently causing
  // the very first triplet slot to miss its tuplet tag entirely.
  function getSelectedEvent() {
    if (
      selectedPartId === null ||
      selectedMeasureIdx === null ||
      selectedBeatIdx === null ||
      selectedEventIdx === null
    )
      return null;
    const freshScore = useSolfaStore.getState().score;
    const part = freshScore.parts.find((p) => p.id === selectedPartId);
    const beat = part?.measures[selectedMeasureIdx]?.beats[selectedBeatIdx];
    return beat?.events?.[selectedEventIdx] || null;
  }

  function doInsert(syllable) {
    if (
      selectedPartId === null ||
      selectedMeasureIdx === null ||
      selectedBeatIdx === null
    )
      return;
    const selEv = getSelectedEvent();
    if (selEv?.tuplet) {
      const st = useSolfaStore.getState();
      setEventInPlace(
        selectedPartId,
        selectedMeasureIdx,
        selectedBeatIdx,
        selectedEventIdx,
        "note",
        syllable,
        st.selectedOctave,
      );
      setTimeout(() => navigateEvent("right"), 0);
      return;
    }
    const offset = getCursorOffset();
    const st = useSolfaStore.getState();
    placeEvent(
      selectedPartId,
      selectedMeasureIdx,
      selectedBeatIdx,
      offset,
      syllable,
      st.selectedDuration,
    );
    // After placing, advance selection to next event
    setTimeout(() => navigateEvent("right"), 0);
  }

  function doRest() {
    if (
      selectedPartId === null ||
      selectedMeasureIdx === null ||
      selectedBeatIdx === null
    )
      return;
    const selEv = getSelectedEvent();
    if (selEv?.tuplet) {
      setEventInPlace(
        selectedPartId,
        selectedMeasureIdx,
        selectedBeatIdx,
        selectedEventIdx,
        "rest",
        null,
        0,
      );
      setTimeout(() => navigateEvent("right"), 0);
      return;
    }
    const offset = getCursorOffset();
    const st = useSolfaStore.getState();
    // Place a rest event (type='rest', no syllable)
    placeEvent(
      selectedPartId,
      selectedMeasureIdx,
      selectedBeatIdx,
      offset,
      null,
      st.selectedDuration,
    );
    setTimeout(() => navigateEvent("right"), 0);
  }

  function doSustain() {
    if (
      selectedPartId === null ||
      selectedMeasureIdx === null ||
      selectedBeatIdx === null
    )
      return;
    const selEv = getSelectedEvent();
    if (selEv?.tuplet) {
      setEventInPlace(
        selectedPartId,
        selectedMeasureIdx,
        selectedBeatIdx,
        selectedEventIdx,
        "sustain",
        null,
        0,
      );
      setTimeout(() => navigateEvent("right"), 0);
      return;
    }
    const offset = getCursorOffset();
    const st = useSolfaStore.getState();
    placeSustain(
      selectedPartId,
      selectedMeasureIdx,
      selectedBeatIdx,
      offset,
      st.selectedDuration,
    );
    setTimeout(() => navigateEvent("right"), 0);
  }

  // Change duration of selected event
  function changeDur(newDur) {
    setSelectedDuration(newDur);
    if (
      selectedPartId !== null &&
      selectedMeasureIdx !== null &&
      selectedBeatIdx !== null &&
      selectedEventIdx !== null
    ) {
      changeEventDuration(
        selectedPartId,
        selectedMeasureIdx,
        selectedBeatIdx,
        selectedEventIdx,
        newDur,
      );
    }
  }

  // ── Keyboard shortcuts ─────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      // A selected mark / navigation marker (D.C., Fine, segno, dynamics …): Delete removes it,
      // Escape deselects it. Checked first so Delete never removes a note by mistake.
      {
        const st = useSolfaStore.getState();
        const sm = st.selectedMarking;
        if (sm && (e.key === "Delete" || e.key === "Backspace")) {
          e.preventDefault();
          if (sm.kind === "nav") st.removeNavigationMarker(sm.id);
          else st.removeMark(sm.id);
          st.clearMarkingSelection();
          return;
        }
        if (sm && e.key === "Escape") {
          st.clearMarkingSelection();
          return;
        }
      }
      if (e.key === "Escape") {
        setInputMode("select");
        clearSlurStart();
        clearTieStart();
        return;
      }
      if (e.key === "n" || e.key === "N") {
        setInputMode("note");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "z") {
        e.preventDefault();
        undo();
        return;
      }
      // Space = play/pause when no beat is selected for note entry
      if (e.key === " " && selectedBeatIdx === null) {
        e.preventDefault();
        isPlaying ? pause() : play();
        return;
      }

      // Duration keys (change toolbar + selected event if any)
      if (e.key === "1") {
        changeDur(1);
        return;
      }
      if (e.key === "2") {
        changeDur(2);
        return;
      }
      if (e.key === "3") {
        changeDur(3);
        return;
      }
      if (e.key === "4") {
        changeDur(4);
        return;
      }

      // Octave
      if (e.key === ",") {
        setOctave(-1);
        return;
      }
      if (e.key === ".") {
        setOctave(0);
        return;
      }
      if (e.key === "'") {
        setOctave(1);
        return;
      }
      if (e.key === "<") {
        setOctave(-2);
        return;
      }
      if (e.key === ">") {
        setOctave(2);
        return;
      }

      // Delete key: remove selected EVENT (replace with rest)
      // Backspace with no event selected: delete the bar
      if (e.key === "Delete") {
        e.preventDefault();
        if (
          selectedPartId !== null &&
          selectedMeasureIdx !== null &&
          selectedBeatIdx !== null &&
          selectedEventIdx !== null
        ) {
          deleteEvent(
            selectedPartId,
            selectedMeasureIdx,
            selectedBeatIdx,
            selectedEventIdx,
          );
        }
        return;
      }
      if (e.key === "Backspace") {
        e.preventDefault();
        // If an event is selected, delete just that event
        if (
          selectedPartId !== null &&
          selectedMeasureIdx !== null &&
          selectedBeatIdx !== null &&
          selectedEventIdx !== null
        ) {
          deleteEvent(
            selectedPartId,
            selectedMeasureIdx,
            selectedBeatIdx,
            selectedEventIdx,
          );
        } else {
          // Nothing selected — delete the whole bar
          deleteMeasure();
        }
        return;
      }

      // Bar management — 'b' (not 'm') so plain 'm' is free to insert the
      // 'm' (mi) syllable like every other diatonic letter key does.
      // ('n' was the first choice, but it's already bound above to
      // setInputMode("note") — reusing it would've just shadowed that
      // instead of fixing a shadowing problem.)
      if (e.key === "b" || e.key === "B") {
        addMeasure();
        return;
      }
      // Move the PLAYBACK position (like MuseScore): while playing, ←/→ step one beat and
      // Shift+←/→ one bar; Alt+←/→ (Alt+Shift for a bar) do the same whether playing or not.
      // Otherwise the arrows keep moving the note selection as before.
      if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        (isPlaying || e.altKey) &&
        !e.ctrlKey &&
        !e.metaKey
      ) {
        e.preventDefault();
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (e.shiftKey) seekApiRef.current.seekByBars(dir);
        else seekApiRef.current.seekByBeats(dir);
        return;
      }
      if (e.key === "Home" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        seekApiRef.current.seekToSec(0);
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateEvent("right");
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateEvent("left");
        return;
      }
      // Alt+Up/Down shifts the selected note's pitch through the full
      // chromatic scale (d, de, r, ri, m, f, fe, s, se, l, ta, t) — checked
      // before the plain ArrowUp/Down below, which instead moves the
      // selection to the part above/below and is unchanged.
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        shiftSelectedEventChromatic(1);
        return;
      }
      if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        shiftSelectedEventChromatic(-1);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        navigateEvent("down");
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        navigateEvent("up");
        return;
      }

      // Note entry (always available if a beat is selected)
      if (selectedBeatIdx !== null) {
        const map = { d: "d", r: "r", m: "m", f: "f", s: "s", l: "l", t: "t" };
        if (map[e.key?.toLowerCase()]) {
          e.preventDefault();
          doInsert(map[e.key.toLowerCase()]);
          return;
        }
        if (e.key === "-") {
          doSustain();
          return;
        }
        if (e.key === " ") {
          e.preventDefault();
          doRest();
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    inputMode,
    selectedPartId,
    selectedMeasureIdx,
    selectedBeatIdx,
    selectedEventIdx,
    selDuration,
    isPlaying,
  ]);

  async function saveToCloud() {
    if (!user) {
      try {
        localStorage.setItem(
          "faithscore_solfa_autosave",
          JSON.stringify({ ...score, _savedAt: Date.now() }),
        );
        setSaveMsg("Saved ✓");
        useSolfaStore.getState().markSaved();
        setTimeout(() => setSaveMsg(""), 3000);
        return true;
      } catch {
        setSaveMsg("Save failed");
        return false;
      }
    }
    setSaving(true);
    setSaveMsg("");
    try {
      const payload = {
        user_id: user.id,
        title: score.title || "Untitled",
        data: score,
      };
      if (score._cloudId) {
        await supabase
          .from("scores")
          .update({ ...payload, updated_at: new Date().toISOString() })
          .eq("id", score._cloudId)
          .eq("user_id", user.id);
      } else {
        const { data } = await supabase
          .from("scores")
          .insert([payload])
          .select("id")
          .single();
        if (data?.id) useSolfaStore.getState().setCloudId(data.id);
      }
      setSaveMsg("Saved ✓");
      useSolfaStore.getState().markSaved();
      setTimeout(() => setSaveMsg(""), 3000);
      setSaving(false);
      return true;
    } catch {
      setSaveMsg("Save failed");
      setSaving(false);
      return false;
    }
  }

  // Let the app shell save this score (the "Unsaved changes → Save and
  // continue" dialog) without reaching into this component.
  useEffect(() => {
    saveRegistry.solfa = saveToCloud;
    return () => {
      if (saveRegistry.solfa === saveToCloud) saveRegistry.solfa = null;
    };
  });

  const comboInfo = VOICE_COMBOS[score.voiceCombo] || VOICE_COMBOS.satb;
  const currentTS = `${score.timeSignature?.beats || 4}/${score.timeSignature?.beatType || 4}`;

  const posDisp = (() => {
    if (selectedBeatIdx === null || selectedMeasureIdx === null) return "";
    const part = score.parts.find((p) => p.id === selectedPartId);
    const realNo =
      (part?.measures || [])
        .slice(0, selectedMeasureIdx + 1)
        .filter((m) => m.kind !== "text").length;
    const beat = migrateMeasure(part?.measures[selectedMeasureIdx])?.beats[
      selectedBeatIdx
    ];
    const used = beat?.events?.reduce((s, e) => s + e.duration, 0) || 0;
    const free = 4 - used;
    return `Bar ${realNo} · Beat ${selectedBeatIdx + 1} · ${free} quarter${free === 1 ? "" : "s"} free`;
  })();

  const Sep = () => (
    <div
      style={{ width: 1, height: 20, background: "#e5e7eb", flexShrink: 0 }}
    />
  );
  const abtn = (active, color = "#2563eb") => ({
    padding: "3px 9px",
    fontSize: 12,
    fontWeight: active ? 700 : 500,
    border: `1px solid ${active ? color : "#d1d5db"}`,
    background: active ? color + "18" : "white",
    color: active ? color : "#374151",
    borderRadius: 5,
    cursor: "pointer",
    transition: "all 0.1s",
    whiteSpace: "nowrap",
  });

  return (
    <div
      style={{
        height: "100vh",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        background: "#f3f4f6",
        fontFamily: "var(--font-ui)",
      }}
    >
      {/* ── Sticky top chrome: menu bar + toolbar + playback bar, pinned as one unit ── */}
      <div style={{ position: "sticky", top: 0, zIndex: 50, flexShrink: 0 }}>
        {/* ── Menu bar ── */}
        <div
          style={{
            background: "white",
            borderBottom: "1px solid #e5e7eb",
            display: "flex",
            alignItems: "center",
            height: 42,
            padding: "0 12px",
            gap: 8,
            flexShrink: 0,
            boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
          }}
        >
          <button
            onClick={onGoHome}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "3px 8px",
              borderRadius: 5,
              fontWeight: 700,
              fontSize: 13,
              color: "#2563eb",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "#eff6ff")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
          >
            <img
              src={`${import.meta.env.BASE_URL}FaithScore_logo.png`}
              alt=""
              style={{ height: 20, width: "auto" }}
            />
          </button>

          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: 4,
              background: "#fef3c7",
              color: "#92400e",
              letterSpacing: "0.05em",
            }}
          >
            SOLFA · {comboInfo.label}
          </span>
          <Sep />

          <input
            value={score.title}
            onChange={(e) => setTitle(e.target.value)}
            style={{
              border: "none",
              borderBottom: "1px solid #d1d5db",
              outline: "none",
              fontSize: 14,
              fontWeight: 600,
              color: "#1e2433",
              width: 180,
              background: "transparent",
            }}
            placeholder="Score title"
          />

          <input
            value={score.composer || ""}
            onChange={(e) => setComposer(e.target.value)}
            style={{
              border: "none",
              borderBottom: "1px solid #e5e7eb",
              outline: "none",
              fontSize: 12,
              fontStyle: "italic",
              color: "#6b7280",
              width: 140,
              background: "transparent",
            }}
            placeholder="Composer name"
          />

          <button
            onClick={() => setShowScoreInfo(true)}
            title="Score info (arranger, copyright, CCLI song #)"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 24,
              height: 24,
              border: "none",
              borderRadius: 6,
              background: "transparent",
              color: "#9ca3af",
              cursor: "pointer",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "#f3f4f6";
              e.currentTarget.style.color = "#6b7280";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "#9ca3af";
            }}
          >
            <Info size={14} strokeWidth={2} />
          </button>

          <button
            onClick={() => setShowPageSettings(true)}
            title="Page settings (page size, margins)"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 24,
              height: 24,
              border: "none",
              borderRadius: 6,
              background: "transparent",
              color: "#9ca3af",
              cursor: "pointer",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "#f3f4f6";
              e.currentTarget.style.color = "#6b7280";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "#9ca3af";
            }}
          >
            <Ruler size={14} strokeWidth={2} />
          </button>
          <ThemeToggle size={24} bare />

          <div style={{ flex: 1 }} />

          {posDisp && (
            <span
              style={{
                fontSize: 10,
                color: "#6b7280",
                fontFamily: "var(--font-mono)",
                background: "#f3f4f6",
                padding: "2px 7px",
                borderRadius: 3,
              }}
            >
              {posDisp}
            </span>
          )}

          <button
            onClick={undo}
            title="Undo (Ctrl+Z)"
            style={{
              width: 28,
              height: 28,
              border: "1px solid #e5e7eb",
              borderRadius: 5,
              background: "white",
              cursor: "pointer",
              fontSize: 13,
              color: "#6b7280",
            }}
          >
            ↩
          </button>

          <button
            onClick={() => setZoom((z) => Math.max(0.5, z - 0.1))}
            style={{
              width: 24,
              height: 24,
              border: "1px solid #e5e7eb",
              borderRadius: 4,
              background: "white",
              cursor: "pointer",
              fontSize: 14,
              color: "#6b7280",
            }}
          >
            −
          </button>
          <span
            style={{
              fontSize: 11,
              color: "#9ca3af",
              minWidth: 32,
              textAlign: "center",
            }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(2, z + 0.1))}
            style={{
              width: 24,
              height: 24,
              border: "1px solid #e5e7eb",
              borderRadius: 4,
              background: "white",
              cursor: "pointer",
              fontSize: 14,
              color: "#6b7280",
            }}
          >
            +
          </button>
          <Sep />

          {saveMsg && (
            <span
              style={{
                fontSize: 11,
                color: saveMsg.includes("fail") ? "#dc2626" : "#16a34a",
              }}
            >
              {saveMsg}
            </span>
          )}

          {/* Publish button */}
          <button
            onClick={() => setShowPublish(true)}
            title="Publish to FaithLibrary"
            style={{
              padding: "4px 12px",
              fontSize: 12,
              fontWeight: 600,
              background: "#2563eb",
              color: "white",
              border: "none",
              borderRadius: 6,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <UploadCloud size={13} strokeWidth={2} />
            Publish
          </button>

          {/* Export button */}
          <button
            onClick={() => {
              setExportBpm(score.tempo || 80);
              setExportStatus("");
              setExportProg(0);
              setShowExport(true);
            }}
            title="Download PDF or Audio"
            style={{
              padding: "4px 12px",
              fontSize: 12,
              fontWeight: 600,
              background: "white",
              color: "#374151",
              border: "1px solid #d1d5db",
              borderRadius: 6,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Download size={13} strokeWidth={2} /> Export
          </button>

          {/* Convert to Staff button */}
          {onConvertToStaff && (
            <button
              onClick={() => onConvertToStaff(score)}
              title="Convert this sol-fa score to standard staff notation"
              style={{
                padding: "4px 12px",
                fontSize: 12,
                fontWeight: 600,
                background: "white",
                color: "#374151",
                border: "1px solid #d1d5db",
                borderRadius: 6,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <Music4 size={13} strokeWidth={2} /> Convert to Staff
            </button>
          )}

          <button
            onClick={saveToCloud}
            disabled={saving || !user}
            style={{
              padding: "4px 14px",
              fontSize: 12,
              fontWeight: 600,
              background: saving ? "#93c5fd" : "#2563eb",
              color: "white",
              border: "none",
              borderRadius: 6,
              cursor: saving || !user ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {saving ? (
              "Saving…"
            ) : (
              <>
                <Cloud size={13} strokeWidth={2} /> Save
              </>
            )}
          </button>

          {user && (
            <div
              style={{
                width: 26,
                height: 26,
                borderRadius: "50%",
                background: "linear-gradient(135deg,#2563eb,#7c3aed)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 11,
                fontWeight: 700,
                color: "white",
              }}
            >
              {(user.user_metadata?.full_name ||
                user.email ||
                "?")[0].toUpperCase()}
            </div>
          )}
        </div>

        {/* ── Input toolbar ── */}
        <div
          style={{
            background: "white",
            borderBottom: "1px solid #e5e7eb",
            padding: "5px 14px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            flexShrink: 0,
          }}
        >
          {/* Mode */}
          <div style={{ display: "flex", gap: 3 }}>
            <button
              style={abtn(inputMode === "select")}
              onClick={() => setInputMode("select")}
              title="Esc"
            >
              ○ Select
            </button>
            <button
              style={abtn(inputMode === "note", "#16a34a")}
              onClick={() => setInputMode("note")}
              title="N"
            >
              ● Note
            </button>
            <button
              style={abtn(inputMode === "slur", "#7c3aed")}
              onClick={() => {
                if (inputMode === "slur") {
                  setInputMode("select");
                  clearSlurStart();
                } else {
                  setInputMode("slur");
                }
              }}
              title="Draw a slur: click first note, then last note. Click slur to delete."
            >
              ⌒ Slur
            </button>
            <button
              style={abtn(inputMode === "tie", "#0d9488")}
              onClick={() => {
                if (inputMode === "tie") {
                  setInputMode("select");
                  clearTieStart();
                } else {
                  setInputMode("tie");
                }
              }}
              title="Tie two notes of the SAME pitch: click the first, then the second. Click a tie to delete."
            >
              ⌣ Tie
            </button>
            <button
              style={abtn(false, "#b45309")}
              disabled={selectedBeatIdx === null}
              onClick={() => {
                if (
                  selectedPartId != null &&
                  selectedMeasureIdx != null &&
                  selectedBeatIdx != null
                ) {
                  insertTriplet(
                    selectedPartId,
                    selectedMeasureIdx,
                    selectedBeatIdx,
                  );
                }
              }}
              title="Triplet: select a beat, then click to split it into 3 equal parts (d'r'm)"
            >
              ³ Triplet
            </button>
          </div>
          {inputMode === "slur" && (
            <span
              style={{
                fontSize: 10,
                color: "#7c3aed",
                fontWeight: 600,
                fontStyle: "italic",
              }}
            >
              {slurStart
                ? "Click the ending note →"
                : "Click the starting note →"}
            </span>
          )}
          {inputMode === "tie" && (
            <span
              style={{
                fontSize: 10,
                color: "#0d9488",
                fontWeight: 600,
                fontStyle: "italic",
              }}
            >
              {tieStart
                ? "Click the SAME pitch to tie to →"
                : "Click the starting note →"}
            </span>
          )}
          <Sep />

          {/* Syllables */}
          <div style={{ display: "flex", gap: 2, alignItems: "center" }}>
            {SYLLABLES.map((syl) => (
              <button
                key={syl}
                onClick={() => doInsert(syl)}
                title={`Insert ${syl} (key: ${syl})`}
                style={{
                  width: 26,
                  height: 26,
                  border: "1px solid #d1d5db",
                  borderRadius: 4,
                  cursor: "pointer",
                  background: "white",
                  fontSize: 14,
                  fontWeight: 600,
                  color: "#1e2433",
                  fontFamily: FONT_SCORE,
                }}
              >
                {syl}
              </button>
            ))}
            <button
              onClick={() => setShowChromatic((v) => !v)}
              style={{
                padding: "0 7px",
                height: 26,
                border: "1px solid #d1d5db",
                borderRadius: 4,
                cursor: "pointer",
                background: showChromatic ? "#fef3c7" : "white",
                fontSize: 10,
                color: "#6b7280",
              }}
            >
              ♯♭
            </button>
            {showChromatic &&
              CHROMATIC.map((syl) => (
                <button
                  key={syl}
                  onClick={() => doInsert(syl)}
                  style={{
                    padding: "0 7px",
                    height: 26,
                    border: "1px solid #fbbf24",
                    borderRadius: 4,
                    cursor: "pointer",
                    background: "#fef3c7",
                    fontSize: 12,
                    fontWeight: 600,
                    color: "#92400e",
                    fontFamily: FONT_SCORE,
                  }}
                >
                  {syl}
                </button>
              ))}
          </div>
          <Sep />

          <button
            onClick={doRest}
            title="Rest — blank space (Space)"
            style={{ ...abtn(false), padding: "3px 10px" }}
          >
            ○ Rest
          </button>
          <button
            onClick={doSustain}
            title="Hold/sustain dash (key –)"
            style={{
              ...abtn(false),
              padding: "3px 10px",
              fontFamily: FONT_SCORE,
            }}
          >
            – Hold
          </button>
          <Sep />

          {/* Duration — this changes both new notes AND selected existing event */}
          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
            <span style={{ fontSize: 10, color: "#6b7280", fontWeight: 600 }}>
              Duration:
            </span>
            {[4, 3, 2, 1].map((d) => {
              const info = DUR_LABELS[d];
              const active = dispDur === d;
              return (
                <button
                  key={d}
                  onClick={() => changeDur(d)}
                  title={`${info.desc} (key ${d})`}
                  style={{
                    ...abtn(active),
                    minWidth: 40,
                    fontFamily: FONT_SCORE,
                    fontSize: 12,
                  }}
                >
                  <span title={info.desc}>{info.sym}</span>
                </button>
              );
            })}
          </div>
          <Sep />

          {/* Octave */}
          <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
            <span style={{ fontSize: 10, color: "#6b7280" }}>Oct:</span>
            {OCTAVE_LEVELS.map((o) => (
              <button
                key={o}
                onClick={() => setOctave(o)}
                style={{
                  minWidth: 32,
                  height: 28,
                  padding: "0 4px",
                  border: `1px solid ${dispOct === o ? "#2563eb" : "#d1d5db"}`,
                  borderRadius: 4,
                  cursor: "pointer",
                  background: dispOct === o ? "#eff6ff" : "white",
                  color: dispOct === o ? "#2563eb" : "#374151",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <OctLabel o={o} />
              </button>
            ))}
          </div>
          <Sep />

          {/* Key — read-only display of the score's starting key. Mid-score
            modulations are inserted per-bar via the sidebar (select a bar
            → Key Signature), not changed globally here. */}
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span
              style={{ fontSize: 10, color: "#6b7280", fontStyle: "italic" }}
            >
              Doh=
            </span>
            <span
              title="This is the score's starting key and can't be changed once composing has begun. To modulate partway through the piece, select the exact note where the modulation should pivot and use Key Signature in the sidebar."
              style={{
                fontSize: 12,
                border: "1px solid #e5e7eb",
                borderRadius: 5,
                padding: "3px 8px",
                background: "#f9fafb",
                color: "#6b7280",
                cursor: "default",
              }}
            >
              {score.key || "C"}
            </span>
          </div>
          <Sep />

          {/* Time signature — read-only display of the score's starting
            meter. Mid-score changes are inserted per-bar via the sidebar
            (select a bar → Time Signature), not changed globally here. */}
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 10, color: "#6b7280" }}>Time:</span>
            <span
              title="This is the score's starting time signature and can't be changed once composing has begun. To change the meter partway through the piece, select a bar and use Time Signature in the sidebar."
              style={{
                fontSize: 12,
                border: "1px solid #e5e7eb",
                borderRadius: 5,
                padding: "3px 8px",
                background: "#f9fafb",
                color: "#6b7280",
                cursor: "default",
              }}
            >
              {currentTS}
            </span>
          </div>
          <Sep />

          <button
            onClick={addMeasure}
            title="Add bar (M)"
            style={{ ...abtn(false), padding: "3px 9px", fontSize: 11 }}
          >
            + Bar
          </button>
          <button
            onClick={() => deleteMeasure()}
            title="Delete selected bar (− Bar button always deletes bar, not note)"
            style={{
              padding: "3px 9px",
              fontSize: 11,
              fontWeight: 500,
              border: "1px solid #fca5a5",
              borderRadius: 5,
              background: "#fef2f2",
              color: "#dc2626",
              cursor: "pointer",
            }}
          >
            − Bar
          </button>
          <Sep />

          <button
            onClick={() => setLyricsMode((v) => !v)}
            title="Lyrics mode: show/hide the lyric underline"
            style={{
              padding: "3px 9px",
              fontSize: 11,
              fontWeight: 500,
              border: lyricsMode ? "1px solid #2563eb" : "1px solid #d1d5db",
              borderRadius: 5,
              background: lyricsMode ? "#2563eb" : "white",
              color: lyricsMode ? "white" : "#374151",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Mic size={13} strokeWidth={2} /> Lyrics Mode
          </button>
        </div>

        {/* ── Transport / Playback bar (pinned directly below toolbar) ── */}
        <div
          style={{
            background: "#1e2433",
            padding: "6px 16px",
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexShrink: 0,
          }}
        >
          {/* Play / Pause / Stop */}
          <button
            onClick={() => {
              isPlaying ? pause() : play();
            }}
            title={isPlaying ? "Pause (Space)" : "Play (Space)"}
            style={{
              width: 36,
              height: 36,
              borderRadius: "50%",
              border: "none",
              cursor: "pointer",
              background: isPlaying ? "#f59e0b" : "#22c55e",
              color: "white",
              fontSize: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {isPlaying ? "⏸" : "▶"}
          </button>

          <button
            onClick={stop}
            title="Stop"
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              border: "none",
              cursor: "pointer",
              background: "#374151",
              color: "white",
              fontSize: 14,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            ⏹
          </button>

          {/* Seek bar — isolated: updates live at ~60fps without re-rendering the rest of the app */}
          <PlaybackSeekBar
            seekBarRef={seekBarRef}
            onBeat={onBeat}
            getCurrentSec={getCurrentSec}
            getTotalSecs={getTotalSecs}
            seekToSec={seekToSec}
            previewSec={previewSec}
            seekByBeats={seekByBeats}
            seekByBars={seekByBars}
          />

          {/* Tempo */}
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 10, color: "#9ca3af" }}>♩=</span>
            <input
              type="number"
              min={20}
              max={300}
              value={tempoOverride || score.tempo || 80}
              onChange={(e) => {
                const v = e.target.value;
                setTempoOverride(v);
                const n = Number(v);
                if (n >= 20 && n <= 300) setPbTempo(n);
              }}
              style={{
                width: 48,
                background: "#374151",
                border: "1px solid #4b5563",
                borderRadius: 4,
                color: "white",
                fontSize: 11,
                textAlign: "center",
                padding: "2px 4px",
                outline: "none",
              }}
            />
          </div>

          {/* Metronome */}
          <button
            onClick={() => {
              const v = toggleMetronome();
              setMetronomeOn(v);
            }}
            title="Toggle metronome"
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              background: metronomeOn ? "#2563eb" : "#374151",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Metronome size={16} strokeWidth={1.75} />
          </button>

          {/* Loop */}
          <button
            onClick={() => {
              const v = toggleLoop();
              setLooping(v);
            }}
            title="Loop"
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              background: looping ? "#2563eb" : "#374151",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Repeat size={15} strokeWidth={2} />
          </button>

          <span
            title="Uses the same FluidR3 sound engine as ScoreApp, with SATB instruments assigned by voice"
            style={{ color: "#d1d5db", fontSize: 11, whiteSpace: "nowrap" }}
          >
            ScoreApp voices
          </span>

          {/* Mixer toggle */}
          <button
            onClick={() => setShowMixer((v) => !v)}
            title="Part volume mixer"
            style={{
              width: 32,
              height: 32,
              borderRadius: 6,
              border: "none",
              cursor: "pointer",
              background: showMixer ? "#2563eb" : "#374151",
              color: "white",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SlidersHorizontal size={15} strokeWidth={1.75} />
          </button>

          {/* Beat position indicator — isolated, updates without re-rendering the app */}
          <PlaybackBeatReadout onBeat={onBeat} />
        </div>
      </div>
      {/* end sticky top chrome */}

      {playbackError && (
        <div
          role="alert"
          style={{
            background: "#fef2f2",
            borderBottom: "1px solid #fecaca",
            color: "#991b1b",
            padding: "6px 14px",
            fontSize: 12,
            flexShrink: 0,
          }}
        >
          Playback issue: {playbackError}
        </div>
      )}

      {/* ── Info bar ── */}
      <div
        style={{
          background: "#f0f9ff",
          borderBottom: "1px solid #bae6fd",
          padding: "3px 14px",
          fontSize: 10,
          color: "#0369a1",
          flexShrink: 0,
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <span>
          <strong>Duration keys:</strong> 4=whole · 3=¾ beat · 2=half ·
          1=quarter
        </span>
        <span style={{ borderLeft: "1px solid #bae6fd", paddingLeft: 12 }}>
          <strong>To change a note's duration:</strong> click the note → press
          1/2/3/4
        </span>
        <span style={{ borderLeft: "1px solid #bae6fd", paddingLeft: 12 }}>
          <strong>Lyrics:</strong> click the underline below a note
        </span>
        <span style={{ borderLeft: "1px solid #bae6fd", paddingLeft: 12 }}>
          <strong>Keys:</strong> d r m f s l t · – · Space · ← → ↑ ↓ · M=+bar ·
          Del=delete note · ⌫=delete bar
        </span>
      </div>

      {/* ── Mixer panel (per-part volume + preset info) ── */}
      {showMixer && (
        <div
          style={{
            background: "#111827",
            borderBottom: "1px solid #374151",
            padding: "10px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
            flexShrink: 0,
          }}
        >
          {/* Shared playback description */}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 11, color: "#6ee7b7", fontWeight: 700 }}>
              ScoreApp voices
            </span>
            <span style={{ fontSize: 10, color: "#6b7280" }}>
              Shared FluidR3 sound engine; S/A/T/B parts use their corresponding ScoreApp voice instruments.
            </span>
          </div>

          {/* Per-part sliders */}
          <div
            style={{
              display: "flex",
              gap: 20,
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            {(score.parts || []).map((part) => {
              const vol = partVolumes[part.id] ?? 100;
              const muted = vol === 0;
              return (
                <div
                  key={part.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 4,
                    background: "#1f2937",
                    borderRadius: 8,
                    padding: "8px 10px",
                    minWidth: 64,
                  }}
                >
                  {/* Part label */}
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: "#e5e7eb",
                      fontFamily: FONT_SCORE,
                    }}
                  >
                    {part.label}
                  </span>

                  {/* Vertical volume slider */}
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={vol}
                    orient="vertical"
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setPartVolumes((pv) => ({ ...pv, [part.id]: v }));
                      setPartVolume(part.id, v);
                      setPartMute(part.id, v === 0);
                    }}
                    style={{
                      writingMode: "vertical-lr",
                      direction: "rtl",
                      WebkitAppearance: "slider-vertical",
                      width: 28,
                      height: 80,
                      accentColor: muted ? "#dc2626" : "#22c55e",
                      cursor: "pointer",
                    }}
                  />

                  {/* Level % */}
                  <span
                    style={{
                      fontSize: 9,
                      color: muted ? "#dc2626" : "#6ee7b7",
                      fontFamily: "var(--font-mono)",
                      fontWeight: 700,
                    }}
                  >
                    {muted ? "MUTE" : `${vol}%`}
                  </span>

                  {/* Mute button */}
                  <button
                    onClick={() => {
                      const newVol = muted ? 80 : 0;
                      setPartVolumes((pv) => ({ ...pv, [part.id]: newVol }));
                      setPartVolume(part.id, newVol);
                      setPartMute(part.id, newVol === 0);
                    }}
                    style={{
                      width: 40,
                      height: 20,
                      borderRadius: 4,
                      border: "none",
                      cursor: "pointer",
                      fontSize: 9,
                      fontWeight: 700,
                      background: muted ? "#dc2626" : "#374151",
                      color: "white",
                    }}
                  >
                    {muted ? "UNMUTE" : "MUTE"}
                  </button>
                </div>
              );
            })}

            {/* Master volume */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 4,
                background: "#1a2744",
                borderRadius: 8,
                padding: "8px 10px",
                minWidth: 64,
                border: "1px solid #2563eb33",
              }}
            >
              <span style={{ fontSize: 10, fontWeight: 700, color: "#93c5fd" }}>
                MASTER
              </span>
              <input
                type="range"
                min={-20}
                max={6}
                defaultValue={0}
                orient="vertical"
                onChange={(e) => {
                  Tone.getDestination().volume.value = Number(e.target.value);
                }}
                style={{
                  writingMode: "vertical-lr",
                  direction: "rtl",
                  WebkitAppearance: "slider-vertical",
                  width: 28,
                  height: 80,
                  accentColor: "#3b82f6",
                  cursor: "pointer",
                }}
              />
              <span
                style={{
                  fontSize: 9,
                  color: "#93c5fd",
                  fontFamily: "var(--font-mono)",
                }}
              >
                VOL
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ── Main area: Sidebar + Score canvas ── */}
      <div
        style={{ display: "flex", flex: 1, overflow: "hidden", minHeight: 0 }}
      >
        {/* Sidebar — normal flow, fills height of this flex row */}
        <SolfaSidebar
          collapsed={sidebarCollapsed}
          setCollapsed={setSidebarCollapsed}
          zoom={zoom}
          setZoom={setZoom}
        />

        {/* ── Score canvas ── */}
        <main
          style={{
            flex: 1,
            overflowY: "auto",
            overflowX: "hidden",
            background: "#e5e7eb",
            padding: "24px",
          }}
        >
          <div
            style={{
              transform: `scale(${zoom})`,
              transformOrigin: "top center",
              minHeight: `${1200 * zoom}px`,
            }}
          >
            <div
              style={{
                background: "white",
                maxWidth: 1100,
                margin: "0 auto",
                minHeight: 1200,
                padding: "48px 32px",
                boxShadow: "0 4px 20px rgba(0,0,0,0.1)",
                borderRadius: 4,
                boxSizing: "border-box",
              }}
            >
              <div
                style={{
                  textAlign: "center",
                  marginBottom: 24,
                  paddingBottom: 12,
                  borderBottom: "2px solid #1e2433",
                }}
              >
                <div
                  style={{
                    fontSize: 26,
                    fontWeight: 700,
                    fontFamily: FONT_SCORE,
                    color: "#111",
                  }}
                >
                  {score.title || "Untitled Score"}
                </div>
                {score.composer && (
                  <div
                    style={{
                      fontSize: 13,
                      color: "#555",
                      textAlign: "right",
                      fontFamily: FONT_SCORE,
                      margin: "4px 0 0",
                    }}
                  >
                    {score.composer}
                  </div>
                )}
              </div>

              <SolfaRenderer
                ref={rendererRef}
                onBeat={onBeat}
                lyricsMode={lyricsMode}
                onSelectEvent={(partId, mIdx, bi, ei) => {
                  useSolfaStore.getState().selectEvent(partId, mIdx, bi, ei);
                }}
              />
            </div>
          </div>
        </main>
      </div>
      {/* ── Score Info Modal ── */}
      {/* Arranger/copyright/CCLI — set once per score, rarely touched again.
          Title and Composer stay inline above (edited far more often); this
          covers the rest of the publishing metadata, printed under the
          title on page 1 (arranger) and in a small footer on every page of
          Print / PDF output (copyright + CCLI song #). */}
      {showScoreInfo && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 200,
            background: "rgba(0,0,0,0.35)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => setShowScoreInfo(false)}
        >
          <div
            style={{
              background: "white",
              borderRadius: 10,
              width: 360,
              padding: "18px 20px 16px",
              boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: "#111827",
                marginBottom: 14,
              }}
            >
              Score info
            </div>

            {[
              {
                label: "Arranger",
                key: "arranger",
                set: setArranger,
                placeholder: "e.g. Arr. Jane Doe",
              },
              {
                label: "Copyright",
                key: "copyright",
                set: setCopyright,
                placeholder: "e.g. © 2026 Jane Doe. All rights reserved.",
              },
              {
                label: "CCLI Song #",
                key: "ccli",
                set: setCcli,
                placeholder: "e.g. 1234567",
              },
            ].map((f) => (
              <div key={f.key} style={{ marginBottom: 12 }}>
                <label
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    color: "#374151",
                    marginBottom: 4,
                    fontWeight: 600,
                  }}
                >
                  {f.label}
                </label>
                <input
                  type="text"
                  value={score[f.key] || ""}
                  placeholder={f.placeholder}
                  onChange={(e) => f.set(e.target.value)}
                  style={{
                    width: "100%",
                    fontSize: 12.5,
                    border: "1px solid #d1d5db",
                    borderRadius: 6,
                    padding: "6px 8px",
                    color: "#111827",
                    boxSizing: "border-box",
                  }}
                />
              </div>
            ))}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 4,
              }}
            >
              <button
                onClick={() => setShowScoreInfo(false)}
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  padding: "7px 16px",
                  borderRadius: 7,
                  border: "1px solid #2563eb",
                  background: "#2563eb",
                  color: "white",
                  cursor: "pointer",
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Page Settings Modal ── */}
      {/* Mirrors the staff app's PageSettingsModal (App.jsx) exactly — same
          fields, same layout, same PAGE_SIZES_MM options — just wired to
          useSolfaStore instead of useScoreStore, since the two apps keep
          separate score objects. Controls page size + margins used by both
          Print and the one-click Publish PDF (see resolvePageGeometry() in
          exportSolfa.js). */}
      {showPageSettings &&
        (() => {
          const ps = score.pageSettings || {
            size: "A4",
            marginTop: 8,
            marginBottom: 8,
            marginSide: 10,
          };
          const dims = PAGE_SIZES_MM[ps.size] || PAGE_SIZES_MM.A4;
          const field = (label, key, min, max) => (
            <label
              key={key}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                fontSize: 12.5,
                color: "#374151",
                marginBottom: 8,
              }}
            >
              {label}
              <input
                type="number"
                min={min}
                max={max}
                step={1}
                value={ps[key]}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (!isNaN(v))
                    setPageSettings({ [key]: Math.max(min, Math.min(max, v)) });
                }}
                style={{
                  width: 70,
                  fontSize: 12.5,
                  border: "1px solid #d1d5db",
                  borderRadius: 6,
                  padding: "4px 8px",
                  textAlign: "right",
                }}
              />
            </label>
          );
          return (
            <div
              onClick={() => setShowPageSettings(false)}
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 200,
                background: "rgba(0,0,0,0.35)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  background: "white",
                  borderRadius: 10,
                  width: 340,
                  padding: "18px 20px 16px",
                  boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
                }}
              >
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    color: "#111827",
                    marginBottom: 14,
                  }}
                >
                  Page settings
                </div>

                <label
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    color: "#374151",
                    marginBottom: 6,
                    fontWeight: 600,
                  }}
                >
                  Page size
                </label>
                <select
                  value={ps.size}
                  onChange={(e) => setPageSettings({ size: e.target.value })}
                  style={{
                    width: "100%",
                    fontSize: 12.5,
                    border: "1px solid #d1d5db",
                    borderRadius: 6,
                    padding: "6px 8px",
                    marginBottom: 14,
                    color: "#111827",
                  }}
                >
                  {Object.keys(PAGE_SIZES_MM).map((k) => (
                    <option key={k} value={k}>
                      {k} ({PAGE_SIZES_MM[k].w}×{PAGE_SIZES_MM[k].h}mm)
                    </option>
                  ))}
                </select>

                <div
                  style={{
                    fontSize: 12.5,
                    color: "#374151",
                    marginBottom: 8,
                    fontWeight: 600,
                  }}
                >
                  Density
                </div>
                <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
                  {[
                    {
                      label: "Compact",
                      marginTop: 6,
                      marginBottom: 6,
                      marginSide: 6,
                    },
                    {
                      label: "Normal",
                      marginTop: 8,
                      marginBottom: 8,
                      marginSide: 10,
                    },
                    {
                      label: "Spacious",
                      marginTop: 14,
                      marginBottom: 14,
                      marginSide: 18,
                    },
                  ].map((preset) => {
                    const isActive =
                      ps.marginTop === preset.marginTop &&
                      ps.marginBottom === preset.marginBottom &&
                      ps.marginSide === preset.marginSide;
                    return (
                      <button
                        key={preset.label}
                        onClick={() =>
                          setPageSettings({
                            marginTop: preset.marginTop,
                            marginBottom: preset.marginBottom,
                            marginSide: preset.marginSide,
                          })
                        }
                        title={`Top/Bottom ${preset.marginTop}mm, Left/Right ${preset.marginSide}mm`}
                        style={{
                          flex: 1,
                          fontSize: 11.5,
                          fontWeight: 600,
                          padding: "6px 0",
                          borderRadius: 6,
                          cursor: "pointer",
                          border: isActive
                            ? "1px solid #2563eb"
                            : "1px solid #d1d5db",
                          background: isActive ? "#eff6ff" : "white",
                          color: isActive ? "#2563eb" : "#374151",
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div
                  style={{
                    fontSize: 10.5,
                    color: "#9ca3af",
                    marginTop: -8,
                    marginBottom: 14,
                    lineHeight: 1.4,
                  }}
                >
                  Presets set the margins below — more page taken up by margin
                  means fewer measures fit per line at the same note size, and
                  vice versa. Tune the individual numbers below for anything in
                  between.
                </div>

                <div
                  style={{
                    fontSize: 12.5,
                    color: "#374151",
                    marginBottom: 8,
                    fontWeight: 600,
                  }}
                >
                  Margins (mm)
                </div>
                {field("Top", "marginTop", 0, 50)}
                {field("Bottom", "marginBottom", 0, 50)}
                {field("Left / Right", "marginSide", 0, 50)}

                <div
                  style={{
                    fontSize: 10.5,
                    color: "#9ca3af",
                    margin: "10px 0 16px",
                    lineHeight: 1.4,
                  }}
                >
                  Usable print area:{" "}
                  {Math.max(0, dims.w - ps.marginSide * 2).toFixed(0)} ×{" "}
                  {Math.max(0, dims.h - ps.marginTop - ps.marginBottom).toFixed(
                    0,
                  )}{" "}
                  mm. Applies to Print and Publish PDF.
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: 8,
                  }}
                >
                  <button
                    onClick={() => setShowPageSettings(false)}
                    style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      padding: "7px 16px",
                      borderRadius: 7,
                      border: "1px solid #2563eb",
                      background: "#2563eb",
                      color: "white",
                      cursor: "pointer",
                    }}
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* ── Export Modal ── */}
      {showExport && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 200,
            background: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => {
            if (!exportBusy) setShowExport(false);
          }}
        >
          <div
            style={{
              background: "white",
              borderRadius: 12,
              width: 420,
              boxShadow: "0 8px 40px rgba(0,0,0,0.28)",
              overflow: "hidden",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              style={{
                background: "#1e2433",
                padding: "14px 20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <span
                style={{
                  color: "white",
                  fontWeight: 700,
                  fontSize: 15,
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                <Download size={15} strokeWidth={2} /> Export Score
              </span>
              {!exportBusy && (
                <button
                  onClick={() => setShowExport(false)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#9ca3af",
                    fontSize: 18,
                    cursor: "pointer",
                    lineHeight: 1,
                  }}
                >
                  ×
                </button>
              )}
            </div>

            {/* Tabs */}
            <div style={{ display: "flex", borderBottom: "1px solid #e5e7eb" }}>
              {[
                {
                  id: "pdf",
                  label: "Print / PDF",
                  icon: <FileText size={13} strokeWidth={2} />,
                },
                {
                  id: "audio",
                  label: "Audio (WAV)",
                  icon: <Music size={13} strokeWidth={2} />,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => !exportBusy && setExportTab(tab.id)}
                  style={{
                    flex: 1,
                    padding: "10px 0",
                    fontSize: 13,
                    fontWeight: exportTab === tab.id ? 700 : 400,
                    border: "none",
                    borderBottom:
                      exportTab === tab.id
                        ? "2px solid #2563eb"
                        : "2px solid transparent",
                    background: exportTab === tab.id ? "#eff6ff" : "white",
                    color: exportTab === tab.id ? "#2563eb" : "#6b7280",
                    cursor: exportBusy ? "not-allowed" : "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                  }}
                >
                  {tab.icon}
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Body */}
            <div style={{ padding: "20px 24px 24px" }}>
              {exportTab === "pdf" ? (
                <div>
                  <p
                    style={{
                      fontSize: 13,
                      color: "#374151",
                      marginBottom: 16,
                      lineHeight: 1.5,
                    }}
                  >
                    Opens a print-ready page with your solfa score laid out on
                    A4. Use <strong>File → Print</strong> or{" "}
                    <strong>Save as PDF</strong> in the print dialog.
                  </p>
                  <div
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: "10px 14px",
                      marginBottom: 18,
                      fontSize: 12,
                      color: "#64748b",
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                    }}
                  >
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 7 }}
                    >
                      <Ruler size={13} strokeWidth={1.75} />{" "}
                      {score.pageSettings?.size || "A4"} portrait — use the
                      ruler icon above to change
                    </div>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 7 }}
                    >
                      <ListMusic size={13} strokeWidth={1.75} /> Includes title,
                      key, time signature &amp; tempo
                    </div>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 7 }}
                    >
                      <PenLine size={13} strokeWidth={1.75} /> All voice parts
                      included
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      // Render at the actual print page's target width
                      // rather than grabbing the live on-screen SVG — see
                      // exportAtWidth() in SolfaRenderer for why this fixes
                      // "notes too small to read" regardless of how wide
                      // the editor window happens to be.
                      const svgEl = await rendererRef.current?.exportAtWidth(
                        solfaPrintTargetPx(score),
                      );
                      exportSolfaPDF(score, svgEl);
                    }}
                    style={{
                      width: "100%",
                      padding: "11px 0",
                      fontSize: 14,
                      fontWeight: 700,
                      background: "#2563eb",
                      color: "white",
                      border: "none",
                      borderRadius: 8,
                      cursor: "pointer",
                    }}
                  >
                    Open Print Preview →
                  </button>
                </div>
              ) : (
                <div>
                  <p
                    style={{
                      fontSize: 13,
                      color: "#374151",
                      marginBottom: 14,
                      lineHeight: 1.5,
                    }}
                  >
                    Renders your score to a <strong>WAV audio file</strong>{" "}
                    using the choir sampler, at any BPM you choose.
                  </p>

                  {/* BPM picker */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      marginBottom: 18,
                    }}
                  >
                    <label
                      style={{ fontSize: 12, color: "#6b7280", minWidth: 60 }}
                    >
                      ♩ = BPM
                    </label>
                    <input
                      type="range"
                      min={20}
                      max={240}
                      value={exportBpm}
                      onChange={(e) => setExportBpm(Number(e.target.value))}
                      disabled={exportBusy}
                      style={{ flex: 1, accentColor: "#2563eb" }}
                    />
                    <input
                      type="number"
                      min={20}
                      max={240}
                      value={exportBpm}
                      onChange={(e) =>
                        setExportBpm(
                          Math.max(20, Math.min(240, Number(e.target.value))),
                        )
                      }
                      disabled={exportBusy}
                      style={{
                        width: 56,
                        padding: "3px 6px",
                        fontSize: 13,
                        border: "1px solid #d1d5db",
                        borderRadius: 5,
                        textAlign: "center",
                      }}
                    />
                  </div>

                  <div
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: "10px 14px",
                      marginBottom: 18,
                      fontSize: 12,
                      color: "#64748b",
                      display: "flex",
                      flexDirection: "column",
                      gap: 5,
                    }}
                  >
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 7 }}
                    >
                      <Mic size={13} strokeWidth={1.75} /> FluidR3 Choir Aahs
                      sampler — all SATB parts
                    </div>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 7 }}
                    >
                      <Volume2 size={13} strokeWidth={1.75} /> 44.1 kHz stereo
                      WAV with reverb
                    </div>
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 7 }}
                    >
                      <Zap size={13} strokeWidth={1.75} /> Rendered offline
                      (faster than real-time)
                    </div>
                  </div>

                  {/* Progress */}
                  {exportBusy && (
                    <div style={{ marginBottom: 14 }}>
                      <div
                        style={{
                          fontSize: 12,
                          color: "#6b7280",
                          marginBottom: 6,
                        }}
                      >
                        {exportStatus}
                      </div>
                      <div
                        style={{
                          height: 6,
                          background: "#e5e7eb",
                          borderRadius: 3,
                          overflow: "hidden",
                        }}
                      >
                        <div
                          style={{
                            height: "100%",
                            width: `${Math.round(exportProg * 100)}%`,
                            background: "#2563eb",
                            borderRadius: 3,
                            transition: "width 0.2s",
                          }}
                        />
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "#9ca3af",
                          marginTop: 4,
                          textAlign: "right",
                        }}
                      >
                        {Math.round(exportProg * 100)}%
                      </div>
                    </div>
                  )}

                  {exportStatus && !exportBusy && (
                    <div
                      style={{
                        fontSize: 13,
                        color: exportStatus.includes("✓")
                          ? "#16a34a"
                          : "#dc2626",
                        marginBottom: 12,
                        fontWeight: 600,
                      }}
                    >
                      {exportStatus}
                    </div>
                  )}

                  <button
                    disabled={exportBusy}
                    onClick={async () => {
                      setExportBusy(true);
                      setExportProg(0);
                      setExportStatus("");
                      try {
                        await exportSolfaAudio(score, {
                          tempo: exportBpm,
                          onProgress: (p) => setExportProg(p),
                          onStatus: (s) => setExportStatus(s),
                        });
                      } catch (err) {
                        setExportStatus(
                          "Export failed: " + (err?.message || err),
                        );
                      }
                      setExportBusy(false);
                    }}
                    style={{
                      width: "100%",
                      padding: "11px 0",
                      fontSize: 14,
                      fontWeight: 700,
                      background: exportBusy ? "#93c5fd" : "#2563eb",
                      color: "white",
                      border: "none",
                      borderRadius: 8,
                      cursor: exportBusy ? "not-allowed" : "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 7,
                    }}
                  >
                    {exportBusy ? (
                      "Rendering…"
                    ) : (
                      <>
                        <Download size={15} strokeWidth={2} /> Download WAV
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showPublish && (
        <PublishToFaithLibrary
          score={score}
          mode="solfa"
          getSvgElement={() =>
            rendererRef.current?.exportAtWidth(solfaPrintTargetPx(score))
          }
          onClose={() => setShowPublish(false)}
        />
      )}
    </div>
  );
}