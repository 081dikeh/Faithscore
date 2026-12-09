// src/utils/theme.js
// Monochrome theme: every colour in the app — interface, notation, images, logo — is shown as
// black, white and grey. It is one CSS rule on <html class="mono"> (see index.css), so it is exact
// (R = G = B), covers everything including pop-ups and the score itself, and can be switched off
// again at any time. The choice is remembered; the default is ON.
import { useEffect, useState } from 'react'

const KEY = 'faithscore_mono'
const EVENT = 'faithscore-theme'

export function isMonochrome() {
  try { return localStorage.getItem(KEY) !== '0' } catch { return true }
}

export function applyMonochrome(on) {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('mono', !!on)
}

export function setMonochrome(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* storage unavailable: the theme just won't persist */ }
  applyMonochrome(on)
  window.dispatchEvent(new Event(EVENT))
}

/** [isOn, setOn] — stays in sync across every toggle in the app and across tabs. */
export function useMonochrome() {
  const [on, setOn] = useState(isMonochrome)
  useEffect(() => {
    const sync = () => setOn(isMonochrome())
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', sync) }
  }, [])
  return [on, setMonochrome]
}