// Pure NMEA 0183 parser for GGA, RMC, GSA and VTG sentences.

export const SUPPORTED_TYPES = ['GGA', 'RMC', 'GSA', 'VTG']

// Thresholds for accepting a position. A reading that fails any of them is not shown on the map.
export const MIN_FIX_QUALITY = 1
export const MIN_SATELLITES = 4
export const MAX_HDOP = 5
// A new position that would need more speed than this, compared with the last accepted one, is a jump.
export const MAX_SPEED_KMH = 200
// A jump is held back until this many readings in a row report it. Then the new place is accepted.
export const JUMP_CONFIRM_COUNT = 3

const MAX_LATITUDE = 90
const MAX_LONGITUDE = 180
const EARTH_RADIUS_M = 6371000
const KNOTS_TO_KMH = 1.852

const FIX_QUALITY = {
  0: 'No fix',
  1: 'GPS fix',
  2: 'DGPS fix',
  3: 'PPS fix',
  4: 'RTK fixed',
  5: 'RTK float',
  6: 'Estimated',
  7: 'Manual',
  8: 'Simulated',
}

const FIX_MODE = { 1: 'No fix', 2: '2D', 3: '3D' }

export const EMPTY_FIX = {
  time: null,
  latitude: null,
  longitude: null,
  fixLabel: null,
  fixMode: null,
  satellites: null,
  hdop: null,
  altitude: null,
  speedKmh: null,
  heading: null,
  // Status from the latest RMC sentence: true when A (valid), false when V (void), null before any RMC.
  rmcValid: null,
}

// XOR of every character between $ and *, as two uppercase hex digits.
export function checksumOf(body) {
  let sum = 0
  for (let i = 0; i < body.length; i += 1) sum ^= body.charCodeAt(i)
  return sum.toString(16).toUpperCase().padStart(2, '0')
}

function toInt(text) {
  if (!text) return null
  const value = parseInt(text, 10)
  return Number.isNaN(value) ? null : value
}

function toFloat(text) {
  if (!text) return null
  const value = parseFloat(text)
  return Number.isNaN(value) ? null : value
}

// ddmm.mmmm (2 degree digits) or dddmm.mmmm (3) to signed decimal degrees.
// Returns null for minutes outside 0 to 59.99, for values out of range, and for a hemisphere that does not match.
export function parseCoordinate(value, hemisphere, degreeDigits) {
  if (!value || value.length <= degreeDigits) return null
  const degrees = Number(value.slice(0, degreeDigits))
  const minutes = Number(value.slice(degreeDigits))
  if (!Number.isFinite(degrees) || !Number.isFinite(minutes)) return null
  if (minutes < 0 || minutes >= 60) return null
  const decimal = degrees + minutes / 60
  if (degreeDigits === 2) {
    if (decimal > MAX_LATITUDE) return null
    if (hemisphere === 'N') return decimal
    if (hemisphere === 'S') return -decimal
    return null
  }
  if (decimal > MAX_LONGITUDE) return null
  if (hemisphere === 'E') return decimal
  if (hemisphere === 'W') return -decimal
  return null
}

// Distance in meters between two { latitude, longitude } points (haversine formula).
export function distanceMeters(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180
  const dLat = toRad(b.latitude - a.latitude)
  const dLng = toRad(b.longitude - a.longitude)
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

// True when getting from prev to next in elapsedMs would need more than MAX_SPEED_KMH.
// Intervals under one second count as one second, so readings stamped at the same moment cannot hide a jump.
export function isImpossibleJump(prev, next, elapsedMs) {
  const hours = Math.max(elapsedMs / 1000, 1) / 3600
  const kmh = distanceMeters(prev, next) / 1000 / hours
  return kmh > MAX_SPEED_KMH
}

// Formats a signed value as an absolute number with a hemisphere letter.
export function formatCoordinate(value, positive, negative) {
  if (value === null || value === undefined) return null
  const letter = value < 0 ? negative : positive
  return `${Math.abs(value).toFixed(6)} ${letter}`
}

export function parseTime(text) {
  const match = /^(\d{2})(\d{2})(\d{2})/.exec(text || '')
  return match ? `${match[1]}:${match[2]}:${match[3]}` : null
}

function parseDate(text) {
  const match = /^(\d{2})(\d{2})(\d{2})$/.exec(text || '')
  if (!match) return null
  // Two-digit year: 70 to 99 is 19xx, 00 to 69 is 20xx.
  const year = Number(match[3]) >= 70 ? `19${match[3]}` : `20${match[3]}`
  return `${year}-${match[2]}-${match[1]}`
}

const PARSERS = {
  GGA: (f) => {
    const fixQuality = toInt(f[6])
    return {
      time: parseTime(f[1]),
      latitude: parseCoordinate(f[2], f[3], 2),
      longitude: parseCoordinate(f[4], f[5], 3),
      fixQuality,
      fixLabel: FIX_QUALITY[fixQuality] ?? null,
      satellites: toInt(f[7]),
      hdop: toFloat(f[8]),
      altitude: toFloat(f[9]),
    }
  },
  RMC: (f) => {
    const knots = toFloat(f[7])
    return {
      time: parseTime(f[1]),
      date: parseDate(f[9]),
      valid: f[2] === 'A',
      latitude: parseCoordinate(f[3], f[4], 2),
      longitude: parseCoordinate(f[5], f[6], 3),
      speedKnots: knots,
      speedKmh: knots === null ? null : knots * KNOTS_TO_KMH,
      course: toFloat(f[8]),
    }
  },
  GSA: (f) => {
    const usedIds = f.slice(3, 15).filter((id) => id !== '')
    return {
      fixMode: FIX_MODE[toInt(f[2])] ?? null,
      satellitesUsed: usedIds.length,
      pdop: toFloat(f[15]),
      hdop: toFloat(f[16]),
      vdop: toFloat(f[17]),
    }
  },
  VTG: (f) => {
    const knots = toFloat(f[5])
    const kmh = toFloat(f[7])
    return {
      course: toFloat(f[1]),
      speedKnots: knots,
      speedKmh: kmh ?? (knots === null ? null : knots * KNOTS_TO_KMH),
    }
  },
}

// Returns { ok: true, talker, type, data } or { ok: false, error }.
export function parseNmea(input) {
  const line = String(input ?? '').trim()
  if (!line.startsWith('$')) {
    return { ok: false, error: 'This is not an NMEA sentence. It should start with $.' }
  }
  const star = line.indexOf('*')
  if (star === -1) {
    return { ok: false, error: 'Checksum is missing. The sentence should end with * and two hex digits.' }
  }
  const body = line.slice(1, star)
  const given = line.slice(star + 1).trim().toUpperCase()
  if (!/^[0-9A-F]{2}$/.test(given)) {
    return { ok: false, error: 'Checksum must be two hex digits after *.' }
  }
  const expected = checksumOf(body)
  if (given !== expected) {
    return {
      ok: false,
      error: 'Checksum does not match. The sentence may be damaged or incomplete.',
      expected,
      given,
    }
  }
  const fields = body.split(',')
  const talker = fields[0].slice(0, 2)
  const type = fields[0].slice(2)
  if (!SUPPORTED_TYPES.includes(type)) {
    return { ok: false, talker, type, error: `Sentence type ${type || 'unknown'} is not supported.` }
  }
  return { ok: true, talker, type, data: PARSERS[type](fields) }
}

// True only for a GGA sentence with a real fix, enough satellites, a usable HDOP and both coordinates present.
export function hasValidPosition(parsed) {
  if (!parsed?.ok || parsed.type !== 'GGA') return false
  const d = parsed.data
  return (
    d.fixQuality >= MIN_FIX_QUALITY &&
    d.latitude !== null &&
    d.longitude !== null &&
    d.satellites !== null &&
    d.satellites >= MIN_SATELLITES &&
    d.hdop !== null &&
    d.hdop <= MAX_HDOP
  )
}

// Merges one parsed sentence into the running fix. Empty values keep the old value.
export function applySentence(fix, parsed) {
  if (!parsed.ok) return fix
  const d = parsed.data
  const keep = (next, prev) => (next === null || next === undefined ? prev : next)
  switch (parsed.type) {
    case 'GGA': {
      // A sentence without a valid fix updates the status fields but never moves the position.
      const valid = hasValidPosition(parsed)
      return {
        ...fix,
        time: valid ? d.time : fix.time,
        latitude: valid ? d.latitude : fix.latitude,
        longitude: valid ? d.longitude : fix.longitude,
        fixLabel: d.fixLabel,
        satellites: keep(d.satellites, fix.satellites),
        hdop: keep(d.hdop, fix.hdop),
        altitude: keep(d.altitude, fix.altitude),
      }
    }
    case 'RMC':
      // Status V (void) means the receiver has no fix, so speed and time are not taken from it.
      if (!d.valid) return { ...fix, rmcValid: false }
      return {
        ...fix,
        rmcValid: true,
        time: keep(d.time, fix.time),
        speedKmh: keep(d.speedKmh, fix.speedKmh),
        heading: keep(d.course, fix.heading),
      }
    case 'GSA':
      return {
        ...fix,
        fixMode: keep(d.fixMode, fix.fixMode),
        hdop: keep(d.hdop, fix.hdop),
      }
    case 'VTG':
      return {
        ...fix,
        speedKmh: keep(d.speedKmh, fix.speedKmh),
        heading: keep(d.course, fix.heading),
      }
    default:
      return fix
  }
}
