import { applySentence, EMPTY_FIX, hasValidPosition, isImpossibleJump, JUMP_CONFIRM_COUNT, parseNmea } from './nmea.js'

export const TRAIL_LIMIT = 300

export const SMOOTHING_WINDOW = 5

export const INITIAL_GPS_STATE = {
  fix: EMPTY_FIX,
  lines: 0,
  hasFix: false,
  lastValid: null,
  shown: null,
  recent: [],
  trail: [],
  validGga: null,
  seq: 0,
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

  const position = hasValidPosition(parsed) && state.fix.rmcValid !== false ? parsed.data : null
  if (position === null) {
    return { ...counted, fix: applySentence(state.fix, withoutPosition(parsed)), hasFix: false, heldJumps: 0 }
  }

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
