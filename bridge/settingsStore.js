// Keeps the dashboard settings in a small JSON file on this computer, in the settings folder next to the bridge.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SETTINGS_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'settings',
  'dashboard-settings.json',
)

// Only these keys are ever written. Anything else (for example a password or token) is dropped.
const RULES = {
  baudRate: (v) => [4800, 9600, 19200, 38400, 57600, 115200].includes(v),
  dataBits: (v) => [7, 8].includes(v),
  parity: (v) => ['none', 'even', 'odd'].includes(v),
  stopBits: (v) => [1, 2].includes(v),
  bridgeUrl: (v) => typeof v === 'string' && v.length <= 200 && /^wss?:\/\//.test(v),
  host: (v) => typeof v === 'string' && v.length <= 253,
  port: (v) => typeof v === 'string' && /^\d{0,5}$/.test(v),
  protocol: (v) => ['TCP', 'UDP'].includes(v),
  format: (v) => ['json', 'nmea', 't51', 'camco'].includes(v),
  // Device ID for the T51 packet: digits only, 4 to 16 digits (empty while not set).
  deviceId: (v) => typeof v === 'string' && /^(\d{4,16})?$/.test(v),
  // Asset ID for the CAMCO gps-pose packet: letters, digits, dot, dash or underscore (empty while not set).
  assetId: (v) => typeof v === 'string' && /^[A-Za-z0-9._-]{0,32}$/.test(v),
  // Optional T51 constants: a 6-digit time value (empty means the live fix time), and the flag text.
  t51TimeField: (v) => typeof v === 'string' && /^(\d{6})?$/.test(v),
  t51Flag: (v) => typeof v === 'string' && /^[A-Z0-9]{0,4}$/.test(v),
  // Add a newline after each T51 packet. Off by default: the T51 text is sent as-is.
  t51Newline: (v) => typeof v === 'boolean',
  intervalSec: (v) => ['1', '5', '10'].includes(v),
  // The chosen COM port: its place in the port list, and its USB id (vendor:product, or empty when it has none).
  portIndex: (v) => Number.isInteger(v) && v >= 0 && v <= 999,
  portUsb: (v) => typeof v === 'string' && /^([0-9a-f]{4}(:[0-9a-f]{4})?)?$/.test(v),
}

// Keeps only the known keys with allowed values. A bad value is left out, so the app uses its own default for it.
export function cleanSettings(input) {
  const out = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [key, allowed] of Object.entries(RULES)) {
    if (Object.prototype.hasOwnProperty.call(input, key) && allowed(input[key])) out[key] = input[key]
  }
  return out
}

// Reads the saved settings. A missing or broken file gives no saved settings, so the app starts from its defaults.
export function loadSettings(file) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`settings file could not be read: ${err.code || 'unknown'}`)
    return {}
  }
  try {
    return cleanSettings(JSON.parse(text))
  } catch {
    console.warn('settings file is not valid JSON, using defaults')
    return {}
  }
}

// Merges the given values into the saved ones and writes the whole file in one step.
export function saveSettings(file, patch) {
  const next = { ...loadSettings(file), ...cleanSettings(patch) }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`)
  fs.renameSync(tmp, file)
  return next
}
