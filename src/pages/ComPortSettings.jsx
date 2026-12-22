import { useEffect, useRef } from 'react'
import { Button, Card, Field, Notice, PageHeader, SelectField } from '../components/ui.jsx'
import { formatCoordinate } from '../lib/nmea.js'
import { portLabel } from '../lib/portLabel.js'
import ServerExitSettings from '../components/ServerExitSettings.jsx'
import FixMap from '../components/FixMap.jsx'
import { MAX_LINES, SERIAL_SUPPORTED, useGpsFeed } from '../state/GpsFeedContext.jsx'

const BAUD_OPTIONS = [4800, 9600, 19200, 38400, 57600, 115200].map((v) => ({ value: String(v), label: String(v) }))
const DATA_BITS_OPTIONS = [7, 8].map((v) => ({ value: String(v), label: String(v) }))
const PARITY_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'even', label: 'Even' },
  { value: 'odd', label: 'Odd' },
]
const STOP_BITS_OPTIONS = [1, 2].map((v) => ({ value: String(v), label: String(v) }))

function UnsupportedNotice() {
  return (
    <Notice type="error">
      Web Serial is not available here. Use Chrome or Edge on a desktop computer, and open this page from localhost or
      an https address.
    </Notice>
  )
}

export default function ComPortSettings() {
  const {
    ports,
    selectedPort,
    choosePort,
    scanning,
    link,
    connected,
    autoConnected,
    connectedLabel,
    settings,
    updateSettings,
    lines,
    gps,
    latestRef,
    notice,
    scanPorts,
    addPort,
    forgetPort,
    connect,
    disconnect,
  } = useGpsFeed()

  const logRef = useRef(null)

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines])

  let statusText
  if (connected) statusText = `Connected to ${connectedLabel}`
  else if (scanning) statusText = 'Scanning...'
  else if (link === 'disconnected') statusText = 'Disconnected'
  else if (ports.length === 0) statusText = 'No Ports Found'
  else statusText = `Found ${ports.length} port${ports.length === 1 ? '' : 's'}`

  const portOptions = [
    { value: '', label: 'Select a port...' },
    ...ports.map((port, index) => ({ value: String(index), label: portLabel(port, index) })),
  ]

  const onPortChange = (event) => {
    const index = Number(event.target.value)
    choosePort(event.target.value === '' ? null : ports[index] ?? null)
  }

  const show = (value, format = (v) => v) => (value === null || value === undefined ? null : format(value))
  const fix = gps.fix
  const last = gps.lastValid
  const shown = gps.shown
  const hasData = gps.lines > 0

  return (
    <>
      <PageHeader
        title="COM Port Settings"
        description="Choose a serial port, set its speed, and connect to read live NMEA lines from a GPS receiver."
      />

      {!SERIAL_SUPPORTED && (
        <div className="mb-6">
          <UnsupportedNotice />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Port" subtitle={`Status: ${statusText}`}>
          <div className="space-y-4">
            {!scanning && ports.length === 0 && SERIAL_SUPPORTED && (
              <Notice type="warning">No Ports Found - Check Cable</Notice>
            )}

            {notice && (
              <Notice type={notice.type}>
                <span className="block">{notice.text}</span>
                {notice.textAr && (
                  <span dir="rtl" lang="ar" className="mt-2 block text-right text-base leading-7">
                    {notice.textAr}
                  </span>
                )}
                {notice.busy && (
                  <span className="mt-3 flex flex-wrap gap-2">
                    <Button onClick={forgetPort} disabled={!SERIAL_SUPPORTED || connected}>
                      Forget port
                    </Button>
                  </span>
                )}
              </Notice>
            )}

            <SelectField
              id="com-port"
              label="Select COM Port"
              value={selectedPort ? String(ports.indexOf(selectedPort)) : ''}
              onChange={onPortChange}
              options={portOptions}
              disabled={!SERIAL_SUPPORTED || connected}
            />

            <p className="text-xs text-slate-500">
              Ports show as USB labels because the browser does not show COM names such as COM8. The COM number is
              shown in Windows Device Manager. If your port is missing, use Add Port.
            </p>

            <div className="flex flex-wrap gap-2">
              <Button onClick={scanPorts} disabled={!SERIAL_SUPPORTED || scanning}>
                Rescan Ports
              </Button>
              <Button onClick={addPort} disabled={!SERIAL_SUPPORTED || connected}>
                Add Port
              </Button>
              <Button onClick={forgetPort} disabled={!SERIAL_SUPPORTED || !selectedPort || connected || scanning}>
                Forget port
              </Button>
            </div>
          </div>
        </Card>

        <Card title="Connection" subtitle="Settings are used when you press Connect.">
          <div className="grid grid-cols-2 gap-4">
            <SelectField
              id="baud-rate"
              label="Baud Rate"
              value={String(settings.baudRate)}
              onChange={(e) => updateSettings({ baudRate: Number(e.target.value) })}
              options={BAUD_OPTIONS}
              disabled={connected}
            />
            <SelectField
              id="data-bits"
              label="Data Bits"
              value={String(settings.dataBits)}
              onChange={(e) => updateSettings({ dataBits: Number(e.target.value) })}
              options={DATA_BITS_OPTIONS}
              disabled={connected}
            />
            <SelectField
              id="parity"
              label="Parity"
              value={settings.parity}
              onChange={(e) => updateSettings({ parity: e.target.value })}
              options={PARITY_OPTIONS}
              disabled={connected}
            />
            <SelectField
              id="stop-bits"
              label="Stop Bits"
              value={String(settings.stopBits)}
              onChange={(e) => updateSettings({ stopBits: Number(e.target.value) })}
              options={STOP_BITS_OPTIONS}
              disabled={connected}
            />
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="primary" onClick={connect} disabled={!SERIAL_SUPPORTED || !selectedPort || connected}>
              Connect
            </Button>
            <Button onClick={disconnect} disabled={!connected}>
              Disconnect
            </Button>
          </div>
        </Card>

        <Card title="Parsed Location" subtitle="Values from the connected port.">
          <div className="space-y-4">
            {last ? (
              <FixMap latitude={shown.latitude} longitude={shown.longitude} trail={gps.trail} />
            ) : (
              <p className="text-sm text-slate-500">
                {hasData ? 'No location yet. Waiting for a valid position from the receiver.' : 'No location yet. Connect a port to start.'}
              </p>
            )}
            {hasData && (
              <dl>
                <Field label="Lat" value={formatCoordinate(shown?.latitude ?? null, 'N', 'S')} mono />
                <Field label="Lng" value={formatCoordinate(shown?.longitude ?? null, 'E', 'W')} mono />
                <Field label="Speed" value={show(fix.speedKmh, (v) => `${v.toFixed(1)} km/h`)} />
                <Field label="Heading" value={show(fix.heading, (v) => `${v.toFixed(1)}°`)} />
                <Field label="Satellites" value={fix.satellites} />
                <Field
                  label="Fix Type"
                  value={fix.fixLabel && fix.fixMode ? `${fix.fixLabel} (${fix.fixMode})` : fix.fixLabel || fix.fixMode}
                />
                <Field label="HDOP" value={show(fix.hdop, (v) => v.toFixed(1))} />
              </dl>
            )}
          </div>
        </Card>

        <Card title="Live Raw Data" subtitle={`Last ${MAX_LINES} lines received after Connect.`}>
          <div
            ref={logRef}
            className="h-72 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-xs leading-5 text-emerald-200"
          >
            {lines.length === 0 ? (
              <p className="text-slate-400">No data yet.</p>
            ) : (
              lines.map((line, index) => (
                <div key={`${index}-${line}`} className="whitespace-pre-wrap break-all">
                  {line}
                </div>
              ))
            )}
          </div>
        </Card>

        <ServerExitSettings
          className="xl:col-span-2"
          selectedPort={selectedPort}
          connected={connected}
          autoConnected={autoConnected}
          latestRef={latestRef}
        />
      </div>
    </>
  )
}
