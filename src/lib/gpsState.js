// GPS state built from lines read off the serial port. Starts empty: nothing is shown until a line arrives.
import { applySentence, EMPTY_FIX, hasValidPosition, isImpossibleJump, JUMP_CONFIRM_COUNT, parseNmea } from './nmea.js'

export const TRAIL_LIMIT = 300

// How many recent valid fixes are averaged for the shown position. Averaging calms the small wander of a
// stationary receiver. The cost is a short delay (about half the window, in seconds) when the device really moves.
export const SMOOTHING_WINDOW = 5

export const INITIAL_GPS_STATE = {
  fix: EMPTY_FIX,
  // Every line received since Connect, valid or not.
  lines: 0,
  // True when the latest GGA sentence reported a valid fix.
  hasFix: false,
  // Last valid position: { latitude, longitude, deviceTime, receivedAt, fixLabel, satellites, hdop, altitude }
  lastValid: null,
  // Averaged position shown on the map: { latitude, longitude }, or null before the first valid fix.
  shown: null,
  // Recent accepted valid fixes, oldest first: { latitude, longitude }. Their average is the shown position.
  recent: [],
  // Recent shown positions, oldest first: { lat, lng }
  trail: [],
  // Last GGA line with a valid fix. The server gets this line in NMEA format.
  validGga: null,
  // Counts valid positions, so each one is sent to the server once.
  seq: 0,
  // Readings in a row that jumped away from lastValid and were held back. See reduceLine.
  heldJumps: 0,
}

// Same sentence with the position removed. applySentence then keeps the last accepted position.
function withoutPosition(parsed) {
  return { ...parsed, data: { ...parsed.data, latitude: null, longitude: null } }
}

// Average latitude and longitude of a non-empty list of { latitude, longitude } points.
function averageOf(points) {
  const latitude = points.reduce((sum, p) => sum + p.latitude, 0) / points.length
  const longitude = points.reduce((sum, p) => sum + p.longitude, 0) / points.length
  return { latitude, longitude }
}

// Returns the next state for one received line. receivedAt is a time in milliseconds.
export function reduceLine(state, line, receivedAt) {
  const parsed = parseNmea(line)
  const counted = { ...state, lines: state.lines + 1 }
  if (!parsed.ok) return counted

  if (parsed.type !== 'GGA') return { ...counted, fix: applySentence(state.fix, parsed) }

  // The position is not used while the latest RMC sentence says the receiver has no fix (status V).
  const position = hasValidPosition(parsed) && state.fix.rmcValid !== false ? parsed.data : null
  if (position === null) {
    // Status fields still update, but the position does not move.
    return { ...counted, fix: applySentence(state.fix, withoutPosition(parsed)), hasFix: false, heldJumps: 0 }
  }

  // A sudden jump is held back. If the receiver keeps reporting it, the new place is accepted after JUMP_CONFIRM_COUNT readings.
  const previous = state.lastValid
  const jump = previous !== null && isImpossibleJump(previous, position, receivedAt - previous.receivedAt)
  if (jump && state.heldJumps < JUMP_CONFIRM_COUNT) {
    return {
      ...counted,
      fix: applySentence(state.fix, withoutPosition(parsed)),
      hasFix: true,
      heldJumps: state.heldJumps + 1,
    }
  }

  const fix = applySentence(state.fix, parsed)
  const { latitude, longitude, time } = position
  // A confirmed jump is a real move, so the window starts again at the new place instead of averaging with the old one.
  const nextRecent = [...(jump ? [] : state.recent), { latitude, longitude }].slice(-SMOOTHING_WINDOW)
  const shown = averageOf(nextRecent)
  const lastPoint = state.trail[state.trail.length - 1]
  const moved = !lastPoint || lastPoint.lat !== shown.latitude || lastPoint.lng !== shown.longitude
  return {
    ...counted,
    fix,
    hasFix: true,
    heldJumps: 0,
    recent: nextRecent,
    shown,
    lastValid: {
      latitude,
      longitude,
      deviceTime: time,
      receivedAt,
      fixLabel: fix.fixLabel,
      satellites: fix.satellites,
      hdop: fix.hdop,
      altitude: fix.altitude,
    },
    trail: moved ? [...state.trail, { lat: shown.latitude, lng: shown.longitude }].slice(-TRAIL_LIMIT) : state.trail,
    validGga: line,
    seq: state.seq + 1,
  }
}
