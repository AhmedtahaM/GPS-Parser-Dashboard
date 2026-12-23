import { describe, expect, it } from 'vitest'
import { checksumOf, distanceMeters, hasValidPosition, parseNmea } from './nmea.js'
import { INITIAL_GPS_STATE, reduceLine, SMOOTHING_WINDOW, TRAIL_LIMIT } from './gpsState.js'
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

describe('reduceLine with jumps and RMC status', () => {
  // About 111 km north of FIX_GGA, so a jump in one second.
  const FAR_GGA = withChecksum('GPGGA,123520,4907.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
  // About 3.7 m from FIX_GGA, a normal move.
  const NEAR_GGA = withChecksum('GPGGA,123521,4807.040,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,')
  const RMC_VOID = withChecksum('GPRMC,123521,V,,,,,0.0,0.0,090626,,,N')
  const RMC_VALID = withChecksum('GPRMC,123521,A,4807.040,N,01131.000,E,022.4,084.4,090626,003.1,W')

  it('holds back a sudden jump and keeps the last accepted position', () => {
    const valid = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    const jumped = reduceLine(valid, FAR_GGA, 6000)
    expect(jumped.lastValid).toBe(valid.lastValid)
    expect(jumped.fix.latitude).toBe(valid.fix.latitude)
    expect(jumped.trail).toBe(valid.trail)
    expect(jumped.validGga).toBe(FIX_GGA)
    expect(jumped.seq).toBe(valid.seq)
    expect(jumped.heldJumps).toBe(1)
  })

  it('holds the first three repeated jumps and accepts the fourth reading', () => {
    let state = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    for (let i = 1; i <= 3; i += 1) state = reduceLine(state, FAR_GGA, 5000 + i * 1000)
    expect(state.fix.latitude).toBeCloseTo(48.1173, 4)
    expect(state.heldJumps).toBe(3)
    state = reduceLine(state, FAR_GGA, 9000)
    expect(state.lastValid.latitude).toBeCloseTo(49.1173, 4)
    expect(state.fix.latitude).toBeCloseTo(49.1173, 4)
    expect(state.heldJumps).toBe(0)
  })

  it('resets jump confirmation on a checksum-valid fix-quality failure', () => {
    const valid = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    let state = valid
    for (let i = 1; i <= 3; i += 1) state = reduceLine(state, FAR_GGA, 5000 + i * 1000)
    expect(state.heldJumps).toBe(3)
    state = reduceLine(state, NO_FIX_GGA, 9000)
    expect(state.hasFix).toBe(false)
    expect(state.heldJumps).toBe(0)
    state = reduceLine(state, FAR_GGA, 10000)
    expect(state.heldJumps).toBe(1)
    expect(state.lastValid).toBe(valid.lastValid)
    expect(state.seq).toBe(valid.seq)
  })

  // The counter currently does not remember the held coordinates. Do not turn that gap into a passing requirement.
  it.todo('does not confirm a fourth jump when it is unrelated to the three held positions')

  it('resets the held count when a normal reading arrives', () => {
    const valid = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    const held = reduceLine(valid, FAR_GGA, 6000)
    const normal = reduceLine(held, NEAR_GGA, 7000)
    expect(normal.heldJumps).toBe(0)
    expect(normal.lastValid.latitude).toBeCloseTo(48 + 7.04 / 60, 6)
  })

  it('does not use a position while the latest RMC says void', () => {
    const valid = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    const voided = reduceLine(valid, RMC_VOID, 5500)
    expect(voided.fix.rmcValid).toBe(false)
    const near = reduceLine(voided, NEAR_GGA, 6000)
    expect(near.lastValid).toBe(valid.lastValid)
    expect(near.fix.latitude).toBe(valid.fix.latitude)
    const recovered = reduceLine(near, RMC_VALID, 6500)
    expect(recovered.fix.rmcValid).toBe(true)
    const again = reduceLine(recovered, NEAR_GGA, 7000)
    expect(again.lastValid.latitude).toBeCloseTo(48 + 7.04 / 60, 6)
  })

  it('rejects an out-of-range position without moving the map', () => {
    const valid = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    const bad = reduceLine(valid, withChecksum('GPGGA,123522,9906.000,N,20039.000,E,1,08,0.9,545.4,M,46.9,M,,'), 6000)
    expect(bad.lastValid).toBe(valid.lastValid)
    expect(bad.fix.latitude).toBe(valid.fix.latitude)
    expect(bad.fix.longitude).toBe(valid.fix.longitude)
  })
})

// Smoothing tests. The true spot is 48 deg 07.038 min N, 11 deg 31.000 min E, the same as FIX_GGA.
const TRUE_SPOT = { latitude: 48 + 7.038 / 60, longitude: 11 + 31 / 60 }
const METRES_PER_DEG_LAT = 111320

// Moves a { latitude, longitude } point by north and east metres.
function offsetMetres(point, northM, eastM) {
  return {
    latitude: point.latitude + northM / METRES_PER_DEG_LAT,
    longitude: point.longitude + eastM / (METRES_PER_DEG_LAT * Math.cos((point.latitude * Math.PI) / 180)),
  }
}

// Builds a GGA sentence for a decimal position, with minutes to four decimals as a receiver sends them.
function ggaAt(point) {
  const coordinate = (value, degreeDigits) => {
    const total = Math.round(Math.abs(value) * 600000)
    const degrees = Math.floor(total / 600000)
    const minutes = ((total - degrees * 600000) / 10000).toFixed(4)
    return `${String(degrees).padStart(degreeDigits, '0')}${minutes.padStart(7, '0')}`
  }
  const lat = `${coordinate(point.latitude, 2)},${point.latitude >= 0 ? 'N' : 'S'}`
  const lng = `${coordinate(point.longitude, 3)},${point.longitude >= 0 ? 'E' : 'W'}`
  return withChecksum(`GPGGA,123519,${lat},${lng},1,08,0.9,545.4,M,46.9,M,,`)
}

// Small seeded random generator, so the noisy test gives the same readings on every run.
function seededRandom(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('reduceLine position smoothing', () => {
  it('shows the only fix when the window is not yet full', () => {
    const state = reduceLine(INITIAL_GPS_STATE, ggaAt(TRUE_SPOT), 1000)
    expect(state.recent).toHaveLength(1)
    expect(state.shown.latitude).toBeCloseTo(TRUE_SPOT.latitude, 6)
    expect(state.shown.longitude).toBeCloseTo(TRUE_SPOT.longitude, 6)
  })

  it('fills the initial window only with accepted fixes before it is full', () => {
    const first = offsetMetres(TRUE_SPOT, 0, 0)
    const second = offsetMetres(TRUE_SPOT, 20, 0)
    const initial = reduceLine(INITIAL_GPS_STATE, NO_FIX_GGA, 1000)
    expect(initial.shown).toBeNull()
    expect(initial.recent).toEqual([])
    const warming = reduceLine(initial, ggaAt(first), 2000)
    const rejected = reduceLine(warming, NO_FIX_GGA, 3000)
    expect(rejected.recent).toBe(warming.recent)
    const partial = reduceLine(rejected, ggaAt(second), 4000)
    expect(partial.recent).toHaveLength(2)
    expect(partial.seq).toBe(2)
    expect(distanceMeters(partial.shown, offsetMetres(TRUE_SPOT, 10, 0))).toBeLessThan(0.5)
  })

  it('averages the fixes in the window, and no more than SMOOTHING_WINDOW of them', () => {
    let state = INITIAL_GPS_STATE
    const offsets = [0, 10, 20, 30, 40, 50, 60]
    for (let i = 0; i < offsets.length; i += 1) {
      state = reduceLine(state, ggaAt(offsetMetres(TRUE_SPOT, offsets[i], 0)), 1000 + i * 1000)
    }
    expect(state.recent).toHaveLength(SMOOTHING_WINDOW)
    // The last five fixes are 20 to 60 m north, so the shown spot is 40 m north.
    expect(distanceMeters(state.shown, offsetMetres(TRUE_SPOT, 40, 0))).toBeLessThan(0.5)
    // lastValid keeps the raw reading, rounded to the receiver's four decimal minutes (about 0.2 m).
    expect(state.lastValid.latitude).toBeCloseTo(offsetMetres(TRUE_SPOT, 60, 0).latitude, 5)
  })

  it('(a) keeps a stationary receiver with 3 m noise close to the true spot once the window is full', () => {
    const random = seededRandom(7)
    let state = INITIAL_GPS_STATE
    let worstShown = 0
    let worstRaw = 0
    let totalShown = 0
    let count = 0
    for (let i = 0; i < 60; i += 1) {
      const noisy = offsetMetres(TRUE_SPOT, (random() * 2 - 1) * 3, (random() * 2 - 1) * 3)
      state = reduceLine(state, ggaAt(noisy), 1000 + i * 1000)
      worstRaw = Math.max(worstRaw, distanceMeters(noisy, TRUE_SPOT))
      if (i + 1 >= SMOOTHING_WINDOW) {
        const error = distanceMeters(state.shown, TRUE_SPOT)
        worstShown = Math.max(worstShown, error)
        totalShown += error
        count += 1
      }
    }
    // Averaging five readings brings the typical error to about 1 m. Across many simulated runs, the odd moment
    // reaches 2 to 3 m, so the worst-case bound is 3 m.
    expect(totalShown / count).toBeLessThan(1.5)
    expect(worstShown).toBeLessThan(3)
    expect(worstShown).toBeLessThan(worstRaw)
  })

  it('(b) still follows a real move of a few hundred metres', () => {
    let state = INITIAL_GPS_STATE
    for (let i = 0; i < SMOOTHING_WINDOW; i += 1) {
      state = reduceLine(state, ggaAt(TRUE_SPOT), 1000 + i * 1000)
    }
    // Walk 300 m north in 30 one-second steps (36 km/h), then stand still at the end.
    const end = offsetMetres(TRUE_SPOT, 300, 0)
    for (let step = 1; step <= 30; step += 1) {
      state = reduceLine(state, ggaAt(offsetMetres(TRUE_SPOT, step * 10, 0)), 6000 + step * 1000)
    }
    for (let i = 0; i < SMOOTHING_WINDOW; i += 1) {
      state = reduceLine(state, ggaAt(end), 36000 + i * 1000)
    }
    expect(state.heldJumps).toBe(0)
    expect(distanceMeters(TRUE_SPOT, state.shown)).toBeGreaterThan(290)
    expect(distanceMeters(state.shown, end)).toBeLessThan(2)
    expect(state.trail.length).toBeGreaterThan(30)
  })

  it('(c) rejects a jump above 200 km/h and keeps it out of the window', () => {
    let state = INITIAL_GPS_STATE
    for (let i = 0; i < SMOOTHING_WINDOW; i += 1) {
      state = reduceLine(state, ggaAt(TRUE_SPOT), 1000 + i * 1000)
    }
    const before = state
    // About 111 km north, one second later.
    const far = offsetMetres(TRUE_SPOT, 111000, 0)
    state = reduceLine(state, ggaAt(far), 6000)
    expect(state.heldJumps).toBe(1)
    expect(state.recent).toBe(before.recent)
    expect(state.shown).toBe(before.shown)
    expect(state.trail).toBe(before.trail)
    // The next normal reading is averaged only with the fixes at the true spot.
    state = reduceLine(state, ggaAt(TRUE_SPOT), 7000)
    expect(state.recent.every((p) => distanceMeters(p, TRUE_SPOT) < 5)).toBe(true)
    expect(distanceMeters(state.shown, TRUE_SPOT)).toBeLessThan(2)
  })

  it('starts a new window at a confirmed jump, so the shown spot moves at once', () => {
    let state = reduceLine(INITIAL_GPS_STATE, FIX_GGA, 5000)
    const far = offsetMetres(TRUE_SPOT, 1000000, 0)
    for (let i = 1; i <= 3; i += 1) state = reduceLine(state, ggaAt(far), 5000 + i * 1000)
    state = reduceLine(state, ggaAt(far), 9000)
    expect(state.recent).toHaveLength(1)
    expect(distanceMeters(state.shown, far)).toBeLessThan(1)
  })
})
