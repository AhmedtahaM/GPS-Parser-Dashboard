// Pure NMEA 0183 parser for GGA, RMC, GSA and VTG sentences.

export const SUPPORTED_TYPES = ['GGA', 'RMC', 'GSA', 'VTG']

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
export function parseCoordinate(value, hemisphere, degreeDigits) {
  if (!value || value.length <= degreeDigits) return null
  const degrees = Number(value.slice(0, degreeDigits))
  const minutes = Number(value.slice(degreeDigits))
  if (!Number.isFinite(degrees) || !Number.isFinite(minutes)) return null
  const decimal = degrees + minutes / 60
  if (hemisphere === 'N' || hemisphere === 'E') return decimal
  if (hemisphere === 'S' || hemisphere === 'W') return -decimal
  return null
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

// True only for a GGA sentence with fix quality above 0 and both coordinates present.
export function hasValidPosition(parsed) {
  if (!parsed?.ok || parsed.type !== 'GGA') return false
  const d = parsed.data
  return d.fixQuality > 0 && d.latitude !== null && d.longitude !== null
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
      // Status V (void) means the receiver has no fix, so the sentence is ignored.
      if (!d.valid) return fix
      return {
        ...fix,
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
