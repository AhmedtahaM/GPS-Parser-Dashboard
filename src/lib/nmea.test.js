import { describe, expect, it } from 'vitest'
import { applySentence, checksumOf, distanceMeters, EMPTY_FIX, formatCoordinate, hasValidPosition, isImpossibleJump, parseCoordinate, parseNmea } from './nmea.js'
import { LineSplitter } from './lineSplitter.js'

// Builds a sentence with the correct checksum for a test body.
function withChecksum(body) {
  return `$${body}*${checksumOf(body)}`
}

const SAMPLE_GGA = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47'

describe('parseNmea', () => {
  it('parses the standard GGA example', () => {
    const result = parseNmea(SAMPLE_GGA)
    expect(result.ok).toBe(true)
    expect(result.type).toBe('GGA')
    expect(result.talker).toBe('GP')
    expect(result.data.time).toBe('12:35:19')
    expect(result.data.latitude).toBeCloseTo(48 + 7.038 / 60, 9)
    expect(result.data.longitude).toBeCloseTo(11 + 31 / 60, 9)
    expect(result.data.fixQuality).toBe(1)
    expect(result.data.fixLabel).toBe('GPS fix')
    expect(result.data.satellites).toBe(8)
    expect(result.data.hdop).toBe(0.9)
    expect(result.data.altitude).toBe(545.4)
  })

  it('computes the example checksum as 47', () => {
    expect(checksumOf('GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')).toBe('47')
  })

  it('rejects a bad checksum', () => {
    const result = parseNmea('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*48')
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Checksum does not match/)
    expect(result.expected).toBe('47')
    expect(result.given).toBe('48')
  })

  it('parses an RMC sentence and converts knots to km/h', () => {
    const line = withChecksum('GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W')
    const result = parseNmea(line)
    expect(result.ok).toBe(true)
    expect(result.type).toBe('RMC')
    expect(result.data.valid).toBe(true)
    expect(result.data.latitude).toBeCloseTo(48 + 7.038 / 60, 9)
    expect(result.data.speedKnots).toBeCloseTo(22.4, 6)
    expect(result.data.speedKmh).toBeCloseTo(22.4 * 1.852, 6)
    expect(result.data.course).toBeCloseTo(84.4, 6)
    expect(result.data.date).toBe('1994-03-23')
  })

  it('gives empty coordinates and counts for an empty-field GGA', () => {
    const line = withChecksum('GNGGA,123519,,,,,0,00,,,M,,M,,')
    const result = parseNmea(line)
    expect(result.ok).toBe(true)
    expect(result.talker).toBe('GN')
    expect(result.data.time).toBe('12:35:19')
    expect(result.data.latitude).toBeNull()
    expect(result.data.longitude).toBeNull()
    expect(result.data.fixQuality).toBe(0)
    expect(result.data.fixLabel).toBe('No fix')
    expect(result.data.satellites).toBe(0)
    expect(result.data.hdop).toBeNull()
    expect(result.data.altitude).toBeNull()
  })

  it('applies south and west signs', () => {
    const line = withChecksum('GNGGA,123519,4807.038,S,01131.000,W,1,08,0.9,545.4,M,46.9,M,,')
    const result = parseNmea(line)
    expect(result.data.latitude).toBeCloseTo(-(48 + 7.038 / 60), 9)
    expect(result.data.longitude).toBeCloseTo(-(11 + 31 / 60), 9)
  })

  it('rejects a line that is not NMEA', () => {
    const result = parseNmea('Hello, this is not a GPS sentence')
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/not an NMEA sentence/)
  })

  it('reports a missing checksum', () => {
    const result = parseNmea('$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/Checksum is missing/)
  })

  it('reports an unsupported sentence type with a valid checksum', () => {
    const result = parseNmea(withChecksum('GPZDA,123519,08,12,2026,00,00'))
    expect(result.ok).toBe(false)
    expect(result.type).toBe('ZDA')
  })
})

describe('applySentence', () => {
  it('merges GGA, RMC, GSA and VTG into one fix', () => {
    let fix = EMPTY_FIX
    fix = applySentence(fix, parseNmea(SAMPLE_GGA))
    fix = applySentence(fix, parseNmea(withChecksum('GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W')))
    fix = applySentence(fix, parseNmea(withChecksum('GPGSA,A,3,04,05,,,,,,,,,,,2.5,1.3,2.1')))
    fix = applySentence(fix, parseNmea(withChecksum('GPVTG,054.7,T,034.4,M,005.5,N,010.2,K,A')))
    expect(fix.satellites).toBe(8)
    expect(fix.fixLabel).toBe('GPS fix')
    expect(fix.fixMode).toBe('3D')
    expect(fix.speedKmh).toBeCloseTo(10.2, 6)
    expect(fix.heading).toBeCloseTo(54.7, 6)
  })

  it('ignores a failed parse', () => {
    expect(applySentence(EMPTY_FIX, parseNmea('junk'))).toBe(EMPTY_FIX)
  })
})

describe('formatCoordinate', () => {
  it('shows an absolute value with a hemisphere letter', () => {
    expect(formatCoordinate(-11.5, 'E', 'W')).toBe('11.500000 W')
    expect(formatCoordinate(48.1173, 'N', 'S')).toBe('48.117300 N')
    expect(formatCoordinate(null, 'N', 'S')).toBeNull()
  })
})

describe('LineSplitter', () => {
  it('joins split chunks into whole lines', () => {
    const splitter = new LineSplitter()
    const out = []
    const controller = { enqueue: (line) => out.push(line) }
    splitter.transform('$GPGGA,1', controller)
    splitter.transform('23*00\r\nsecond', controller)
    splitter.flush(controller)
    expect(out).toEqual(['$GPGGA,123*00', 'second'])
  })
})

describe('position acceptance', () => {
  const accepted = (body) => hasValidPosition(parseNmea(withChecksum(body)))
  const GOOD = 'GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,'

  it('accepts a valid fix with enough satellites and a low HDOP', () => {
    expect(accepted(GOOD)).toBe(true)
    expect(accepted('GPGGA,123519,4807.038,N,01131.000,E,2,04,5.0,545.4,M,46.9,M,,')).toBe(true)
  })

  it('rejects a weak fix: no fix, too few satellites, high or missing HDOP', () => {
    expect(accepted('GPGGA,123519,4807.038,N,01131.000,E,0,08,0.9,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,4807.038,N,01131.000,E,1,03,0.9,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,4807.038,N,01131.000,E,1,08,5.1,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,4807.038,N,01131.000,E,1,08,,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,4807.038,N,01131.000,E,1,,0.9,545.4,M,46.9,M,,')).toBe(false)
  })

  it('rejects coordinates out of range', () => {
    // Latitude 99.1 (9906.000) and longitude 200.65 (20039.000) are both impossible.
    expect(accepted('GPGGA,123519,9906.000,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,4807.038,N,20039.000,E,1,08,0.9,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,9100.000,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')).toBe(false)
  })

  it('rejects minutes of 60 or more', () => {
    expect(accepted('GPGGA,123519,4860.000,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')).toBe(false)
    expect(accepted('GPGGA,123519,4807.038,N,01165.000,E,1,08,0.9,545.4,M,46.9,M,,')).toBe(false)
  })

  it('rejects a hemisphere letter that does not match the coordinate', () => {
    expect(accepted('GPGGA,123519,4807.038,E,01131.000,N,1,08,0.9,545.4,M,46.9,M,,')).toBe(false)
  })

  it('keeps the edge values 90 degrees latitude and 180 degrees longitude', () => {
    expect(parseCoordinate('9000.000', 'N', 2)).toBe(90)
    expect(parseCoordinate('18000.000', 'W', 3)).toBe(-180)
    expect(parseCoordinate('9000.100', 'N', 2)).toBeNull()
  })
})

describe('distanceMeters and isImpossibleJump', () => {
  it('measures one degree of latitude as about 111 km', () => {
    const meters = distanceMeters({ latitude: 48, longitude: 11 }, { latitude: 49, longitude: 11 })
    expect(meters / 1000).toBeGreaterThan(110.5)
    expect(meters / 1000).toBeLessThan(111.5)
  })

  it('flags a move faster than 200 km/h and allows a normal move', () => {
    const start = { latitude: 48.1173, longitude: 11.5167 }
    // About 111 km in one second.
    expect(isImpossibleJump(start, { latitude: 49.1173, longitude: 11.5167 }, 1000)).toBe(true)
    // About 3.7 m in one second.
    expect(isImpossibleJump(start, { latitude: 48.1175, longitude: 11.5167 }, 1000)).toBe(false)
    // The same 111 km over one hour is about 111 km/h, which is possible. Over ten minutes it is not.
    expect(isImpossibleJump(start, { latitude: 49.1173, longitude: 11.5167 }, 3600000)).toBe(false)
    expect(isImpossibleJump(start, { latitude: 49.1173, longitude: 11.5167 }, 600000)).toBe(true)
  })
})
