import { DEFAULT_BRIDGE_URL } from './serverExit.js'

// The saved settings file is kept by the bridge on this computer, on the same address as the bridge.
export const SETTINGS_URL = `${DEFAULT_BRIDGE_URL.replace(/^ws/, 'http')}/settings`
export const SAVE_FAILED_TEXT =
  'Could not save the settings on this computer. Start the bridge, then change the setting again.'

// Reads the saved settings. Returns null when there are none yet or the bridge is not running.
export async function loadSavedSettings() {
  try {
    const res = await fetch(SETTINGS_URL, { cache: 'no-store' })
    if (!res.ok) return null
    const body = await res.json()
    return body?.settings && typeof body.settings === 'object' ? body.settings : null
  } catch {
    return null
  }
}

// Saves only the fields given. Saves run one after another, so the newest change always lands last.
let queue = Promise.resolve()
export function saveSettingsPatch(patch) {
  const run = queue.then(async () => {
    try {
      const res = await fetch(SETTINGS_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      return res.ok
    } catch {
      return false
    }
  })
  queue = run
  return run
}
