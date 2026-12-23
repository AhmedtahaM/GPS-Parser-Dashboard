export const T51_HEADER_PREFIX = 'T51^PDSUP'
export const T51_HEADER = `${T51_HEADER_PREFIX}1`
export const T51_FLAG = 'EE'
export const T51_TIME_FIELD = ''
export const DEVICE_ID_MIN = 4
export const DEVICE_ID_MAX = 16

const DEVICE_ID = new RegExp(`^\\d{${DEVICE_ID_MIN},${DEVICE_ID_MAX}}$`)

// Returns { ok: true, value } with the trimmed Device ID, or an error text for the form.
export function validateDeviceId(value) {
  const text = String(value ?? '').trim()
  if (!DEVICE_ID.test(text)) {
    return { ok: false, error: `Device ID must be ${DEVICE_ID_MIN} to ${DEVICE_ID_MAX} digits.` }
  }
  return { ok: true, value: text }
}

const pad2 = (n) => String(n).padStart(2, '0')

// Degrees with 2-digit minimum integer part and 4 decimals, e.g. 9.5 gives 09.5000.
export function formatDegrees(value) {
  const [whole, frac] = Math.abs(value).toFixed(4).split('.')
  return `${whole.padStart(2, '0')}.${frac}`
}

// UTC parts of a Date, as text: date DDMMYY, time HHMMSS and stamp YYYYMMDDHHMMSS.
export function utcParts(now) {
  const y = String(now.getUTCFullYear())
  const mo = pad2(now.getUTCMonth() + 1)
  const d = pad2(now.getUTCDate())
  const h = pad2(now.getUTCHours())
  const mi = pad2(now.getUTCMinutes())
  const s = pad2(now.getUTCSeconds())
  return { ddmmyy: `${d}${mo}${y.slice(2)}`, hhmmss: `${h}${mi}${s}`, stamp: `${y}${mo}${d}${h}${mi}${s}` }
}

// "09:00:04" (from the fix) becomes "090004".
function fixTimeDigits(time) {
  const digits = String(time ?? '').replace(/\D/g, '')
  return digits.length === 6 ? digits : null
}

export const T51_SEPARATOR = '\x1d'
export const T51_HEADER_FIELDS = ['T51', '^PDS', 'UP', '1']

// Builds one T51 packet from the live fix, or null when there is no position or the Device ID is bad.
export function buildT51Packet(fix, opts = {}) {
  if (!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude)) return null
  const id = validateDeviceId(opts.deviceId)
  if (!id.ok) return null
  const now = opts.now instanceof Date ? opts.now : new Date()
  const utc = utcParts(now)
  const header = opts.header ? [opts.header] : T51_HEADER_FIELDS
  const flag = opts.flag ?? T51_FLAG
  const forced = /^\d{6}$/.test(opts.timeField ?? '') ? opts.timeField : null
  const time = forced ?? fixTimeDigits(fix.time) ?? utc.hhmmss
  const heading = Number.isFinite(fix.heading) ? ((fix.heading % 360) + 360) % 360 : 0
  const fields = [
    ...header,
    id.value,
    formatDegrees(fix.latitude),
    fix.latitude < 0 ? 'S' : 'N',
    formatDegrees(fix.longitude),
    fix.longitude < 0 ? 'W' : 'E',
    heading.toFixed(2),
    time,
    utc.ddmmyy,
    '',
    ...String(flag).split(''),
    utc.stamp,
  ]
  return fields.join(T51_SEPARATOR)
}

export const T51_SAMPLE_FIX = { time: '09:00:04', latitude: 31.1845, longitude: 29.8676, heading: 36.49, speedKmh: null }
export const T51_SAMPLE_NOW = new Date(Date.UTC(2026, 11, 17, 9, 0, 10))
