// src/App.jsx
import { useEffect, useState, useRef } from "react";
import {
  SkipBack,
  Play,
  Pause,
  Square,
  Repeat,
  Metronome,
  Piano as PianoIcon,
  SlidersHorizontal,
  Sun,
  Moon,
  Minus,
  Plus,
  LogOut,
  Undo2,
  Redo2,
  FilePlus,
  FolderOpen,
  Save,
  Printer,
  Power,
  Scissors,
  Copy,
  Clipboard,
  Trash2,
  Settings,
  Sparkles,
  Eraser,
  ChevronUp,
  ChevronDown,
  UploadCloud,
  Music4,
} from "lucide-react";
import Toolbar from "./components/Toolbar";
import ScoreRenderer from "./components/ScoreRenderer";
import NoteEditor from "./components/NoteEditor";
import {
  useScoreStore,
  clearSavedScore,
  PAGE_SIZES_MM,
} from "./store/scoreStore";
import { useSolfaStore } from "./store/solfaStore";
import HomeScreen from "./components/HomeScreen";
import ThemeToggle from "./components/ThemeToggle";
import AuthScreen from "./components/AuthScreen";
import Sidebar from "./components/Sidebar";
import {
  exportMusicXML,
  exportMIDI,
  printScore,
  importMusicXMLFile,
} from "./utils/exportScore";
import { convertStaffScoreToSolfa } from "./utils/staffToSolfa";
import { convertSolfaScoreToStaff } from "./utils/solfaToStaff";
import PublishToFaithLibrary from "./components/PublishToFaithLibrary";
import { usePlayback } from "./hooks/usePlayback";
import { useSoundStatus } from "./audio/useSoundStatus";
import InstrumentSelect from "./components/InstrumentSelect";
import PianoKeyboard from "./components/PianoKeyboard";
import { supabase } from "./lib/supabase";
import SolfaApp from "./components/SolfaApp";
import { dialog } from "./utils/dialog.js";
import { saveRegistry } from "./utils/saveRegistry.js";
import { FONT_SCORE } from "./fonts/fonts";

const DURATION_KEYS = {
  1: "w",
  2: "h",
  3: "q",
  4: "8",
  5: "16",
  6: "32",
  7: "64",
};
const KEY_TO_STEP = { a: "A", b: "B", c: "C", d: "D", e: "E", f: "F", g: "G" };

// ── Page Settings modal ───────────────────────────────────────────────────────
// Controls the physical page size + margins used by Print (see printScore in
// utils/exportScore.js), stored per-score in score.pageSettings.
function PageSettingsModal({ pageSettings, onChange, onClose }) {
  const ps = pageSettings || {
    size: "A4",
    marginTop: 8,
    marginBottom: 8,
    marginSide: 14,
  };
  const dims = PAGE_SIZES_MM[ps.size] || PAGE_SIZES_MM.A4;

  const field = (label, key, min, max) => (
    <label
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
          if (!isNaN(v)) onChange({ [key]: Math.max(min, Math.min(max, v)) });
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
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.35)",
        zIndex: 200,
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
          fontFamily: "var(--font-ui)",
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
          Page Settings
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
          onChange={(e) => onChange({ size: e.target.value })}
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
            { label: "Compact", marginTop: 6, marginBottom: 6, marginSide: 8 },
            { label: "Normal", marginTop: 8, marginBottom: 8, marginSide: 14 },
            {
              label: "Spacious",
              marginTop: 14,
              marginBottom: 14,
              marginSide: 20,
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
                  onChange({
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
                  border: isActive ? "1px solid #2563eb" : "1px solid #d1d5db",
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
          {Math.max(0, dims.h - ps.marginTop - ps.marginBottom).toFixed(0)} mm.
          These settings apply to Print / PDF output.
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            onClick={onClose}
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
}

// ── Score Info modal ──────────────────────────────────────────────────────────
// Publishing metadata that's set once per score and rarely touched again —
// arranger credit, copyright line, CCLI song number — printed under the
// title/composer on page 1 and (copyright/CCLI) in a small footer on every
// page of Print / PDF output. Title and Composer stay editable inline in the
// status bar (they're touched far more often); this modal covers the rest.
function ScoreInfoModal({ score, onChange, onClose }) {
  const field = (label, key, placeholder) => (
    <div style={{ marginBottom: 12 }}>
      <label
        style={{
          display: "block",
          fontSize: 12.5,
          color: "#374151",
          marginBottom: 4,
          fontWeight: 600,
        }}
      >
        {label}
      </label>
      <input
        type="text"
        value={score[key] || ""}
        placeholder={placeholder}
        onChange={(e) => onChange({ [key]: e.target.value })}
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
  );

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.35)",
        zIndex: 200,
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
          width: 360,
          padding: "18px 20px 16px",
          boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
          fontFamily: "var(--font-ui)",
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
          Score info
        </div>

        {field("Arranger", "arranger", "e.g. Arr. Jane Doe")}
        {field(
          "Copyright",
          "copyright",
          "e.g. © 2026 Jane Doe. All rights reserved.",
        )}
        {field("CCLI Song #", "ccli", "e.g. 1234567")}

        <div
          style={{
            fontSize: 10.5,
            color: "#9ca3af",
            margin: "2px 0 16px",
            lineHeight: 1.4,
          }}
        >
          Arranger prints under the composer on page 1. Copyright and CCLI Song
          # print as a small footer on every page of Print / PDF output.
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            onClick={onClose}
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
}

// ── Open Recent modal ─────────────────────────────────────────────────────────
function OpenRecentModal({ items, loading, onPick, onClose }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.35)",
        zIndex: 200,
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
          width: 380,
          maxHeight: "70vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 12px 40px rgba(0,0,0,0.25)",
          fontFamily: "var(--font-ui)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            fontSize: 15,
            fontWeight: 700,
            color: "#111827",
            padding: "16px 18px 12px",
          }}
        >
          Open Recent
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "0 8px 10px" }}>
          {loading && (
            <div
              style={{
                padding: "20px 10px",
                fontSize: 12.5,
                color: "#9ca3af",
                textAlign: "center",
              }}
            >
              Loading…
            </div>
          )}
          {!loading && items.length === 0 && (
            <div
              style={{
                padding: "20px 10px",
                fontSize: 12.5,
                color: "#9ca3af",
                textAlign: "center",
              }}
            >
              No recent scores found.
            </div>
          )}
          {!loading &&
            items.map((it) => (
              <button
                key={it.key}
                onClick={() => onPick(it)}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  width: "100%",
                  textAlign: "left",
                  padding: "9px 10px",
                  borderRadius: 7,
                  border: "none",
                  background: "none",
                  cursor: "pointer",
                  marginBottom: 2,
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = "#f3f4f6")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = "none")
                }
              >
                <span
                  style={{ fontSize: 13, fontWeight: 600, color: "#1e2433" }}
                >
                  {it.title || "Untitled Score"}
                </span>
                <span
                  style={{ fontSize: 10.5, color: "#9ca3af", marginTop: 2 }}
                >
                  {it.ts ? new Date(it.ts).toLocaleString() : ""}
                </span>
              </button>
            ))}
        </div>
        <div
          style={{
            borderTop: "1px solid #f0f0f0",
            padding: "10px 18px",
            display: "flex",
            justifyContent: "flex-end",
          }}
        >
          <button
            onClick={onClose}
            style={{
              fontSize: 12.5,
              fontWeight: 600,
              padding: "6px 14px",
              borderRadius: 7,
              border: "1px solid #e5e7eb",
              background: "white",
              color: "#374151",
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const score = useScoreStore((s) => s.score);
  const [appView, setAppView] = useState("home");
  const [showPageSettings, setShowPageSettings] = useState(false);
  const [showScoreInfo, setShowScoreInfo] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // ── Auth state ─────────────────────────────────────────────────────────────
  const [user, setUser] = useState(null);

  const [authLoading, setAuthLoading] = useState(true); // true while checking session

  // Auth: get session once on mount, then subscribe to changes.
  // We intentionally do NOT react to TOKEN_REFRESHED — that was causing
  // a re-render loop which hammered the refresh endpoint (429 errors),
  // which Supabase then rate-limited, responding with SIGNED_OUT.
  // getSession() reads directly from localStorage — no network call,
  // no rate limiting — so it's safe to call on every mount.
  useEffect(() => {
    // Step 1: read the existing session from localStorage immediately.
    // This is synchronous-ish and never hits the network.
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
      setAuthLoading(false);
    });

    // Step 2: subscribe only to explicit login/logout events.
    // TOKEN_REFRESHED is intentionally excluded — we don't need to
    // re-render on token refresh; the user object doesn't change.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN") {
        setUser(session?.user ?? null);
        setAuthLoading(false);
      } else if (event === "SIGNED_OUT") {
        setUser(null);
        setAuthLoading(false);
        setAppView("home");
      }
      // INITIAL_SESSION, TOKEN_REFRESHED, PASSWORD_RECOVERY — all ignored.
      // getSession() above already handles the initial state.
    });
    return () => subscription.unsubscribe();
  }, []);

  const handleSignOut = async () => {
    if (!(await confirmLeaveIfDirty())) return;
    await supabase.auth.signOut();
    // onAuthStateChange SIGNED_OUT will clear user and reset view
  };

  // ── Unsaved-changes protection ──────────────────────────────────────────
  // Returns the isDirty flag for whichever editor is currently on screen.
  const currentIsDirty = () => {
    if (appView === "editor") return useScoreStore.getState().isDirty;
    if (appView === "solfa-editor") return useSolfaStore.getState().isDirty;
    return false;
  };

  // Ask the user before leaving a score with unsaved changes. Resolves true
  // if it's OK to proceed (nothing unsaved, they chose to leave anyway, or
  // they saved), false if the navigation should be cancelled.
  const confirmLeaveIfDirty = async () => {
    if (!currentIsDirty()) return true;
    const inSolfa = appView === "solfa-editor";
    const title =
      (inSolfa
        ? useSolfaStore.getState().score.title
        : useScoreStore.getState().score.title) || "Untitled score";
    const choice = await dialog.choose({
      tone: "warn",
      title: "Unsaved changes",
      message: `“${title}” has changes that haven't been saved yet.\n\nWhat would you like to do?`,
      actions: [
        { id: "stay", label: "Stay here", variant: "secondary" },
        { id: "discard", label: "Leave without saving", variant: "danger" },
        { id: "save", label: "Save and continue", variant: "primary", primary: true },
      ],
    });
    if (choice === "discard") return true;
    if (choice !== "save") return false; // "Stay here", Esc, or clicked away
    if (inSolfa) await saveRegistry.solfa?.();
    else await doSave({ asNew: false, quiet: true });
    if (currentIsDirty()) {
      // the save did not go through — don't throw their work away
      dialog.toast("Couldn't save, so you were kept here. Your changes are still safe on this page.", { tone: "danger" });
      return false;
    }
    return true;
  };

  const goHome = async () => {
    if (await confirmLeaveIfDirty()) setAppView("home");
  };

  // ── Save / Save As ───────────────────────────────────────────────────────
  // asNew=true (Save As): always creates a fresh cloud row / local slot and
  // points this session at the new one, leaving the original untouched.
  // quiet=true: no "saved" toast (used when saving as part of leaving a score)
  // Resolves true once the score is actually saved, false otherwise.
  const doSave = async ({ asNew, quiet = false }) => {
    let current = useScoreStore.getState().score;
    if (asNew) {
      const suggested = (current.title || "Untitled Score") + " copy";
      const newTitle = await dialog.prompt("Give the new copy a name:", {
        title: "Save as",
        defaultValue: suggested,
        placeholder: "Score title",
        confirmLabel: "Save copy",
        validate: (v) => (v.trim() ? "" : "Please enter a name"),
      });
      if (newTitle === null) return false; // cancelled
      useScoreStore.getState().setTitle(newTitle.trim() || suggested);
      useScoreStore.getState().setCloudId(null);
      current = useScoreStore.getState().score;
    }

    const localId = asNew
      ? crypto.randomUUID()
      : current._localId || crypto.randomUUID();
    try {
      const toStore = { ...current, _localId: localId, _savedAt: Date.now() };
      localStorage.setItem("faithscore_autosave", JSON.stringify(toStore));
      localStorage.setItem(
        `faithscore_local_${localId}`,
        JSON.stringify(toStore),
      );
      useScoreStore.setState((s) => ({
        score: { ...s.score, _localId: localId },
      }));
    } catch (_) {}

    if (user) {
      try {
        const cloudId = current._cloudId || null;
        if (cloudId) {
          await supabase
            .from("scores")
            .update({
              title: current.title || "Untitled Score",
              data: current,
              updated_at: new Date().toISOString(),
            })
            .eq("id", cloudId)
            .eq("user_id", user.id);
        } else {
          const { data } = await supabase
            .from("scores")
            .insert([
              {
                user_id: user.id,
                title: current.title || "Untitled Score",
                data: current,
              },
            ])
            .select("id")
            .single();
          if (data?.id) useScoreStore.getState().setCloudId(data.id);
        }
        useScoreStore.getState().markSaved();
        if (!quiet)
          dialog.toast(
            asNew ? `Saved a new copy: “${current.title}” ☁` : "Saved to the cloud ☁",
            { tone: "success" },
          );
        return true;
      } catch (e) {
        dialog.alert(
          "We couldn't reach the cloud, so this score was only saved on this device.\n\nYour changes are still marked as unsaved — try saving again when you're back online.",
          { tone: "warn", title: "Cloud save failed" },
        );
        return false;
      }
    } else {
      useScoreStore.getState().markSaved();
      if (!quiet)
        dialog.toast(
          asNew
            ? `Saved a new copy on this device: “${current.title}”`
            : "Saved on this device",
          { tone: "success" },
        );
      return true;
    }
  };

  // ── Open Recent ──────────────────────────────────────────────────────────
  const [showOpenRecent, setShowOpenRecent] = useState(false);
  const [recentScores, setRecentScores] = useState([]);
  const [recentLoading, setRecentLoading] = useState(false);

  const handleOpenRecentClick = async () => {
    if (!(await confirmLeaveIfDirty())) return;
    setShowOpenRecent(true);
    setRecentLoading(true);
    try {
      if (user) {
        const { data, error } = await supabase
          .from("scores")
          .select("id, title, updated_at, data")
          .eq("user_id", user.id)
          .order("updated_at", { ascending: false })
          .limit(30);
        if (!error && data) {
          setRecentScores(
            data.map((row) => ({
              key: row.id,
              title: row.title,
              ts: new Date(row.updated_at).getTime(),
              load: () => {
                useScoreStore
                  .getState()
                  .loadScore({ ...row.data, _cloudId: row.id });
              },
            })),
          );
        } else {
          setRecentScores([]);
        }
      } else {
        const items = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k?.startsWith("faithscore_local_")) continue;
          try {
            const s = JSON.parse(localStorage.getItem(k));
            if (s?.parts)
              items.push({
                key: k,
                title: s.title || "Untitled Score",
                ts: s._savedAt || 0,
                load: () => useScoreStore.getState().loadScore(s),
              });
          } catch (_) {}
        }
        setRecentScores(items.sort((a, b) => b.ts - a.ts));
      }
    } finally {
      setRecentLoading(false);
    }
  };

  // Converts the current Score into a Solfa score and switches to the Solfa
  // editor with it loaded. v1 scope: pitch + basic rhythm only — no ties,
  // slurs, chords, or mid-score modulation carried over yet. See
  // staffToSolfa.js for the full reasoning. This does NOT touch or replace
  // the Score version — it's a one-way conversion into a brand new Solfa
  // score, same as opening a MusicXML file creates a new score rather than
  // modifying anything in place.
  const handleConvertToSolfa = () => {
    if (
      !score.parts.some((p) =>
        p.measures.some((m) => m.notes.some((n) => !n.isRest)),
      )
    ) {
      dialog.alert("This score is empty — add some notes first.", {
        tone: "warn",
        title: "Nothing to convert",
      });
      return;
    }
    const { score: converted, warnings } = convertStaffScoreToSolfa(score);
    useSolfaStore.getState().loadScore(converted);
    setAppView("solfa-editor");
    if (warnings.length) {
      dialog.alert("A few things to know:\n\n" + warnings.join("\n\n"), {
        title: "Converted to sol-fa",
        tone: "info",
      });
    }
  };

  // Converts the current Solfa score into a Score (staff notation) score
  // and switches to the Score editor with it loaded — the reverse of
  // handleConvertToSolfa above, completing the round trip. Same v1 scope:
  // pitch + rhythm + chords + lyrics (ties ARE produced, but only where
  // merging a note+sustain chain back together structurally requires one —
  // not independently-authored slurs or mid-score modulation). See
  // solfaToStaff.js for the full reasoning.
  const handleConvertToStaff = (solfaScore) => {
    const hasNotes = solfaScore.parts.some((p) =>
      p.measures.some((m) =>
        (m.beats || []).some((b) =>
          (b.events || []).some((e) => e.type === "note"),
        ),
      ),
    );
    if (!hasNotes) {
      dialog.alert("This score is empty — add some notes first.", {
        tone: "warn",
        title: "Nothing to convert",
      });
      return;
    }
    const { score: converted, warnings } = convertSolfaScoreToStaff(solfaScore);
    useScoreStore.getState().loadScore(converted);
    setAppView("editor");
    if (warnings.length) {
      dialog.alert("A few things to know:\n\n" + warnings.join("\n\n"), {
        title: "Converted to staff notation",
        tone: "info",
      });
    }
  };

  const openFileInputRef = useRef(null);
  const handleOpenClick = async () => {
    if (!(await confirmLeaveIfDirty())) return;
    openFileInputRef.current?.click();
  };
  const handleOpenFileChosen = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;
    try {
      const { score: imported, warnings } = await importMusicXMLFile(file);
      if (!imported) {
        dialog.alert(warnings[0] || "Unknown error", {
          tone: "danger",
          title: "Could not open this file",
        });
        return;
      }
      useScoreStore.getState().loadScore(imported);
      setAppView("editor");
      if (warnings.length) {
        dialog.alert(warnings.join("\n\n"), {
          tone: "info",
          title: "Opened with a few notes",
        });
      }
    } catch (err) {
      dialog.alert(err.message, {
        tone: "danger",
        title: "Could not open this file",
      });
    }
  };

  // Browser-level protection: warns on tab close/refresh/back if there are
  // unsaved changes, using the browser's own native "leave site?" dialog.
  useEffect(() => {
    const onBeforeUnload = (e) => {
      if (!currentIsDirty()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [appView]);

  const inputMode = useScoreStore((s) => s.inputMode);
  const selectedMeasureIndex = useScoreStore((s) => s.selectedMeasureIndex);
  const selectedPartId = useScoreStore((s) => s.selectedPartId);
  const selectedNoteId = useScoreStore((s) => s.selectedNoteId);
  const selectedDuration = useScoreStore((s) => s.selectedDuration);
  const selectedDots = useScoreStore((s) => s.selectedDots);
  const selectedOctave = useScoreStore((s) => s.selectedOctave);
  const chordMode = useScoreStore((s) => s.chordMode);
  const addChordNote = useScoreStore((s) => s.addChordNote);
  const undo = useScoreStore((s) => s.undo);
  const redo = useScoreStore((s) => s.redo);
  const copyMeasure = useScoreStore((s) => s.copyMeasure);
  const pasteMeasure = useScoreStore((s) => s.pasteMeasure);
  const copyMeasureRange = useScoreStore((s) => s.copyMeasureRange);
  const clipboard = useScoreStore((s) => s.clipboard);
  const selectedMeasureRange = useScoreStore((s) => s.selectedMeasureRange);
  const extendMeasureRange = useScoreStore((s) => s.extendMeasureRange);
  const setMeasureRange = useScoreStore((s) => s.setMeasureRange);
  const selectMeasure = useScoreStore((s) => s.selectMeasure);
  const transposeSelection = useScoreStore((s) => s.transposeSelection);
  const toggleTie = useScoreStore((s) => s.toggleTie);
  const insertTriplet = useScoreStore((s) => s.insertTriplet);
  const toggleSlurStart = useScoreStore((s) => s.toggleSlurStart);
  const toggleSlurEnd = useScoreStore((s) => s.toggleSlurEnd);
  const zoom = useScoreStore((s) => s.zoom);
  const showPlacementDebug = useScoreStore((s) => s.showPlacementDebug);
  const setZoom = useScoreStore((s) => s.setZoom);
  const _undoStack = useScoreStore((s) => s._undoStack);
  const getSelectedNote = useScoreStore((s) => s.getSelectedNote);

  const addNote = useScoreStore((s) => s.addNote);
  const addMeasure = useScoreStore((s) => s.addMeasure);
  const deleteLastNote = useScoreStore((s) => s.deleteLastNote);
  const deleteNote = useScoreStore((s) => s.deleteNote);
  const addPart = useScoreStore((s) => s.addPart);
  const removePart = useScoreStore((s) => s.removePart);
  const movePartUp = useScoreStore((s) => s.movePartUp);
  const movePartDown = useScoreStore((s) => s.movePartDown);
  const clearMeasureColumn = useScoreStore((s) => s.clearMeasureColumn);
  const deleteMeasureColumn = useScoreStore((s) => s.deleteMeasureColumn);
  const setInputMode = useScoreStore((s) => s.setInputMode);
  const setDuration = useScoreStore((s) => s.setDuration);
  const setSelectedDots = useScoreStore((s) => s.setSelectedDots);
  const setChordMode = useScoreStore((s) => s.setChordMode);
  const navigateNote = useScoreStore((s) => s.navigateNote);
  const shiftPitchHalfStep = useScoreStore((s) => s.shiftPitchHalfStep);
  const shiftPitchOctave = useScoreStore((s) => s.shiftPitchOctave);
  const shiftPitchStep = useScoreStore((s) => s.shiftPitchStep);
  const clearNoteSelection = useScoreStore((s) => s.clearNoteSelection);
  const clearSelection = useScoreStore((s) => s.clearSelection);
  const selectedMarking = useScoreStore((s) => s.selectedMarking);
  const deleteSelectedMarking = useScoreStore((s) => s.deleteSelectedMarking);
  const clearMarkingSelection = useScoreStore((s) => s.clearMarkingSelection);
  const fillSelectedRest = useScoreStore((s) => s.fillSelectedRest);
  const changeSelectedDuration = useScoreStore((s) => s.changeSelectedDuration);
  const setTitle = useScoreStore((s) => s.setTitle);
  const setComposer = useScoreStore((s) => s.setComposer);
  const setTempo = useScoreStore((s) => s.setTempo);
  const selectNote = useScoreStore((s) => s.selectNote);

  const isPlaying = useScoreStore((s) => s.isPlaying);
  const playbackBeat = useScoreStore((s) => s.playbackBeat);

  const {
    play,
    pause,
    stop,
    rewind,
    playFromBeat,
    seekToBeat,
    seekToSec,
    previewSec,
    seekByBeats,
    seekByBars,
    setTempo: setPlaybackTempo,
    getCurrentSec,
    getTotalSecs,
    toggleMetronome,
    toggleLoop,
    setPartVolume,
    setPartMute,
    setPartPan,
    setPartSolo,
  } = usePlayback();
  const soundStatus = useSoundStatus();
  const setPartInstrument = useScoreStore((s) => s.setPartInstrument);

  // ── Local UI state — all declared together before any logic ───────────────
  const [samplesLoaded, setSamplesLoaded] = useState(false);
  const [samplesLoading, setSamplesLoading] = useState(false);
  const [metronomeOn, setMetronomeOn] = useState(false);
  const [loopOn, setLoopOn] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showEditMenu, setShowEditMenu] = useState(false);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [showFormatMenu, setShowFormatMenu] = useState(false);
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showPiano, setShowPiano] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showMixer, setShowMixer] = useState(false);
  const [partVolumes, setPartVolumes] = useState({});
  const [showPublish, setShowPublish] = useState(false);
  // While the seek-bar thumb is held: its position as 0-100 (null otherwise). The cursor follows it
  // live, but the audio is only re-aimed when the thumb is let go.
  const [scrubPct, setScrubPct] = useState(null);
  // The key handler is not re-created on every score edit, so it reaches the (score-bound) seek
  // functions through this ref, which is refreshed on every render.
  const seekApiRef = useRef({});
  seekApiRef.current = { seekToSec, seekByBeats, seekByBars };
  const [tempoOverride, setTempoOverride] = useState(null); // null = score tempo
  const [contextMenu, setContextMenu] = useState(null);
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem("scoreai_dark") === "1";
    } catch {
      return false;
    }
  });

  // Apply dark mode class to <html> whenever darkMode changes
  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    document.body.style.background = darkMode ? "#111827" : "";
  }, [darkMode]);

  // FIX 3: Default zoom 80% on mount
  useEffect(() => {
    setZoom(0.8);
  }, []);

  // Intercept play to show loading state while piano samples fetch
  const handlePlay = async () => {
    if (!samplesLoaded && !samplesLoading) {
      setSamplesLoading(true);
    }
    await play();
    setSamplesLoaded(true);
    setSamplesLoading(false);
  };
  const ctxRef = useRef(null);

  // Close context menu + all dropdown menus on outside click
  useEffect(() => {
    const h = (e) => {
      if (ctxRef.current && !ctxRef.current.contains(e.target))
        setContextMenu(null);
      // Close menus if clicking outside the menu bar area
      if (!e.target.closest?.("[data-menubar]")) {
        setShowExportMenu(false);
        setShowEditMenu(false);
        setShowAddMenu(false);
        setShowFormatMenu(false);
        setShowViewMenu(false);
        setShowToolsMenu(false);
      }
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Chromatic note button click → insert note (only when in note mode)
  useEffect(() => {
    const unsub = useScoreStore.subscribe(
      (s) => s.selectedNote,
      (note) => {
        const st = useScoreStore.getState();
        // Only auto-insert if in note mode AND a measure is selected
        if (st.inputMode !== "note" || st.selectedMeasureIndex === null) return;

        const pitch = {
          step: note.step,
          octave: st.selectedOctave,
          accidental: note.accidental,
        };
        const selNote = st.getSelectedNote();

        if (selNote?.isRest) {
          st.fillSelectedRest(pitch);
        } else {
          st.addNote(st.selectedPartId, st.selectedMeasureIndex, {
            pitch,
            duration: st.selectedDuration,
            dots: st.selectedDots || 0,
          });
        }
      },
    );
    return () => unsub();
  }, []);

  // Global keyboard handler
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;

      const st = () => useScoreStore.getState();

      // ── A placed marking (dynamic, hairpin, staff text, octave line, rehearsal
      // mark) is selected — handle its delete/escape before anything else ──
      if (selectedMarking) {
        if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          deleteSelectedMarking();
          return;
        }
        if (e.key === "Escape") {
          clearMarkingSelection();
          return;
        }
      }

      // ── Move the PLAYBACK position (like MuseScore) ──
      // While playing, ←/→ step one beat and Shift+←/→ one bar; Alt+←/→ (Alt+Shift for a bar) do
      // the same whether playing or not. Otherwise the arrows keep moving the note selection.
      // (Ctrl+←/→ is transpose, so it is left alone.)
      if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        (st().isPlaying || e.altKey) &&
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

      // ── Duration keys (always work; resize note if one is selected) ──
      if (DURATION_KEYS[e.key]) {
        const newDur = DURATION_KEYS[e.key];
        const selNote = st().getSelectedNote();
        if (selNote) changeSelectedDuration(newDur, selNote.dots || 0);
        else setDuration(newDur);
        return;
      }
      if (e.key === ".") {
        const selNote = st().getSelectedNote();
        if (selNote)
          changeSelectedDuration(selNote.duration, selNote.dots ? 0 : 1);
        else setSelectedDots(st().selectedDots ? 0 : 1);
        return;
      }
      if (e.key === "j" || e.key === "J") {
        setChordMode(!st().chordMode);
        return;
      }
      // 'L' focuses the lyric input for the currently selected note, so
      // typing a syllable doesn't need a mouse click first — the actual
      // typing then goes through the normal <input> (the tag-check guard
      // at the top of this handler already bails out of every other
      // shortcut while an input is focused, so nothing else intercepts it).
      if ((e.key === "l" || e.key === "L") && selectedNoteId) {
        e.preventDefault();
        st()._lyricInputFocuser?.();
        return;
      }

      // ── When a note/rest is selected ──
      if (selectedNoteId) {
        const selNote = st().getSelectedNote();

        // Pitch shifts (only for real notes)
        if (!selNote?.isRest) {
          if (e.shiftKey && e.key === "ArrowUp") {
            e.preventDefault();
            shiftPitchOctave(1);
            return;
          }
          if (e.shiftKey && e.key === "ArrowDown") {
            e.preventDefault();
            shiftPitchOctave(-1);
            return;
          }
          // Plain arrow = diatonic (one staff line/space per press, using
          // shiftPitchStep). This is the default because it's what everyday
          // stepwise editing needs — moving a note from G down to D should
          // feel like exactly 3 predictable presses, not 5 semitone presses
          // interleaved with accidentals that make it look like the note is
          // "jumping around" even though the underlying math is correct.
          // Alt+Arrow = chromatic (semitone, via shiftPitchHalfStep) for
          // reaching pitches outside the current key's 7 scale tones.
          // (This binding was flipped once already — see FaithScore session
          // notes. If chromatic access via Alt+Arrow ever feels buried,
          // the real fix is a visible mode toggle, not swapping the
          // default again.)
          if (!e.shiftKey && !e.altKey && e.key === "ArrowUp") {
            e.preventDefault();
            shiftPitchStep(1);
            return;
          }
          if (!e.shiftKey && !e.altKey && e.key === "ArrowDown") {
            e.preventDefault();
            shiftPitchStep(-1);
            return;
          }
          if (e.altKey && e.key === "ArrowUp") {
            e.preventDefault();
            shiftPitchHalfStep(1);
            return;
          }
          if (e.altKey && e.key === "ArrowDown") {
            e.preventDefault();
            shiftPitchHalfStep(-1);
            return;
          }
        }

        if (e.key === "ArrowLeft") {
          e.preventDefault();
          navigateNote(-1);
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          navigateNote(1);
          return;
        }

        if ((e.key === "Delete" || e.key === "Backspace") && !selNote?.isRest) {
          deleteNote(selectedPartId, selectedMeasureIndex, selectedNoteId);
          return;
        }
        if (e.key === "Escape") {
          clearNoteSelection();
          return;
        }

        // Rest selected + note key → fill it (works in both select and note mode)
        const step = KEY_TO_STEP[e.key.toLowerCase()];
        if (step && selNote?.isRest) {
          fillSelectedRest({
            step,
            octave: st().selectedOctave,
            accidental: null,
          });
          return;
        }
        if (e.key === "Enter" && st().selectedNote && selNote?.isRest) {
          const n = st().selectedNote;
          fillSelectedRest({
            step: n.step,
            octave: st().selectedOctave,
            accidental: n.accidental,
          });
          return;
        }
      }

      // ── Measure selected but no note — arrows enter the measure ──
      if (selectedMeasureIndex !== null && !selectedNoteId) {
        if (e.key === "Delete") {
          clearMeasureColumn(selectedMeasureIndex);
          return;
        }
        if (e.key === "Backspace") {
          deleteLastNote(selectedPartId, selectedMeasureIndex);
          return;
        }
        if (e.key === "ArrowRight" && !e.ctrlKey && !e.metaKey) {
          // Enter measure by selecting its first note
          e.preventDefault();
          const cur = st();
          const part = cur.score.parts.find((p) => p.id === selectedPartId);
          const notes = part?.measures[selectedMeasureIndex]?.notes.filter(
            (n) => !n.chordWith,
          );
          const first = notes?.[0];
          if (first)
            cur.selectNote(first.id, selectedPartId, selectedMeasureIndex);
          return;
        }
        if (e.key === "ArrowLeft" && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          const cur = st();
          const part = cur.score.parts.find((p) => p.id === selectedPartId);
          const notes = part?.measures[selectedMeasureIndex]?.notes.filter(
            (n) => !n.chordWith,
          );
          const last = notes?.[notes.length - 1];
          if (last)
            cur.selectNote(last.id, selectedPartId, selectedMeasureIndex);
          return;
        }
      }

      // ── Note input: A–G ──
      if (inputMode === "note" && selectedMeasureIndex !== null) {
        const step = KEY_TO_STEP[e.key.toLowerCase()];
        if (step) {
          const cur = st();
          const selNote = cur.getSelectedNote();
          const pitch = {
            step,
            octave: cur.selectedOctave,
            accidental: cur.selectedNote?.accidental ?? null,
          };

          // Shift+letter OR chordMode while a real note is selected = add chord
          if (
            (e.shiftKey || cur.chordMode) &&
            selectedNoteId &&
            selNote &&
            !selNote.isRest
          ) {
            addChordNote(
              selectedPartId,
              selectedMeasureIndex,
              selectedNoteId,
              pitch,
            );
            return;
          }
          if (selNote?.isRest) fillSelectedRest(pitch);
          else
            addNote(selectedPartId, selectedMeasureIndex, {
              pitch,
              duration: cur.selectedDuration,
              dots: cur.selectedDots || 0,
            });
          return;
        }
        if (e.key === "Enter" && st().selectedNote) {
          const cur = st();
          const n = cur.selectedNote;
          const pitch = {
            step: n.step,
            octave: cur.selectedOctave,
            accidental: n.accidental,
          };
          const selNote = cur.getSelectedNote();
          if (
            (e.shiftKey || cur.chordMode) &&
            selectedNoteId &&
            selNote &&
            !selNote.isRest
          ) {
            addChordNote(
              selectedPartId,
              selectedMeasureIndex,
              selectedNoteId,
              pitch,
            );
            return;
          }
          if (selNote?.isRest) fillSelectedRest(pitch);
          else
            addNote(selectedPartId, selectedMeasureIndex, {
              pitch,
              duration: cur.selectedDuration,
              dots: cur.selectedDots || 0,
            });
          return;
        }
      }

      // ── Global shortcuts ──
      if (e.key === "n" || e.key === "N") {
        setInputMode("note");
        return;
      }
      if (e.key === "s" || e.key === "S") {
        setInputMode("select");
        return;
      }
      if (e.key === "Escape") {
        clearSelection();
        setMeasureRange(null);
        setInputMode("select");
        return;
      }
      if (e.key === "m" || e.key === "M") {
        addMeasure();
        return;
      }
      if (e.key === "p" || e.key === "P") {
        setShowPiano((v) => !v);
        return;
      }
      // T3 or just '3' in note mode = insert triplet of current duration
      if (e.key === "3" && inputMode === "note") {
        e.preventDefault();
        insertTriplet();
        return;
      }

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key === "y" || (e.key === "z" && e.shiftKey))
      ) {
        e.preventDefault();
        redo();
        return;
      }

      // Save / Save As — previously just a menu label with no actual shortcut wired up
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        doSave({ asNew: e.shiftKey });
        return;
      }

      // Copy / Paste
      if ((e.ctrlKey || e.metaKey) && e.key === "c") {
        e.preventDefault();
        if (selectedMeasureIndex !== null)
          copyMeasure(selectedPartId, selectedMeasureIndex);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "v") {
        e.preventDefault();
        if (selectedMeasureIndex !== null)
          pasteMeasure(selectedPartId, selectedMeasureIndex);
        return;
      }

      // Tie (T)
      if (e.key === "t" || e.key === "T") {
        toggleTie();
        return;
      }
      if (e.key === "e" || e.key === "E") {
        toggleSlurEnd();
        return;
      }
      // Slur (S already taken by Select — use Shift+S)
      if (e.shiftKey && e.key === "S") {
        toggleSlurStart();
        return;
      }

      // Transpose (up/down by semitone when no note selected, by measure range)
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp") {
        e.preventDefault();
        transposeSelection(1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown") {
        e.preventDefault();
        transposeSelection(-1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowRight") {
        e.preventDefault();
        transposeSelection(12);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowLeft") {
        e.preventDefault();
        transposeSelection(-12);
        return;
      }

      // Zoom (Ctrl + / -)
      if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setZoom(zoom + 0.1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "-") {
        e.preventDefault();
        setZoom(zoom - 0.1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "0") {
        e.preventDefault();
        setZoom(0.8);
        return;
      }

      // Shift+click measure = extend range (handled in ScoreRenderer onClick)
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    inputMode,
    selectedDuration,
    selectedDots,
    selectedMeasureIndex,
    selectedPartId,
    selectedNoteId,
    selectedOctave,
    chordMode,
    addChordNote,
    undo,
    redo,
    copyMeasure,
    pasteMeasure,
    transposeSelection,
    toggleTie,
    toggleSlurStart,
    zoom,
    setZoom,
    setMeasureRange,
    insertTriplet,
    selectedMarking,
    deleteSelectedMarking,
    clearMarkingSelection,
    doSave,
  ]);

  const handleContextMenu = (e) => {
    e.preventDefault();
    if (selectedMeasureIndex !== null)
      setContextMenu({ x: e.clientX, y: e.clientY, col: selectedMeasureIndex });
  };

  const liveNote = getSelectedNote();

  // ── Save score with timestamp whenever score changes ──────────────────
  const [autosaveStatus, setAutosaveStatus] = useState("saved"); // 'saving' | 'saved'
  const autosaveTimerRef = useRef(null);
  useEffect(() => {
    if (appView !== "editor") return;
    try {
      const scored = { ...score, _savedAt: Date.now() };
      localStorage.setItem("faithscore_autosave", JSON.stringify(scored));
    } catch (_) {}

    // Visual-only debounce — the localStorage write above already happens
    // synchronously on every single change, so there's nothing to actually
    // wait for; this just holds the indicator on "Saving…" briefly instead
    // of flickering between the two states on every keystroke, which would
    // be more distracting than reassuring.
    setAutosaveStatus("saving");
    clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(
      () => setAutosaveStatus("saved"),
      600,
    );
  }, [score, appView]);

  // ── Auth gate — show AuthScreen until user is logged in ──────────────────
  if (authLoading) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)",
          fontFamily: "-apple-system, sans-serif",
          fontSize: 14,
          color: "#6b7280",
        }}
      >
        <div style={{ textAlign: "center" }}>
          <img
            src={`${import.meta.env.BASE_URL}FaithScore_logo.png`}
            alt="FaithScore"
            style={{ height: 60, width: "auto", marginBottom: 12 }}
          />
          <div>Loading FaithScore…</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuth={(u) => setUser(u)} />;
  }

  if (appView === "home") {
    return (
      <HomeScreen
        user={user}
        onOpenEditor={() => setAppView("editor")}
        onOpenSolfaEditor={() => setAppView("solfa-editor")}
        onSignOut={handleSignOut}
      />
    );
  }

  // ── Solfa editor — completely standalone, separate from staff ──────────────
  if (appView === "solfa-editor") {
    return (
      <SolfaApp
        user={user}
        onGoHome={goHome}
        onConvertToStaff={handleConvertToStaff}
      />
    );
  }

  return (
    <div
      className={`flex flex-col ${darkMode ? "bg-gray-900 text-gray-100" : "bg-gray-100"}`}
      style={{ height: "100vh", overflow: "hidden" }}
    >
      <input
        ref={openFileInputRef}
        type="file"
        accept=".xml,.musicxml,.mxl,application/vnd.recordare.musicxml+xml,text/xml,application/xml"
        style={{ display: "none" }}
        onChange={handleOpenFileChosen}
      />

      {showScoreInfo && (
        <ScoreInfoModal
          score={score}
          onChange={(patch) => {
            if ("arranger" in patch)
              useScoreStore.getState().setArranger(patch.arranger);
            if ("copyright" in patch)
              useScoreStore.getState().setCopyright(patch.copyright);
            if ("ccli" in patch) useScoreStore.getState().setCcli(patch.ccli);
          }}
          onClose={() => setShowScoreInfo(false)}
        />
      )}

      {showPageSettings && (
        <PageSettingsModal
          pageSettings={score.pageSettings}
          onChange={(patch) => useScoreStore.getState().setPageSettings(patch)}
          onClose={() => setShowPageSettings(false)}
        />
      )}

      {showOpenRecent && (
        <OpenRecentModal
          items={recentScores}
          loading={recentLoading}
          onPick={(it) => {
            it.load();
            setAppView("editor");
            setShowOpenRecent(false);
          }}
          onClose={() => setShowOpenRecent(false)}
        />
      )}

      {/* ── Sticky top chrome: menu + status + toolbar + shortcuts ── */}
      <div style={{ position: "sticky", top: 0, zIndex: 50, flexShrink: 0 }}>
        <div
          data-menubar
          className="bg-white border-b border-gray-200 flex items-center h-10 px-3 gap-1 shadow-sm"
        >
          {/* ── Logo + Home button ────────────────────────────── */}
          <button
            onClick={goHome}
            title="Back to Home"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              fontWeight: 700,
              fontSize: 13,
              color: "#2563eb",
              marginRight: 8,
              letterSpacing: "-0.3px",
              border: "none",
              background: "none",
              cursor: "pointer",
              padding: "2px 6px",
              borderRadius: 5,
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "#eff6ff")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "none")}
          >
            <img
              src={`${import.meta.env.BASE_URL}FaithScore_logo.png`}
              alt="FaithScore"
              style={{ height: 20, width: "auto", objectFit: "contain" }}
            />
          </button>

          {/* ── Menu system ─────────────────────────────────────────────── */}
          {(() => {
            const closeAll = () => {
              setShowExportMenu(false);
              setShowEditMenu(false);
              setShowAddMenu(false);
              setShowFormatMenu(false);
              setShowViewMenu(false);
              setShowToolsMenu(false);
            };

            // Separator line
            const Sep = () => (
              <div
                style={{ height: 1, background: "#e5e7eb", margin: "4px 0" }}
              />
            );

            // Section label (non-clickable group header)
            const Label = ({ text }) => (
              <div
                style={{
                  padding: "4px 14px 2px",
                  fontSize: 10,
                  fontWeight: 700,
                  color: "#9ca3af",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                }}
              >
                {text}
              </div>
            );

            // Menu item — with optional icon, shortcut, arrow for sub-menus, danger styling.
            // `soon`: for items that are unconditionally disabled because the
            // feature just isn't built yet (vs. `disabled` alone, which also
            // covers normal contextual states like "Undo with nothing to
            // undo"). Shows a small pill instead of leaving a dead-looking
            // button, so an unfinished menu reads as a roadmap, not a bug.
            const Item = ({
              icon,
              label,
              shortcut,
              onClick,
              disabled,
              danger,
              arrow,
              soon,
            }) => (
              <button
                disabled={disabled}
                title={soon ? "Not yet implemented" : undefined}
                onClick={() => {
                  if (!disabled) {
                    closeAll();
                    onClick?.();
                  }
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  textAlign: "left",
                  padding: "5px 14px 5px 10px",
                  fontSize: 12.5,
                  border: "none",
                  background: "none",
                  cursor: disabled ? "default" : "pointer",
                  borderRadius: 3,
                  color: danger ? "#dc2626" : disabled ? "#b0b8c8" : "#1e2433",
                }}
                onMouseEnter={(e) => {
                  if (!disabled) e.currentTarget.style.background = "#e8f0fe";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                }}
              >
                <span
                  style={{
                    width: 18,
                    flexShrink: 0,
                    fontSize: 13,
                    textAlign: "center",
                    color: disabled ? "#b0b8c8" : "#5a6478",
                  }}
                >
                  {icon || ""}
                </span>
                <span style={{ flex: 1 }}>{label}</span>
                {soon && (
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 600,
                      color: "#9ca3af",
                      background: "#f1f5f9",
                      border: "1px solid #e2e8f0",
                      borderRadius: 9,
                      padding: "1px 6px",
                      marginLeft: 8,
                      letterSpacing: 0.3,
                    }}
                  >
                    SOON
                  </span>
                )}
                {shortcut && (
                  <span
                    style={{
                      fontSize: 10.5,
                      color: "#9ca3af",
                      whiteSpace: "nowrap",
                      marginLeft: 16,
                    }}
                  >
                    {shortcut}
                  </span>
                )}
                {arrow && (
                  <span
                    style={{ fontSize: 10, color: "#9ca3af", marginLeft: 4 }}
                  >
                    ▶
                  </span>
                )}
              </button>
            );

            // Checkmark item (for toggleable views)
            const CheckItem = ({ checked, label, shortcut, onClick }) => (
              <button
                onClick={() => {
                  closeAll();
                  onClick?.();
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  width: "100%",
                  textAlign: "left",
                  padding: "5px 14px 5px 10px",
                  fontSize: 12.5,
                  border: "none",
                  background: "none",
                  cursor: "pointer",
                  borderRadius: 3,
                  color: "#1e2433",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "#e8f0fe";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "none";
                }}
              >
                <span
                  style={{
                    width: 18,
                    flexShrink: 0,
                    fontSize: 12,
                    textAlign: "center",
                    color: "#2563eb",
                  }}
                >
                  {checked ? "✓" : ""}
                </span>
                <span style={{ flex: 1 }}>{label}</span>
                {shortcut && (
                  <span
                    style={{
                      fontSize: 10.5,
                      color: "#9ca3af",
                      whiteSpace: "nowrap",
                      marginLeft: 16,
                    }}
                  >
                    {shortcut}
                  </span>
                )}
              </button>
            );

            // Dropdown container
            const MenuTitle = ({ children, w = 220, open, toggle, menu }) => (
              <div style={{ position: "relative" }}>
                <button
                  onClick={() => {
                    closeAll();
                    if (!open) toggle(true);
                  }}
                  onMouseEnter={() => {
                    const anyOpen = [
                      showExportMenu,
                      showEditMenu,
                      showAddMenu,
                      showFormatMenu,
                      showViewMenu,
                      showToolsMenu,
                    ].some(Boolean);
                    if (anyOpen) {
                      closeAll();
                      toggle(true);
                    }
                  }}
                  style={{
                    padding: "3px 9px",
                    fontSize: 13,
                    fontWeight: 500,
                    border: "none",
                    background: open ? "#dbeafe" : "none",
                    borderRadius: 4,
                    cursor: "pointer",
                    color: open ? "#1d4ed8" : "#1e2433",
                  }}
                >
                  {children}
                </button>
                {open && (
                  <div
                    style={{
                      position: "absolute",
                      top: "calc(100% + 2px)",
                      left: 0,
                      zIndex: 200,
                      background: "white",
                      border: "1px solid #d1d5db",
                      borderRadius: 7,
                      boxShadow: "0 10px 30px rgba(0,0,0,0.14)",
                      minWidth: w,
                      padding: "5px 0",
                      userSelect: "none",
                    }}
                    onMouseLeave={() => toggle(false)}
                  >
                    {menu}
                  </div>
                )}
              </div>
            );

            // ── FILE ───────────────────────────────────────────────────────────
            const fileMenu = (
              <>
                <Item
                  icon={<FilePlus size={14} strokeWidth={2} />}
                  label="New…"
                  shortcut="Ctrl+N"
                  onClick={goHome}
                />
                <Item
                  icon={<FolderOpen size={14} strokeWidth={2} />}
                  label="Open…"
                  shortcut="Ctrl+O"
                  onClick={handleOpenClick}
                />
                <Item
                  icon=""
                  label="Open recent"
                  onClick={handleOpenRecentClick}
                />
                <Sep />
                <Item
                  icon={<Save size={14} strokeWidth={2} />}
                  label="Save"
                  shortcut="Ctrl+S"
                  onClick={() => doSave({ asNew: false })}
                />
                <Item
                  icon=""
                  label="Save as…"
                  shortcut="Ctrl+Shift+S"
                  onClick={() => doSave({ asNew: true })}
                />
                <Sep />
                <Item
                  icon=""
                  label="Export MusicXML"
                  shortcut="Ctrl+Shift+X"
                  onClick={() => exportMusicXML(score)}
                />
                <Item
                  icon=""
                  label="Export MIDI"
                  shortcut="Ctrl+Shift+M"
                  onClick={() => exportMIDI(score)}
                />
                <Item
                  icon={<Music4 size={14} strokeWidth={2} />}
                  label="Convert to Sol-fa…"
                  onClick={handleConvertToSolfa}
                />
                <Item icon="" label="Export…" arrow disabled soon />
                <Sep />
                <Item
                  icon={<Printer size={14} strokeWidth={2} />}
                  label="Print…"
                  shortcut="Ctrl+P"
                  onClick={() => {
                    printScore(score);
                  }}
                />
                <Item
                  icon={<UploadCloud size={14} strokeWidth={2} />}
                  label="Publish to FaithLibrary…"
                  onClick={() => setShowPublish(true)}
                />
                <Sep />
                <Item icon="" label="Score properties…" disabled soon />
                <Item
                  icon={<Power size={14} strokeWidth={2} />}
                  label="Quit"
                  shortcut="Ctrl+Q"
                  danger
                  onClick={() => window.close()}
                />
              </>
            );

            // ── EDIT ───────────────────────────────────────────────────────────
            const editMenu = (
              <>
                <Item
                  icon={<Undo2 size={14} strokeWidth={2} />}
                  label="Undo"
                  shortcut="Ctrl+Z"
                  onClick={undo}
                  disabled={_undoStack.length === 0}
                />
                <Item
                  icon={<Redo2 size={14} strokeWidth={2} />}
                  label="Redo"
                  shortcut="Ctrl+Y"
                  onClick={redo}
                />
                <Item icon="" label="History" disabled soon />
                <Sep />
                <Item
                  icon={<Scissors size={14} strokeWidth={2} />}
                  label="Cut"
                  shortcut="Ctrl+X"
                  disabled
                  soon
                />
                <Item
                  icon={<Copy size={14} strokeWidth={2} />}
                  label="Copy"
                  shortcut="Ctrl+C"
                  onClick={() => {
                    if (selectedMeasureIndex !== null)
                      copyMeasure(selectedPartId, selectedMeasureIndex);
                  }}
                />
                <Item
                  icon={<Clipboard size={14} strokeWidth={2} />}
                  label="Paste"
                  shortcut="Ctrl+V"
                  onClick={() => {
                    if (selectedMeasureIndex !== null)
                      pasteMeasure(selectedPartId, selectedMeasureIndex);
                  }}
                />
                <Item
                  icon=""
                  label="Paste half duration"
                  shortcut="Ctrl+Shift+Q"
                  disabled
                  soon
                />
                <Item
                  icon=""
                  label="Paste double duration"
                  shortcut="Ctrl+Shift+W"
                  disabled
                  soon
                />
                <Item
                  icon=""
                  label="Swap with clipboard"
                  shortcut="Ctrl+Shift+X"
                  disabled
                  soon
                />
                <Sep />
                <Item
                  icon={<Trash2 size={14} strokeWidth={2} />}
                  label="Delete"
                  shortcut="Del"
                  onClick={() => {
                    if (selectedNoteId)
                      deleteNote(
                        selectedPartId,
                        selectedMeasureIndex,
                        selectedNoteId,
                      );
                    else if (selectedMeasureIndex !== null)
                      clearMeasureColumn(selectedMeasureIndex);
                  }}
                />
                <Sep />
                <Item
                  icon=""
                  label="Select all"
                  shortcut="Ctrl+A"
                  onClick={() => {
                    const lastIdx = (score.parts[0]?.measures.length || 1) - 1;
                    if (!selectedPartId && score.parts[0])
                      selectMeasure(score.parts[0].id, 0);
                    setMeasureRange(0, lastIdx);
                  }}
                />
                <Item icon="" label="Select section" disabled soon />
                <Item
                  icon=""
                  label="Find / Go to"
                  shortcut="Ctrl+F"
                  onClick={async () => {
                    const lastIdx = (score.parts[0]?.measures.length || 1) - 1;
                    const raw = await dialog.prompt(
                      `Which bar? (1–${lastIdx + 1})`,
                      {
                        title: "Go to bar",
                        inputType: "number",
                        confirmLabel: "Go",
                        validate: (v) => {
                          const k = parseInt(v, 10);
                          return Number.isFinite(k) && k >= 1 && k <= lastIdx + 1
                            ? ""
                            : `Enter a bar number from 1 to ${lastIdx + 1}`;
                        },
                      },
                    );
                    if (raw === null) return;
                    const n = parseInt(raw, 10);
                    const partId = selectedPartId || score.parts[0]?.id;
                    if (partId) selectMeasure(partId, n - 1);
                  }}
                />
                <Sep />
                <Item
                  icon={<Settings size={14} strokeWidth={2} />}
                  label="Preferences…"
                  disabled
                  soon
                />
              </>
            );

            // ── VIEW ───────────────────────────────────────────────────────────
            const viewMenu = (
              <>
                <Item
                  icon=""
                  label="Full screen"
                  shortcut="F11"
                  onClick={() => {
                    document.fullscreenElement
                      ? document.exitFullscreen()
                      : document.documentElement.requestFullscreen();
                  }}
                />
                <Sep />
                <CheckItem
                  checked
                  label="Palettes"
                  shortcut="F9"
                  onClick={() => {}}
                />
                <CheckItem
                  checked={false}
                  label="Master palette"
                  shortcut="Shift+F9"
                  onClick={() => {}}
                />
                <CheckItem
                  checked
                  label="Layout"
                  shortcut="F7"
                  onClick={() => {}}
                />
                <CheckItem
                  checked
                  label="Properties"
                  shortcut="F8"
                  onClick={() => {}}
                />
                <Item icon="" label="Selection filter" disabled soon />
                <Item icon="" label="History" disabled soon />
                <Item icon="" label="Navigator" disabled soon />
                <Sep />
                <Item
                  icon={<PianoIcon size={14} strokeWidth={2} />}
                  label="Piano keyboard"
                  shortcut="P"
                  onClick={() => setShowPiano((v) => !v)}
                />
                <Item icon="" label="Mixer" shortcut="F10" disabled soon />
                <Item icon="" label="Playback setup" disabled soon />
                <Sep />
                <Item icon="" label="Toolbars" arrow disabled soon />
                <Item icon="" label="Workspaces" arrow disabled soon />
                <Sep />
                <CheckItem
                  checked={darkMode}
                  label="Dark mode"
                  onClick={() => {
                    const n = !darkMode;
                    setDarkMode(n);
                    localStorage.setItem("faithscore_dark", n ? "1" : "0");
                  }}
                />
                <Sep />
                <Item
                  icon=""
                  label="Zoom in"
                  shortcut="Ctrl++"
                  onClick={() => setZoom(Math.min(2, zoom + 0.1))}
                />
                <Item
                  icon=""
                  label="Zoom out"
                  shortcut="Ctrl+−"
                  onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}
                />
                <Item
                  icon=""
                  label="Reset zoom (80%)"
                  shortcut="Ctrl+0"
                  onClick={() => setZoom(0.8)}
                />
              </>
            );

            // ── ADD ────────────────────────────────────────────────────────────
            const addMenu = (
              <>
                <Item icon="♩" label="Notes" arrow disabled soon />
                <Item icon="" label="Intervals" arrow disabled soon />
                <Item icon="" label="Tuplets" arrow disabled soon />
                <Sep />
                <Item icon="" label="Measures" arrow></Item>
                <Label text="Measures" />
                <Item
                  icon=""
                  label="Insert measure"
                  shortcut="Ins"
                  onClick={addMeasure}
                />
                <Item icon="" label="Insert measures…" disabled soon />
                <Item
                  icon=""
                  label="Append measure"
                  shortcut="Ctrl+B"
                  onClick={addMeasure}
                />
                <Item
                  icon=""
                  label="Append measures…"
                  onClick={async () => {
                    const raw = await dialog.prompt(
                      "How many bars should be added to the end?",
                      {
                        title: "Append bars",
                        defaultValue: "4",
                        inputType: "number",
                        confirmLabel: "Add bars",
                        validate: (v) => {
                          const k = parseInt(v, 10);
                          return Number.isFinite(k) && k >= 1 && k <= 200
                            ? ""
                            : "Enter a number from 1 to 200";
                        },
                      },
                    );
                    if (raw === null) return;
                    const n = parseInt(raw, 10);
                    for (let i = 0; i < n; i++) addMeasure();
                  }}
                />
                <Sep />
                <Item icon="" label="Frames" arrow disabled soon />
                <Item icon="" label="Text" arrow disabled soon />
                <Sep />
                <Label text="Lines & markings" />
                <Item icon="⌢" label="Tie" shortcut="T" onClick={toggleTie} />
                <Item
                  icon="⌣"
                  label="Slur"
                  shortcut="S"
                  onClick={toggleSlurStart}
                />
                <Item
                  icon="³"
                  label="Triplet"
                  onClick={() => insertTriplet()}
                />
                <Sep />
                <Item
                  icon=""
                  label="Add rehearsal mark"
                  onClick={async () => {
                    const idx = selectedMeasureIndex;
                    if (idx === null) {
                      dialog.alert("Click a bar first, then add the rehearsal mark.", {
                        tone: "warn",
                        title: "No bar selected",
                      });
                      return;
                    }
                    const letter = await dialog.prompt(
                      "What should the rehearsal mark say? (up to 3 characters)",
                      {
                        title: "Rehearsal mark",
                        defaultValue: "A",
                        confirmLabel: "Add mark",
                        validate: (v) => (v.trim() ? "" : "Enter a letter or number"),
                      },
                    );
                    if (letter)
                      useScoreStore
                        .getState()
                        .addRehearsalMark(idx, letter.trim().slice(0, 3));
                  }}
                />
                <Item
                  icon=""
                  label="Chords and fretboard diagrams"
                  arrow
                  disabled
                  soon
                />
              </>
            );

            // ── FORMAT ─────────────────────────────────────────────────────────
            const formatMenu = (
              <>
                <Item icon="" label="Style…" disabled soon />
                <Item
                  icon=""
                  label="Score info…"
                  onClick={() => setShowScoreInfo(true)}
                />
                <Item
                  icon=""
                  label="Page settings…"
                  onClick={() => setShowPageSettings(true)}
                />
                <CheckItem
                  label="Show sol-fa above staff"
                  checked={!!score.showSolfaAbove}
                  onClick={() => useScoreStore.getState().toggleSolfaAbove()}
                />
                <CheckItem
                  label="Show placement diagnostics"
                  checked={!!showPlacementDebug}
                  onClick={() =>
                    useScoreStore.getState().setShowPlacementDebug(!showPlacementDebug)
                  }
                />
                <CheckItem
                  label="Automatic layout (fit to width)"
                  checked={useScoreStore.getState().autoLayout}
                  onClick={() => useScoreStore.getState().setAutoLayout(true)}
                />
                <Item
                  icon=""
                  label="Fixed measures per system…"
                  onClick={async () => {
                    const v = await dialog.prompt("How many bars per line? (1–16)", {
                      title: "Fixed bars per line",
                      defaultValue: String(useScoreStore.getState().measuresPerLine ?? 4),
                      inputType: "number",
                      confirmLabel: "Apply",
                      validate: (x) => {
                        const k = parseInt(x, 10);
                        return Number.isFinite(k) && k >= 1 && k <= 16
                          ? ""
                          : "Enter a number from 1 to 16";
                      },
                    });
                    if (v === null) return;
                    const n = parseInt(v, 10);
                    if (!isNaN(n)) {
                      useScoreStore.getState().setMeasuresPerLine(n);
                      useScoreStore.getState().setAutoLayout(false);
                    }
                  }}
                />
                <Item icon="" label="Stretch" arrow disabled soon />
                <Sep />
                <Item
                  icon=""
                  label="Transpose up ½ step"
                  shortcut="Ctrl+↑"
                  onClick={() => transposeSelection(1)}
                />
                <Item
                  icon=""
                  label="Transpose down ½ step"
                  shortcut="Ctrl+↓"
                  onClick={() => transposeSelection(-1)}
                />
                <Item
                  icon=""
                  label="Transpose up octave"
                  shortcut="Ctrl+→"
                  onClick={() => transposeSelection(12)}
                />
                <Item
                  icon=""
                  label="Transpose down octave"
                  shortcut="Ctrl+←"
                  onClick={() => transposeSelection(-12)}
                />
                <Sep />
                <Item
                  icon=""
                  label="Reset text style overrides"
                  onClick={() => {}}
                  disabled
                  soon
                />
                <Item
                  icon=""
                  label="Reset beams"
                  onClick={() => {}}
                  disabled
                  soon
                />
                <Item
                  icon=""
                  label="Reset shapes and positions"
                  shortcut="Ctrl+R"
                  onClick={() => {}}
                  disabled
                  soon
                />
                <Item
                  icon=""
                  label="Reset entire score to default layout"
                  onClick={() => {}}
                  disabled
                  soon
                />
                <Sep />
                <Item icon="" label="Load style…" disabled soon />
                <Item icon="" label="Save style…" disabled soon />
              </>
            );

            // ── TOOLS ──────────────────────────────────────────────────────────
            const toolsMenu = (
              <>
                <Item
                  icon=""
                  label="Transpose…"
                  onClick={async () => {
                    const s = await dialog.prompt(
                      "How many semitones? Positive moves up, negative moves down.",
                      {
                        title: "Transpose",
                        defaultValue: "0",
                        inputType: "number",
                        confirmLabel: "Transpose",
                        validate: (x) => {
                          const k = Number(x);
                          return Number.isInteger(k) && k !== 0 && Math.abs(k) <= 48
                            ? ""
                            : "Enter a whole number other than 0 (up to 48 either way)";
                        },
                      },
                    );
                    if (s === null) return;
                    const n = parseInt(s, 10);
                    if (!isNaN(n) && n !== 0) transposeSelection(n);
                  }}
                />
                <Item icon="" label="Explode" disabled soon />
                <Item icon="" label="Implode" disabled soon />
                <Item icon="" label="Realize chord symbols" disabled soon />
                <Item icon="" label="Voices" arrow disabled soon />
                <Item icon="" label="Measures" arrow disabled soon />
                <Sep />
                <Item
                  icon={<Trash2 size={14} strokeWidth={2} />}
                  label="Remove selected range"
                  shortcut="Ctrl+Del"
                  onClick={() => {
                    if (selectedMeasureIndex !== null)
                      deleteMeasureColumn(selectedMeasureIndex);
                  }}
                />
                <Item icon="" label="Fill with slashes" disabled soon />
                <Item
                  icon=""
                  label="Toggle rhythmic slash notation"
                  disabled
                  soon
                />
                <Sep />
                <Item
                  icon=""
                  label="Change enharmonic spelling"
                  shortcut="J"
                  disabled
                  soon
                />
                <Item
                  icon=""
                  label="Optimize enharmonic spelling"
                  disabled
                  soon
                />
                <Item icon="" label="Regroup rhythms" disabled soon />
                <Item
                  icon=""
                  label="Resequence rehearsal marks"
                  disabled
                  soon
                />
                <Sep />
                <Item
                  icon=""
                  label="Remove empty trailing measures"
                  onClick={() => {}}
                  disabled
                  soon
                />
                <Sep />
                <Label text="AI Features" />
                <Item
                  icon={<Sparkles size={14} strokeWidth={2} />}
                  label="AI: Generate melody…"
                  onClick={() => dialog.toast("AI melody generation — coming soon!", { tone: "info" })}
                />
                <Item
                  icon={<Sparkles size={14} strokeWidth={2} />}
                  label="AI: Harmonize…"
                  onClick={() => dialog.toast("AI harmonization — coming soon!", { tone: "info" })}
                />
                <Item
                  icon={<Sparkles size={14} strokeWidth={2} />}
                  label="AI: Generate lyrics…"
                  onClick={() => dialog.toast("AI lyric generation — coming soon!", { tone: "info" })}
                />
              </>
            );

            return (
              <>
                <MenuTitle
                  open={showExportMenu}
                  toggle={setShowExportMenu}
                  w={240}
                  menu={fileMenu}
                >
                  File
                </MenuTitle>
                <MenuTitle
                  open={showEditMenu}
                  toggle={setShowEditMenu}
                  w={310}
                  menu={editMenu}
                >
                  Edit
                </MenuTitle>
                <MenuTitle
                  open={showViewMenu}
                  toggle={setShowViewMenu}
                  w={240}
                  menu={viewMenu}
                >
                  View
                </MenuTitle>
                <MenuTitle
                  open={showAddMenu}
                  toggle={setShowAddMenu}
                  w={260}
                  menu={addMenu}
                >
                  Add
                </MenuTitle>
                <MenuTitle
                  open={showFormatMenu}
                  toggle={setShowFormatMenu}
                  w={270}
                  menu={formatMenu}
                >
                  Format
                </MenuTitle>
                <MenuTitle
                  open={showToolsMenu}
                  toggle={setShowToolsMenu}
                  w={320}
                  menu={toolsMenu}
                >
                  Tools
                </MenuTitle>
              </>
            );
          })()}

          <div className="w-px h-4 bg-gray-200 mx-1" />

          {/* Undo / Redo */}
          <button
            onClick={undo}
            disabled={_undoStack.length === 0}
            title="Undo (Ctrl+Z)"
            className="w-7 h-7 flex items-center justify-center rounded text-gray-600 hover:bg-gray-100 disabled:opacity-30 transition-colors"
          >
            <Undo2 size={14} strokeWidth={2} />
          </button>
          <button
            onClick={redo}
            title="Redo (Ctrl+Y)"
            className="w-7 h-7 flex items-center justify-center rounded text-gray-600 hover:bg-gray-100 transition-colors"
          >
            <Redo2 size={14} strokeWidth={2} />
          </button>

          {/* Zoom */}
          <div className="w-px h-4 bg-gray-200 mx-1" />
          <button
            onClick={() => setZoom(zoom - 0.1)}
            title="Zoom out (Ctrl+-)"
            className="w-6 h-6 flex items-center justify-center rounded text-gray-600 hover:bg-gray-100"
          >
            <Minus size={13} strokeWidth={2} />
          </button>
          <span className="text-xs text-gray-500 w-9 text-center font-mono">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom(zoom + 0.1)}
            title="Zoom in (Ctrl+=)"
            className="w-6 h-6 flex items-center justify-center rounded text-gray-600 hover:bg-gray-100"
          >
            <Plus size={13} strokeWidth={2} />
          </button>

          <div className="flex-1" />

          {/* ── Playback controls + seek bar ── */}
          <div className="flex items-center gap-1.5 mr-2">
            {/* Rewind */}
            <button
              onClick={rewind}
              title="Rewind (stop)"
              className="w-8 h-8 flex items-center justify-center rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
            >
              <SkipBack size={15} fill="currentColor" strokeWidth={0} />
            </button>
            {/* Play / Pause — one consistent accent color, icon swaps in place */}
            <button
              onClick={isPlaying ? pause : handlePlay}
              title="Play/Pause (Space)"
              className="w-9 h-9 flex items-center justify-center rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors shadow-sm"
            >
              {isPlaying ? (
                <Pause size={16} fill="currentColor" strokeWidth={0} />
              ) : (
                <Play
                  size={16}
                  fill="currentColor"
                  strokeWidth={0}
                  style={{ marginLeft: 1.5 }}
                />
              )}
            </button>
            {/* Stop */}
            <button
              onClick={stop}
              title="Stop"
              className="w-8 h-8 flex items-center justify-center rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
            >
              <Square size={13} fill="currentColor" strokeWidth={0} />
            </button>

            {/* Seek bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                width: 160,
              }}
            >
              <input
                type="range"
                min={0}
                max={100}
                step={0.05}
                title="Drag to move the playback position · ←/→ while playing: 1 beat · Alt+←/→: 1 beat · Alt+Shift+←/→: 1 bar · Home: start"
                value={(() => {
                  if (scrubPct !== null) return scrubPct;
                  const totalSecs = getTotalSecs();
                  if (!(totalSecs > 0)) return 0;
                  return Math.min(100, (getCurrentSec() / totalSecs) * 100);
                })()}
                onPointerDown={() => setScrubPct(
                  (() => { const t = getTotalSecs(); return t > 0 ? Math.min(100, (getCurrentSec() / t) * 100) : 0; })(),
                )}
                onChange={(e) => {
                  const pct = parseFloat(e.target.value);
                  const secs = (pct / 100) * getTotalSecs();
                  if (scrubPct !== null) {
                    setScrubPct(pct);
                    previewSec(secs);
                  } else {
                    seekToSec(secs); // a click on the track, or the slider's own keys
                  }
                }}
                onPointerUp={(e) => {
                  if (scrubPct === null) return;
                  const secs = (parseFloat(e.currentTarget.value) / 100) * getTotalSecs();
                  setScrubPct(null);
                  seekToSec(secs);
                }}
                onPointerCancel={() => setScrubPct(null)}
                onKeyDown={(e) => {
                  // On the focused slider the arrows move the position by beats/bars.
                  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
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
                  width: "100%",
                  accentColor: "#2563eb",
                  cursor: "pointer",
                }}
              />
              <span
                className="text-gray-400 text-xs font-mono"
                style={{ minWidth: 78, fontSize: 10 }}
              >
                {(() => {
                  const sec = Math.floor(scrubPct !== null ? (scrubPct / 100) * getTotalSecs() : getCurrentSec());
                  const t = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
                  const pos = playbackBeat !== null
                    ? `${Math.floor(playbackBeat / 4) + 1}:${(Math.floor(playbackBeat) % 4) + 1}`
                    : "1:1";
                  return `${pos} · ${t}`;
                })()}
              </span>
            </div>

            {/* Tempo */}
            <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
              <span style={{ fontSize: 10, color: "#9ca3af" }}>♩=</span>
              <input
                type="number"
                min={20}
                max={300}
                defaultValue={score.tempo || 120}
                onChange={(e) => {
                  const v = parseInt(e.target.value);
                  if (v >= 20 && v <= 300) {
                    setTempoOverride(v);
                    setPlaybackTempo(v);
                  }
                }}
                style={{
                  width: 44,
                  fontSize: 11,
                  border: "1px solid #d1d5db",
                  borderRadius: 4,
                  padding: "2px 4px",
                  textAlign: "center",
                  color: "#374151",
                }}
              />
            </div>

            {/* Metronome */}
            <button
              onClick={() => {
                const v = toggleMetronome();
                setMetronomeOn(v);
              }}
              title="Metronome"
              className={`w-8 h-8 flex items-center justify-center rounded-md border transition-colors ${metronomeOn ? "bg-blue-50 border-blue-400 text-blue-600" : "border-gray-300 bg-white text-gray-600 hover:bg-gray-100"}`}
            >
              <Metronome size={16} strokeWidth={1.75} />
            </button>
            {/* Loop */}
            <button
              onClick={() => {
                const v = toggleLoop();
                setLoopOn(v);
              }}
              title="Loop"
              className={`w-8 h-8 flex items-center justify-center rounded-md border transition-colors ${loopOn ? "bg-blue-50 border-blue-400 text-blue-600" : "border-gray-300 bg-white text-gray-600 hover:bg-gray-100"}`}
            >
              <Repeat size={15} strokeWidth={2} />
            </button>
            {/* Piano */}
            <button
              onClick={() => setShowPiano((v) => !v)}
              title="Piano keyboard (P)"
              className={`w-8 h-8 flex items-center justify-center rounded-md border transition-colors ${showPiano ? "bg-blue-50 border-blue-400 text-blue-600" : "border-gray-300 bg-white text-gray-600 hover:bg-gray-100"}`}
            >
              <PianoIcon size={16} strokeWidth={1.75} />
            </button>
            {/* Mixer */}
            <button
              onClick={() => setShowMixer((v) => !v)}
              title="Mixer"
              className={`w-8 h-8 flex items-center justify-center rounded-md border transition-colors ${showMixer ? "bg-blue-50 border-blue-400 text-blue-600" : "border-gray-300 bg-white text-gray-600 hover:bg-gray-100"}`}
            >
              <SlidersHorizontal size={16} strokeWidth={1.75} />
            </button>
            {(samplesLoading || soundStatus.status === "loading") && (
              <span className="text-amber-500 text-xs animate-pulse">
                {soundStatus.status === "loading" && soundStatus.info?.stage === "download" && !soundStatus.info?.cached
                  ? `Loading instrument sounds${soundStatus.info.total ? ` ${Math.round((soundStatus.info.loaded / soundStatus.info.total) * 100)}%` : "…"}`
                  : "Loading…"}
              </span>
            )}
            {soundStatus.status === "error" && (
              <span
                className="text-red-500 text-xs"
                title={`${soundStatus.info?.message || ""} Playing with the basic piano sound instead.`}
              >
                Basic sound only
              </span>
            )}
          </div>

          {/* Dark mode */}
          <button
            onClick={() => {
              const next = !darkMode;
              setDarkMode(next);
              localStorage.setItem("scoreai_dark", next ? "1" : "0");
              document.documentElement.classList.toggle("dark", next);
            }}
            title="Toggle dark mode"
            className="w-8 h-8 flex items-center justify-center rounded-md border border-gray-300 bg-white text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors mr-2"
          >
            {darkMode ? (
              <Sun size={15} strokeWidth={1.75} />
            ) : (
              <Moon size={15} strokeWidth={1.75} />
            )}
          </button>

          <ThemeToggle />

          {/* Part manager moved to Sidebar → Parts tab */}

          {/* ── User badge + sign out ── */}
          {user && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginLeft: 4,
              }}
            >
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: "50%",
                  background: "linear-gradient(135deg,#2563eb,#7c3aed)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 11,
                  fontWeight: 700,
                  color: "white",
                  flexShrink: 0,
                }}
              >
                {(user.user_metadata?.full_name ||
                  user.email ||
                  "?")[0].toUpperCase()}
              </div>
              <span
                style={{
                  fontSize: 11,
                  color: "#374151",
                  maxWidth: 100,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {user.user_metadata?.full_name || user.email?.split("@")[0]}
              </span>
              <button
                onClick={handleSignOut}
                title="Sign out"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 11,
                  color: "#6b7280",
                  background: "none",
                  border: "1px solid #e5e7eb",
                  borderRadius: 5,
                  padding: "3px 8px",
                  cursor: "pointer",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.color = "#dc2626")}
                onMouseLeave={(e) => (e.currentTarget.style.color = "#6b7280")}
              >
                <LogOut size={12} strokeWidth={2} />
                Sign out
              </button>
            </div>
          )}
        </div>

        {/* ── Mixer panel (per-part volume) ── */}
        {showMixer && (
          <div
            style={{
              background: "#111827",
              borderBottom: "1px solid #374151",
              padding: "10px 16px",
              display: "flex",
              alignItems: "center",
              gap: 20,
              flexWrap: "wrap",
              flexShrink: 0,
            }}
          >
            {score.parts.map((part) => {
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
                  <span
                    style={{ fontSize: 12, fontWeight: 700, color: "#e5e7eb" }}
                  >
                    {part.name || "Part"}
                  </span>
                  <InstrumentSelect
                    dark
                    value={part.instrument}
                    onChange={(id) => setPartInstrument(part.id, id)}
                    style={{ width: 118 }}
                  />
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
                  <button
                    onClick={() => setPartSolo(part.id, !part.mix?.solo)}
                    title="Solo — hear only this part"
                    style={{
                      width: 40, height: 20, borderRadius: 4, border: "none", cursor: "pointer",
                      fontSize: 9, fontWeight: 700,
                      background: part.mix?.solo ? "#f59e0b" : "#374151", color: "white",
                    }}
                  >
                    SOLO
                  </button>
                  <label style={{ fontSize: 9, color: "#9ca3af", display: "flex", flexDirection: "column", alignItems: "center", gap: 1 }}>
                    PAN {Math.abs(part.mix?.pan ?? 0) < 4 ? "C" : (part.mix.pan < 0 ? "L" : "R") + Math.abs(part.mix.pan)}
                    <input
                      type="range" min={-100} max={100} value={part.mix?.pan ?? 0}
                      onChange={(e) => setPartPan(part.id, Number(e.target.value))}
                      onDoubleClick={() => setPartPan(part.id, 0)}
                      style={{ width: 80 }}
                    />
                  </label>
                </div>
              );
            })}
          </div>
        )}

        {/* ── Score info + status bar ── */}
        <div className="bg-white border-b border-gray-200 px-4 py-1.5 flex items-center gap-4 flex-shrink-0">
          <input
            value={score.title}
            onChange={(e) => setTitle(e.target.value)}
            className="border-b border-gray-300 focus:border-blue-500 text-gray-800 text-sm font-semibold outline-none w-48 pb-0.5 bg-transparent"
            placeholder="Score Title"
          />
          <input
            value={score.composer || ""}
            onChange={(e) => setComposer(e.target.value)}
            className="border-b border-gray-300 focus:border-blue-500 text-gray-600 text-sm outline-none w-36 pb-0.5 bg-transparent"
            placeholder="Composer"
          />

          <div className="flex-1" />

          {/* Status indicators */}
          <div className="flex items-center gap-3 text-xs">
            <span
              title={
                autosaveStatus === "saved"
                  ? "Autosaved to this browser"
                  : "Saving…"
              }
              className="flex items-center gap-1 font-medium text-gray-400"
            >
              {autosaveStatus === "saving" ? "Saving…" : "✓ Saved"}
            </span>

            <span
              className={`px-2.5 py-0.5 rounded-full font-medium border
            ${
              inputMode === "note"
                ? "bg-green-50 text-green-700 border-green-300"
                : "bg-gray-100 text-gray-600 border-gray-300"
            }`}
            >
              {inputMode === "note" ? "● Note Input" : "○ Select"}
            </span>

            {selectedMeasureIndex !== null && (
              <span className="text-gray-500">
                Bar {selectedMeasureIndex + 1}
              </span>
            )}

            {liveNote && (
              <span
                className={`font-medium ${liveNote.isRest ? "text-sky-600" : "text-orange-600"}`}
              >
                {liveNote.isRest
                  ? `${liveNote.duration}${liveNote.dots ? "." : ""} rest`
                  : `${liveNote.pitch?.step}${liveNote.pitch?.octave}`}{" "}
                selected
              </span>
            )}
          </div>

          {/* Tie / Slur / Transpose quick buttons */}
          <button
            onClick={toggleTie}
            title="Toggle tie on selected note (T)"
            className="text-xs border border-gray-300 text-gray-700 hover:bg-gray-100 px-2.5 py-1.5 rounded transition-colors"
          >
            ⌢ Tie
          </button>
          <button
            onClick={toggleSlurStart}
            title="Toggle slur on selected note (Shift+S)"
            className="text-xs border border-gray-300 text-gray-700 hover:bg-gray-100 px-2.5 py-1.5 rounded transition-colors"
          >
            ⌣ Slur
          </button>
          <button
            onClick={addMeasure}
            className="text-xs border border-gray-300 text-gray-700 hover:bg-gray-100 px-3 py-1.5 rounded transition-colors"
          >
            + Bar (M)
          </button>
          <div style={{ position: "relative" }}>
            <button
              onClick={() => setShowShortcuts((v) => !v)}
              title="Keyboard shortcuts"
              className="text-xs border border-gray-300 text-gray-700 hover:bg-gray-100 px-2.5 py-1.5 rounded transition-colors"
            >
              ⌨ Shortcuts
            </button>
            {showShortcuts && (
              <>
                <div
                  style={{ position: "fixed", inset: 0, zIndex: 40 }}
                  onClick={() => setShowShortcuts(false)}
                />
                <div
                  style={{
                    position: "absolute",
                    top: "calc(100% + 6px)",
                    right: 0,
                    zIndex: 50,
                    width: 460,
                    maxHeight: "70vh",
                    overflowY: "auto",
                    background: "white",
                    border: "1px solid #e5e7eb",
                    borderRadius: 10,
                    boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
                    padding: "12px 14px",
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: "#374151", marginBottom: 8 }}>
                    Keyboard shortcuts
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 16px" }}>
                    {[
["← / → (playing)", "Playback ±1 beat"],
["Alt+← / →", "Playback ±1 beat"],
["Alt+Shift+← / →", "Playback ±1 bar"],
["Home", "Playback to start"],
["N", "Note mode"],
            ["S", "Select"],
            ["A–G", "Natural note"],
            ["Enter", "Chromatic"],
            ["1–6", "Duration"],
            [".", "Dot"],
            ["⇧+A–G", "Chord"],
            ["J", "Chord mode"],
            ["L", "Lyric"],
            ["T", "Tie"],
            ["↑↓", "Diatonic step"],
            ["⌥↑↓", "Chromatic"],
            ["⇧↑↓", "Octave"],
            ["←→", "Navigate"],
            ["Del", "Delete"],
            ["M", "Add bar"],
            ["Ctrl+Z", "Undo"],
            ["Ctrl+Y", "Redo"],
            ["Ctrl+C", "Copy bar"],
            ["Ctrl+V", "Paste"],
            ["Ctrl+↑↓", "Transpose ½"],
            ["Ctrl+←→", "Transpose 8ve"],
            ["Ctrl+ +/-", "Zoom"]
                    ].map(([k, v]) => (
                      <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "#4b5563" }}>
                        <kbd className="bg-gray-100 border border-gray-300 px-1.5 py-0.5 rounded text-gray-600 font-mono" style={{ minWidth: 54, textAlign: "center" }}>
                          {k}
                        </kbd>
                        {v}
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* ── Toolbar ── */}
        <Toolbar />

        {/* ── Note editor panel (staff mode) or Solfa editor toolbar (solfa mode) ── */}
        <NoteEditor />
      </div>
      {/* end sticky top chrome */}

      {/* ── Main area: Sidebar + Score canvas ── */}
      <div
        style={{ display: "flex", flex: 1, overflow: "hidden", minHeight: 0 }}
      >
        {/* Sidebar — normal flow, fills height of this flex row */}
        <Sidebar
          collapsed={sidebarCollapsed}
          setCollapsed={setSidebarCollapsed}
        />

        {/* ── Score canvas — A4 page layout ── */}
        <main
          className="flex-1 overflow-auto p-6"
          id="score-main"
          style={{ paddingBottom: showPiano ? 180 : 48, background: "#c3c9d4" }}
        >
          {/*
          Zoom wrapper: scales the entire page (white paper + score) together.
          transform-origin: top center means it grows/shrinks from the top middle,
          keeping the page centred. The outer div has enough height to avoid clipping.
        */}
          <div
            style={{
              display: "flex",
              justifyContent: "center",
              minHeight: `${1556 * zoom}px`,
            }}
          >
            <div
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: "top center",
                width: "100%",
                maxWidth: 1100,
                flexShrink: 0,
              }}
            >
              {/* Page 1 always has the title header */}
              <div
                className="score-page bg-white mx-auto"
                style={{
                  width: "100%",
                  maxWidth: 1100, // comfortable screen width for editing
                  minHeight: 1556, // A4 proportions: 1100 × (297/210) ≈ 1556px
                  padding: "60px 60px 60px 60px", // 60px = ~15mm at screen scale
                  marginBottom: 24,
                  boxSizing: "border-box",
                  position: "relative",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.25), 0 6px 18px rgba(0,0,0,0.18)",
                }}
                onContextMenu={handleContextMenu}
              >
                {/* Score header — data-print-header marks elements for print extraction */}
                <div
                  data-print-header="1"
                  style={{
                    textAlign: "center",
                    marginBottom: 20,
                    paddingBottom: 4,
                  }}
                >
                  <div
                    style={{
                      fontSize: 28,
                      fontWeight: 700,
                      fontFamily: FONT_SCORE,
                      color: "#111",
                      margin: 0,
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

                {/* Score notation */}
                <div style={{ width: "100%", overflow: "visible" }}>
                  <ScoreRenderer />
                </div>
              </div>
            </div>
            {/* end zoom scale wrapper */}
          </div>
          {/* end zoom flex centering wrapper */}
        </main>
      </div>
      {/* end sidebar+canvas flex row */}

      {/* ── Piano keyboard — fixed above the bottom bar ── */}
      {showPiano && (
        <div
          style={{
            position: "fixed",
            bottom: 32,
            left: 0,
            right: 0,
            zIndex: 59,
            boxShadow: "0 -4px 20px rgba(0,0,0,0.4)",
          }}
        >
          <PianoKeyboard />
        </div>
      )}

      {showPublish && (
        <PublishToFaithLibrary
          score={score}
          mode="staff"
          onClose={() => setShowPublish(false)}
        />
      )}

      {/* ── Bottom bar — fixed at bottom of viewport ── */}
      <div
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          height: 32,
          background: "#1e293b",
          borderTop: "1px solid #334155",
          display: "flex",
          alignItems: "center",
          padding: "0 12px",
          zIndex: 60,
          gap: 8,
        }}
      >
        <button
          onClick={() => setShowPiano((v) => !v)}
          title="Toggle piano keyboard (P)"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            padding: "2px 10px",
            borderRadius: 4,
            border: "none",
            background: showPiano ? "#3b82f6" : "#334155",
            color: showPiano ? "white" : "#94a3b8",
            fontSize: 11,
            fontWeight: 600,
            cursor: "pointer",
            transition: "all 0.15s",
          }}
        >
          <span
            style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <PianoIcon size={13} strokeWidth={2} /> Piano Keyboard
            {showPiano ? (
              <ChevronUp size={12} strokeWidth={2} />
            ) : (
              <ChevronDown size={12} strokeWidth={2} />
            )}
          </span>
        </button>
        <span style={{ color: "#475569", fontSize: 10 }}>
          Press P to toggle · Click key to insert note
        </span>
      </div>

      {/* ── Context menu ── */}
      {contextMenu && (
        <div
          ref={ctxRef}
          className="fixed z-50 bg-white border border-gray-200 rounded shadow-xl py-1 w-52 text-sm"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <div className="px-3 py-1 text-gray-400 text-xs border-b border-gray-100 mb-1">
            Bar {contextMenu.col + 1}
          </div>
          <button
            className="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-gray-100 text-gray-700"
            onClick={() => {
              addMeasure();
              setContextMenu(null);
            }}
          >
            <Plus size={13} strokeWidth={2} /> Add bar after
          </button>
          <button
            className="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-gray-100 text-gray-700"
            onClick={() => {
              clearMeasureColumn(contextMenu.col);
              setContextMenu(null);
            }}
          >
            <Eraser size={13} strokeWidth={2} /> Clear bar
          </button>
          <button
            className="w-full flex items-center gap-2 text-left px-3 py-1.5 hover:bg-red-50 text-red-600"
            onClick={() => {
              deleteMeasureColumn(contextMenu.col);
              setContextMenu(null);
            }}
          >
            <Trash2 size={13} strokeWidth={2} /> Delete bar
          </button>
        </div>
      )}
    </div>
  );
}