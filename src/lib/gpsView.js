// Plain values for the Overview page. Nothing here is invented: every value comes from GPS state.

export function formatClock(ms) {
  return new Date(ms).toLocaleTimeString('en-GB', { hour12: false })
}

export function overviewSummary(gps, connected) {
  const hasPosition = gps.lastValid !== null
  let fix = 'No data yet'
  if (gps.hasFix) fix = gps.fix.fixLabel ?? 'Fix'
  else if (hasPosition) fix = 'No fix now'
  else if (gps.lines > 0) fix = 'No fix yet'
  return {
    hasData: gps.lines > 0 || hasPosition,
    port: connected ? 'Connected' : 'Not connected',
    fix,
    satellites: gps.fix.satellites ?? null,
    lastUpdate: hasPosition ? formatClock(gps.lastValid.receivedAt) : null,
  }
}
