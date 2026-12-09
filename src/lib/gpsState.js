// GPS state built from lines read off the serial port. Starts empty: nothing is shown until a line arrives.
import { applySentence, EMPTY_FIX, hasValidPosition, isImpossibleJump, JUMP_CONFIRM_COUNT, parseNmea } from './nmea.js'

export const TRAIL_LIMIT = 300

export const INITIAL_GPS_STATE = {
  fix: EMPTY_FIX,
  // Every line received since Connect, valid or not.
  lines: 0,
  // True when the latest GGA sentence reported a valid fix.
  hasFix: false,
  // Last valid position: { latitude, longitude, deviceTime, receivedAt, fixLabel, satellites, hdop, altitude }
  lastValid: null,
  // Recent valid positions, oldest first: { lat, lng }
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
  const lastPoint = state.trail[state.trail.length - 1]
  const moved = !lastPoint || lastPoint.lat !== latitude || lastPoint.lng !== longitude
  return {
    ...counted,
    fix,
    hasFix: true,
    heldJumps: 0,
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
    trail: moved ? [...state.trail, { lat: latitude, lng: longitude }].slice(-TRAIL_LIMIT) : state.trail,
    validGga: line,
    seq: state.seq + 1,
  }
}
