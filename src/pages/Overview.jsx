import { CARD_SURFACE, Card, Field, Notice, PageHeader } from '../components/ui.jsx'
import FixMap from '../components/FixMap.jsx'
import { formatCoordinate } from '../lib/nmea.js'
import { overviewSummary } from '../lib/gpsView.js'
import { useGpsFeed } from '../state/GpsFeedContext.jsx'

function Summary({ label, value }) {
  return (
    <div className={`p-4 ${CARD_SURFACE}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value ?? '—'}</p>
    </div>
  )
}

export default function Overview() {
  const { gps, connected } = useGpsFeed()
  const summary = overviewSummary(gps, connected)
  const last = gps.lastValid
  const shown = gps.shown

  return (
    <>
      <PageHeader
        title="GPS Overview"
        description="Live values from the GPS receiver on the connected COM port. Nothing is shown until the port sends data."
      />

      <div className="mb-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Summary label="Port" value={summary.port} />
        <Summary label="Fix" value={summary.fix} />
        <Summary label="Satellites" value={summary.satellites} />
        <Summary label="Last update" value={summary.lastUpdate} />
      </div>

      {!summary.hasData && (
        <div className="mb-6">
          {connected ? (
            <Notice type="info">Connected. Waiting for data from the receiver.</Notice>
          ) : (
            <Notice type="info">
              No GPS data yet. Connect a port to start.{' '}
              <a href="#/com-ports" className="font-semibold underline">
                Open COM Port Settings
              </a>
            </Notice>
          )}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card
          title="Map"
          subtitle="The latest valid position from the receiver, with the trail since Connect."
          className="xl:col-span-2"
        >
          {last ? (
            <div className="space-y-3">
              {!gps.hasFix && (
                <Notice type="warning">No fix right now. The marker shows the last valid position.</Notice>
              )}
              <FixMap latitude={shown.latitude} longitude={shown.longitude} trail={gps.trail} />
            </div>
          ) : (
            <Notice type="info">No fix yet. The map appears when the receiver reports a valid position.</Notice>
          )}
        </Card>

        <Card title="Details" subtitle="From the latest sentences received.">
          <dl>
            <Field label="Latitude" value={formatCoordinate(shown?.latitude ?? null, 'N', 'S')} mono />
            <Field label="Longitude" value={formatCoordinate(shown?.longitude ?? null, 'E', 'W')} mono />
            <Field label="Device time (UTC)" value={last?.deviceTime ?? null} mono />
            <Field label="Last update" value={summary.lastUpdate} />
            <Field label="Fix" value={summary.fix} />
            <Field label="Satellites" value={gps.fix.satellites} />
            <Field label="HDOP" value={gps.fix.hdop === null ? null : gps.fix.hdop.toFixed(1)} />
            <Field label="Altitude" value={gps.fix.altitude === null ? null : `${gps.fix.altitude.toFixed(1)} m`} />
          </dl>
        </Card>

        <Card title="Receiver" subtitle="Lines read since Connect.">
          <dl>
            <Field label="Port" value={summary.port} />
            <Field label="Lines received" value={gps.lines} />
            <Field label="Valid positions" value={gps.seq} />
          </dl>
        </Card>
      </div>
    </>
  )
}
