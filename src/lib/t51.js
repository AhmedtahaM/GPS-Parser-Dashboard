// T51 packet for the TCP fleet server. Pure functions only: no browser or bridge calls.
//
// Layout worked out from the sample packet (one header, then one record per position):
//   header  T51^PDSUP + record count       the digit is how many records follow (sample: 5 records gives PDSUP5, 2 records gives PDSUP2); this dashboard sends 1 record, so PDSUP1
//   device  30657646                       Device ID, digits only (4 to 16 digits, 8 in the sample)
//   lat     31.1845N                       degrees 2 digits, 4 decimals, N or S
//   lng     29.8676E                       degrees 2 digits, 4 decimals, E or W
//   heading 36.49                          course in degrees, 2 decimals, no padding (sample shows 36.49 and 214.74)
//   time    090004                         HHMMSS, see T51_TIME_FIELD below
//   date    171226                         DDMMYY (UTC)
//   flag    EE                             fixed flag text from settings (sample value EE)
//   sent    20261217090010                 YYYYMMDDHHMMSS (UTC) when the packet was built
//
// Update 2026-12-22 (Ahmed's instruction): the fields are joined with the 0x1D separator, not stuck together.
// This is a guess from the sample, which arrived copied through chat (invisible separators may have been lost).
// Speed is not in the sample, so the packet has no speed slot. See the README.

export const T51_HEADER_PREFIX = 'T51^PDSUP'
export const T51_HEADER = `${T51_HEADER_PREFIX}1`
export const T51_FLAG = 'EE'
// The sample's time field changes from record to record (090004, 090005) and sits right before the date,
// so it is read as the fix time. Leave the setting empty to use the live fix time; a 6-digit value forces it.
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

// Field separator: the GS control character (0x1D). It is invisible in most views.
export const T51_SEPARATOR = '\x1d'
// The header is four separate fields.
export const T51_HEADER_FIELDS = ['T51', '^PDS', 'UP', '1']

// Builds one T51 packet from the live fix. Returns null when there is no position or the Device ID is bad.
// The fields are joined with the 0x1D separator, with an empty field after the date.
// The flag is split into one field per character (EE becomes E, E).
// opts: { deviceId, now (Date, default current time), timeField ('' or 6 digits), flag, header (one custom header field) }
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
  // Course from the fix, kept in 0 to 360. No course yet gives 0.00.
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

// Sample fix and send time from the sample packet. Used by the Test packet preview when there is no live fix.
export const T51_SAMPLE_FIX = { time: '09:00:04', latitude: 31.1845, longitude: 29.8676, heading: 36.49, speedKmh: null }
export const T51_SAMPLE_NOW = new Date(Date.UTC(2026, 11, 17, 9, 0, 10))
