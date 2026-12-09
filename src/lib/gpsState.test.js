import { describe, expect, it } from 'vitest'
import { checksumOf, hasValidPosition, parseNmea } from './nmea.js'
import { INITIAL_GPS_STATE, reduceLine, TRAIL_LIMIT } from './gpsState.js'
import { overviewSummary } from './gpsView.js'

// Builds a sentence with the correct checksum for a test body.
function withChecksum(body) {
  return `$${body}*${checksumOf(body)}`
}

const FIX_GGA = '$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47'
const NO_FIX_GGA = withChecksum('GPGGA,123520,,,,,0,00,99.9,,M,,M,,')
const EMPTY_COORDS_GGA = withChecksum('GPGGA,123521,,,,,1,04,1.2,10.0,M,,M,,')
const VOID_RMC = withChecksum('GPRMC,123522,V,,,,,0.0,0.0,090626,,,N')

describe('hasValidPosition', () => {
  it('accepts a GGA with fix quality 1 and both coordinates', () => {
    expect(hasValidPosition(parseNmea(FIX_GGA))).toBe(true)
  })

  it('ignores a GGA with fix quality 0', () => {
    expect(hasValidPosition(parseNmea(NO_FIX_GGA))).toBe(false)
  })

  it('ignores a GGA with empty coordinates', () => {
    expect(hasValidPosition(parseNmea(EMPTY_COORDS_GGA))).toBe(false)
  })

  it('ignores RMC sentences, even when they carry coordinates', () => {
    expect(hasValidPosition(parseNmea(VOID_RMC))).toBe(false)
  })

  it('ignores lines that failed to parse', () => {
    expect(hasValidPosition(parseNmea('hello'))).toBe(false)
    expect(hasValidPosition(null)).toBe(false)
  })
})

describe('reduceLine', () => {
  it('starts empty with no position, trail or valid sentence', () => {
    expect(INITIAL_GPS_STATE.lines).toBe(0)
    expect(INITIAL_GPS_STATE.hasFix).toBe(false)
    expect(INITIAL_GPS_STATE.lastValid).toBeNull()
    expect(INITIAL_GPS_STATE.trail).toEqual([])
    expect(INITIAL_GPS_STATE.validGga).toBeNull()
    expect(INITIAL_GPS_STATE.seq).toBe(0)
    expect(INITIAL_GPS_STATE.fix.latitude).toBeNull()
  })

  it('counts a no-fix line but gives no position from it', () => {
    const state = reduceLine(INITIAL_GPS_STATE, NO_FIX_GGA, 1000)
    expect(state.lines).toBe(1)
    expect(state.hasFix).toBe(false)
    expect(state.fix.latitude).toBeNull()
    expect(state.fix.longitude).toBeNull()
    expect(state.lastValid).toBeNull()
    expect(state.trail).toEqual([])
    expect(state.validGga).toBeNull()
    expect(state.seq).toBe(0)
    expect(state.fix.fixLabel).toBe('No fix')
  })

  it('stores the position, trail and sequence for a valid GGA', () => {
    const state = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    expect(state.hasFix).toBe(true)
    expect(state.lastValid.latitude).toBeCloseTo(48.1173, 4)
    expect(state.lastValid.longitude).toBeCloseTo(11.5167, 4)
    expect(state.lastValid.receivedAt).toBe(5000)
    expect(state.lastValid.deviceTime).toBe('12:35:19')
    expect(state.trail).toHaveLength(1)
    expect(state.validGga).toBe(FIX_GGA)
    expect(state.seq).toBe(1)
  })

  it('keeps the last valid position when a no-fix line follows', () => {
    const valid = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    const lost = reduceLine(valid, NO_FIX_GGA, 6000)
    expect(lost.hasFix).toBe(false)
    expect(lost.lastValid).toBe(valid.lastValid)
    expect(lost.fix.latitude).toBe(valid.fix.latitude)
    expect(lost.seq).toBe(valid.seq)
    expect(lost.validGga).toBe(FIX_GGA)
  })

  it('does not repeat a trail point that did not move', () => {
    const once = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 1)
    const twice = reduceLine(once, FIX_GGA, 2)
    expect(twice.trail).toHaveLength(1)
    expect(twice.seq).toBe(2)
  })

  it('caps the trail length', () => {
    let state = INITIAL_GPS_STATE
    for (let i = 0; i < TRAIL_LIMIT + 20; i += 1) {
      const minutes = String(i % 60).padStart(2, '0')
      const hundredths = String(Math.floor(i / 60) % 100).padStart(2, '0')
      const body = `GPGGA,123519,4807.${minutes}${hundredths},N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,`
      state = reduceLine(state, withChecksum(body), i)
    }
    expect(state.trail.length).toBeLessThanOrEqual(TRAIL_LIMIT)
  })
})

describe('overviewSummary', () => {
  it('shows no values before any line arrives', () => {
    const summary = overviewSummary(INITIAL_GPS_STATE, false)
    expect(summary.hasData).toBe(false)
    expect(summary.port).toBe('Not connected')
    expect(summary.fix).toBe('No data yet')
    expect(summary.satellites).toBeNull()
    expect(summary.lastUpdate).toBeNull()
  })

  it('reports a fix from the latest valid position', () => {
    const state = reduceLine(INITIAL_GPS_STATE, FIX_GGA, Date.UTC(2026, 11, 9, 12, 0, 0))
    const summary = overviewSummary(state, true)
    expect(summary.hasData).toBe(true)
    expect(summary.port).toBe('Connected')
    expect(summary.fix).toBe('GPS fix')
    expect(summary.satellites).toBe(8)
    expect(summary.lastUpdate).not.toBeNull()
  })
})
