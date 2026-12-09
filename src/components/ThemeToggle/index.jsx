// src/components/ThemeToggle/index.jsx
import { Contrast } from 'lucide-react'
import { useMonochrome } from '../../utils/theme'

// Switch for the monochrome (black / white / grey) theme.
//   <ThemeToggle />                  icon button, 32px (staff toolbar)
//   <ThemeToggle size={24} bare />   small borderless icon (Solfa toolbar)
//   <ThemeToggle labelled />         full-width button with a label (home screen)
export default function ThemeToggle({ size = 32, bare = false, labelled = false }) {
  const [on, setOn] = useMonochrome()
  const title = on ? 'Monochrome theme is on — click to bring colour back' : 'Switch to the monochrome (black / white / grey) theme'
  const base = {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer',
    color: '#4b5563', fontFamily: 'inherit',
  }
  const style = labelled
    ? { ...base, width: '100%', padding: '8px 12px', fontSize: 12.5, border: '1px solid #d1d5db', borderRadius: 7, background: 'white', marginBottom: 8 }
    : bare
      ? { ...base, width: size, height: size, border: 'none', borderRadius: 6, background: on ? '#e5e7eb' : 'transparent', color: on ? '#374151' : '#9ca3af' }
      : { ...base, width: size, height: size, border: '1px solid #d1d5db', borderRadius: 6, background: on ? '#e5e7eb' : 'white' }
  return (
    <button type="button" onClick={() => setOn(!on)} title={title} aria-pressed={on} aria-label="Monochrome theme" style={style}>
      <Contrast size={labelled ? 14 : 15} strokeWidth={1.75} />
      {labelled && <span style={{ whiteSpace: 'nowrap' }}>Monochrome: {on ? 'On' : 'Off'}</span>}
    </button>
  )
}