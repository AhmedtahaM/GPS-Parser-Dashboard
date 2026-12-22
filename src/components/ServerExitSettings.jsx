import { useEffect, useRef, useState } from 'react'
import { Button, Card, Notice, SelectField, TextField } from './ui.jsx'
import {
  BRIDGE_DOWN_TEXT,
  BUSY_TEXT,
  buildPacket,
  CONNECTION_LOST_TEXT,
  DEFAULT_BRIDGE_URL,
  FORMAT_OPTIONS,
  INTERVAL_OPTIONS,
  LOG_LIMIT,
  PROTOCOL_OPTIONS,
  retryDelayMs,
  shouldRetry,
  STATUS_BRIDGE_DOWN,
  STATUS_NOT_FORWARDING,
  STATUS_UNREACHABLE,
  statusForBridgeState,
  terminatorFor,
  testResultText,
  validateBridgeUrl,
  validateHost,
  validatePort,
} from '../lib/serverExit.js'
import { buildT51Packet, T51_FLAG, T51_SAMPLE_FIX, T51_SAMPLE_NOW, validateDeviceId } from '../lib/t51.js'
import { ASSET_ID_DEFAULT, buildCamcoPacket, bytesToHex, validateAssetId } from '../lib/camco.js'
import { loadSavedSettings, saveSettingsPatch, SAVE_FAILED_TEXT } from '../lib/settingsApi.js'

const NO_PORT_TEXT = 'No GPS data - Please scan and select a port'
const FORMAT_LABEL = { json: 'JSON', nmea: 'NMEA', t51: 'T51', camco: 'CAMCO gps-pose' }
const NO_DEVICE_PREVIEW = 'Enter a Device ID (4 to 16 digits) to see the packet.'
const NO_ASSET_PREVIEW = 'Enter an Asset ID to see the packet.'
const SERVER_HINT = {
  'Connection Refused': 'The server refused the connection. Check the IP address and port.',
  [STATUS_UNREACHABLE]: 'The server could not be reached. Check the IP address, the port and the network.',
}

function timestamp() {
  return new Date().toLocaleTimeString('en-GB', { hour12: false })
}

// latestRef holds { fix, validGga, seq } from the shared GPS feed. seq grows only on valid positions.
export default function ServerExitSettings({ selectedPort, connected, autoConnected = false, latestRef, className = '' }) {
  const [bridgeUrl, setBridgeUrl] = useState(DEFAULT_BRIDGE_URL)
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [protocol, setProtocol] = useState('TCP')
  const [format, setFormat] = useState('json')
  const [intervalSec, setIntervalSec] = useState('1')
  const [deviceId, setDeviceId] = useState('')
  // CAMCO gps-pose: the Asset ID, kept apart from the T51 Device ID.
  const [assetId, setAssetId] = useState(ASSET_ID_DEFAULT)
  // T51 constants: set in the settings file only (no field on this page). Empty time field means the fix time.
  const [t51TimeField, setT51TimeField] = useState('')
  const [t51Flag, setT51Flag] = useState(T51_FLAG)
  const [t51Newline, setT51Newline] = useState(false)
  const [preview, setPreview] = useState({ text: '', note: '' })
  const [forwarding, setForwarding] = useState(false)
  const [pending, setPending] = useState(null)
  const [status, setStatus] = useState(STATUS_NOT_FORWARDING)
  const [detail, setDetail] = useState(null)
  const [testNote, setTestNote] = useState(null)
  const [shownTarget, setShownTarget] = useState('')
  const [rows, setRows] = useState([])
  const [errors, setErrors] = useState({})
  const [reconnecting, setReconnecting] = useState(false)
  const [saveNote, setSaveNote] = useState(null)
  // True once the saved server address has been read from the settings file.
  const [loaded, setLoaded] = useState(false)
  // Set once the start-up forward has been tried, so it is never repeated on this page.
  const autoStartedRef = useRef(false)

  const socketRef = useRef(null)
  const pendingRef = useRef(null)
  const forwardingRef = useRef(false)
  const targetRef = useRef('')
  const queueRef = useRef([])
  const lastSeqRef = useRef(-1)
  const rowIdRef = useRef(0)
  // CAMCO listening: true while the hub is connected to the bridge.
  const hubRef = useRef(false)
  // { args, live } while forwarding is wanted: args are the start message fields, live is set once connected.
  const sessionRef = useRef(null)
  const retryTimerRef = useRef(null)
  const attemptRef = useRef(0)
  const openingRef = useRef(false)

  const stopLocal = () => {
    forwardingRef.current = false
    queueRef.current = []
    setForwarding(false)
  }

  const clearRetry = () => {
    window.clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
  }

  // Ends the session: no retry is kept and forwarding shows as off.
  const giveUp = () => {
    sessionRef.current = null
    clearRetry()
    attemptRef.current = 0
    pendingRef.current = null
    setPending(null)
    setReconnecting(false)
    stopLocal()
  }

  // Keeps forwarding on, shows reconnecting, and tries again after a growing wait.
  const scheduleRetry = () => {
    clearRetry()
    pendingRef.current = null
    setPending(null)
    queueRef.current = []
    forwardingRef.current = false
    attemptRef.current += 1
    const wait = retryDelayMs(attemptRef.current)
    setReconnecting(true)
    setStatus(`Reconnecting in ${wait / 1000} s...`)
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null
      sendStart()
    }, wait)
  }

  // Returns true when a live session that dropped gets a retry. Otherwise the caller gives up.
  const retryOrGiveUp = () => {
    if (!shouldRetry(sessionRef.current)) return false
    scheduleRetry()
    return true
  }

  // kind is 'busy' when another dashboard page holds the bridge, otherwise the bridge is not running.
  const onBridgeDown = (kind = 'down') => {
    giveUp()
    if (kind === 'busy') {
      setStatus(STATUS_NOT_FORWARDING)
      setDetail({ type: 'error', text: BUSY_TEXT })
      return
    }
    setStatus(STATUS_BRIDGE_DOWN)
    setDetail({ type: 'error', text: BRIDGE_DOWN_TEXT })
  }

  const onAck = (msg) => {
    const sent = queueRef.current.shift()
    if (!sent) return
    rowIdRef.current += 1
    const row = { id: rowIdRef.current, ...sent, ok: msg.ok === true }
    setRows((prev) => [row, ...prev].slice(0, LOG_LIMIT))
  }

  // Bytes the server sent back (CAMCO only): shown in the log as hex.
  const onRx = (msg) => {
    if (typeof msg.hex !== 'string') return
    rowIdRef.current += 1
    const row = {
      id: rowIdRef.current,
      time: timestamp(),
      lat: '-',
      lng: '-',
      format: `Received (hex): ${msg.hex.replace(/(..)/g, '$1 ').trim()}`,
      ok: true,
      received: true,
    }
    setRows((prev) => [row, ...prev].slice(0, LOG_LIMIT))
  }

  // CAMCO listening mode: the hub connected or dropped. Shown in the log and the status line.
  const onHub = (msg) => {
    const connectedNow = msg.event === 'connected'
    const text = connectedNow
      ? `Hub connected from ${msg.ip}`
      : `Hub disconnected (${msg.reason || 'unknown reason'}). Listening again.`
    hubRef.current = connectedNow
    if (forwardingRef.current) {
      setStatus(connectedNow ? `Hub connected (${msg.ip}), sending` : `Listening on port ${targetRef.current}, waiting for the hub`)
    }
    rowIdRef.current += 1
    const row = { id: rowIdRef.current, time: timestamp(), lat: '-', lng: '-', format: text, ok: connectedNow, received: true, note: 'Info' }
    setRows((prev) => [row, ...prev].slice(0, LOG_LIMIT))
  }

  const onStatus = (msg) => {
    if (msg.state === 'stopped') {
      giveUp()
      setStatus(STATUS_NOT_FORWARDING)
      return
    }
    const kind = pendingRef.current
    pendingRef.current = null
    setPending(null)
    if (kind === 'test') {
      const good = msg.state === 'connected' || msg.state === 'portfree'
      setTestNote({ type: good ? 'info' : 'error', text: testResultText(msg.state) })
      if (!good) setStatus(statusForBridgeState(msg.state))
      return
    }
    if (msg.state === 'listening') {
      // CAMCO: the bridge now waits for the hub on the port.
      if (kind !== 'start') return
      if (sessionRef.current) sessionRef.current.live = true
      attemptRef.current = 0
      hubRef.current = false
      setReconnecting(false)
      forwardingRef.current = true
      setForwarding(true)
      setStatus(`Listening on port ${targetRef.current}, waiting for the hub`)
      setShownTarget(`hub (port ${targetRef.current})`)
      setDetail(null)
      return
    }
    if (msg.state === 'connected') {
      if (kind !== 'start') return
      if (sessionRef.current) sessionRef.current.live = true
      attemptRef.current = 0
      setReconnecting(false)
      forwardingRef.current = true
      setForwarding(true)
      setStatus(`Forwarding to ${targetRef.current}`)
      setShownTarget(targetRef.current)
      setDetail(null)
      return
    }
    // A drop on the server side while the bridge is still up: retry the same start.
    if (retryOrGiveUp()) {
      setDetail({ type: 'warning', text: CONNECTION_LOST_TEXT })
      return
    }
    giveUp()
    setStatus(statusForBridgeState(msg.state))
    setDetail({ type: 'error', text: msg.error || SERVER_HINT[statusForBridgeState(msg.state)] })
  }

  const onBridgeMessage = (raw) => {
    let msg
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (msg?.type === 'ack') onAck(msg)
    if (msg?.type === 'rx') onRx(msg)
    if (msg?.type === 'hub') onHub(msg)
    if (msg?.type === 'status') onStatus(msg)
  }

  const onBridgeLost = (kind = 'down') => {
    if (retryOrGiveUp()) {
      setDetail({ type: 'warning', text: kind === 'busy' ? BUSY_TEXT : CONNECTION_LOST_TEXT })
      return
    }
    pendingRef.current = null
    setPending(null)
    onBridgeDown(kind)
  }

  // Reuses the open bridge socket, or opens one.
  const openBridge = () =>
    new Promise((resolve, reject) => {
      const current = socketRef.current
      if (current && current.readyState === WebSocket.OPEN) {
        resolve(current)
        return
      }
      const check = validateBridgeUrl(bridgeUrl)
      if (!check.ok) {
        reject(new Error('bad address'))
        return
      }
      const ws = new WebSocket(check.value)
      let opened = false
      ws.onopen = () => {
        opened = true
        socketRef.current = ws
        resolve(ws)
      }
      ws.onmessage = (event) => onBridgeMessage(event.data)
      ws.onclose = (event) => {
        const isCurrent = socketRef.current === ws
        if (isCurrent) socketRef.current = null
        if (!opened) {
          reject(new Error('closed'))
          return
        }
        // An old socket closing after a newer one took over is not a new drop.
        if (!isCurrent) return
        // Code 1013 means the bridge already has another dashboard page open.
        onBridgeLost(event.code === 1013 ? 'busy' : 'down')
      }
    })

  // forStart also checks the Device ID, which only T51 needs. Test connection does not.
  const checkInputs = (forStart = false) => {
    // CAMCO listens on the port: the Server IP is not used.
    const h = format === 'camco' ? { ok: true, value: '' } : validateHost(host)
    const p = validatePort(port)
    const b = validateBridgeUrl(bridgeUrl)
    let d = { ok: true }
    if (forStart && format === 't51') d = validateDeviceId(deviceId)
    if (forStart && format === 'camco') d = validateAssetId(assetId)
    setErrors({
      host: h.ok ? null : h.error,
      port: p.ok ? null : p.error,
      bridge: b.ok ? null : b.error,
      device: d.ok ? null : d.error,
    })
    return h.ok && p.ok && b.ok && d.ok ? { host: h.value, port: p.value } : null
  }

  const onStart = async () => {
    setTestNote(null)
    if (!selectedPort) {
      setDetail({ type: 'error', text: NO_PORT_TEXT })
      return
    }
    const target = checkInputs(true)
    if (!target) return
    setDetail(null)
    const args = {
      host: target.host,
      port: target.port,
      protocol,
      format,
      terminator: terminatorFor(format, t51Newline),
      binary: format === 'camco',
      listen: format === 'camco',
    }
    sessionRef.current = { args, live: false }
    attemptRef.current = 0
    await sendStart()
  }

  // Opens the bridge link if needed, then sends the start message saved in the session.
  const sendStart = async () => {
    const session = sessionRef.current
    if (!session || openingRef.current) return
    const { args } = session
    openingRef.current = true
    try {
      const ws = await openBridge()
      if (sessionRef.current !== session) return // stopped while opening
      targetRef.current = args.listen ? `${args.port}` : `${args.host}:${args.port}`
      pendingRef.current = 'start'
      setPending('start')
      lastSeqRef.current = -1
      ws.send(
        JSON.stringify({
          type: 'start',
          host: args.host,
          port: args.port,
          protocol: args.protocol,
          format: args.format,
          terminator: args.terminator,
          binary: args.binary,
          listen: args.listen,
        }),
      )
      setStatus(
        args.listen
          ? `Opening port ${targetRef.current}...`
          : `${attemptRef.current > 0 ? 'Reconnecting' : 'Connecting'} to ${targetRef.current}...`,
      )
    } catch {
      if (sessionRef.current !== session) return
      if (retryOrGiveUp()) setDetail({ type: 'warning', text: CONNECTION_LOST_TEXT })
      else onBridgeDown()
    } finally {
      openingRef.current = false
    }
  }

  const onStop = () => {
    const ws = socketRef.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }))
    giveUp()
    setStatus(STATUS_NOT_FORWARDING)
    setDetail(null)
  }

  const onTest = async () => {
    const target = checkInputs(false)
    if (!target) return
    setDetail(null)
    setTestNote({ type: 'info', text: 'Testing the connection...' })
    try {
      const ws = await openBridge()
      pendingRef.current = 'test'
      setPending('test')
      ws.send(JSON.stringify({ type: 'test', host: target.host, port: target.port, protocol, listen: format === 'camco' }))
    } catch {
      setTestNote(null)
      onBridgeDown()
    }
  }

  // Fills the form from the saved settings file when the page opens. With no file the defaults stay.
  useEffect(() => {
    let active = true
    loadSavedSettings().then((saved) => {
      if (!active) return
      if (saved) {
        const setters = {
          bridgeUrl: setBridgeUrl,
          host: setHost,
          port: setPort,
          protocol: setProtocol,
          format: setFormat,
          intervalSec: setIntervalSec,
          deviceId: setDeviceId,
          assetId: setAssetId,
          t51TimeField: setT51TimeField,
          t51Flag: setT51Flag,
          t51Newline: setT51Newline,
        }
        for (const [key, set] of Object.entries(setters)) {
          if (saved[key] !== undefined) set(saved[key])
        }
      }
      setLoaded(true)
    })
    return () => {
      active = false
    }
  }, [])

  // On start, once the saved device has connected by itself and the saved server address is loaded, forward to
  // the server with the same checks as Start Forwarding. Runs once. With no saved address it does nothing.
  useEffect(() => {
    if (autoStartedRef.current || !autoConnected || !connected || !loaded) return
    autoStartedRef.current = true
    if (!host && !port) return
    onStart()
    // onStart reads the current form values from this render, which are the saved ones.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoConnected, connected, loaded, host, port])

  // Saves one changed field to the settings file on this computer.
  const saveField = (patch) => saveSettingsPatch(patch).then((ok) => setSaveNote(ok ? null : SAVE_FAILED_TEXT))

  // Sends at most one packet per interval, built from the newest fix.
  useEffect(() => {
    if (!forwarding) return undefined
    const timer = window.setInterval(() => {
      if (!forwardingRef.current) return // still reconnecting: wait for the start to be confirmed
      const latest = latestRef.current
      if (!latest || latest.seq === lastSeqRef.current) return
      const ws = socketRef.current
      const { fix } = latest
      if (!latest.validGga || fix.latitude === null || fix.longitude === null) return
      // CAMCO listening: nothing is sent until the hub is connected.
      if (format === 'camco' && !hubRef.current) return
      // CAMCO is binary: sent to the bridge as hex, flagged binary. The other formats stay text.
      let payload
      let binary = null
      if (format === 'camco') {
        const bytes = buildCamcoPacket(fix, assetId)
        payload = bytes ? bytesToHex(bytes) : null
        binary = { encoding: 'hex', binary: true }
      } else {
        payload = buildPacket(format, fix, latest.validGga, { deviceId, timeField: t51TimeField, flag: t51Flag })
      }
      if (!payload || !ws || ws.readyState !== WebSocket.OPEN) return
      lastSeqRef.current = latest.seq
      queueRef.current.push({
        time: timestamp(),
        lat: fix.latitude.toFixed(6),
        lng: fix.longitude.toFixed(6),
        format: FORMAT_LABEL[format],
      })
      ws.send(JSON.stringify({ type: 'data', payload, ...binary }))
    }, Number(intervalSec) * 1000)
    return () => window.clearInterval(timer)
  }, [forwarding, intervalSec, format, latestRef, deviceId, assetId, t51TimeField, t51Flag])

  // Test packet preview for T51 and CAMCO: the live fix when there is one, otherwise the sample data.
  // CAMCO shows the final packet as hex.
  useEffect(() => {
    if (format !== 't51' && format !== 'camco') return undefined
    const build = () => {
      const latest = latestRef.current
      const live = Boolean(latest && latest.validGga && latest.fix && latest.fix.latitude !== null)
      let text
      if (format === 'camco') {
        const bytes = buildCamcoPacket(live ? latest.fix : T51_SAMPLE_FIX, assetId)
        text = bytes ? bytesToHex(bytes, ' ') : null
      } else {
        text = buildT51Packet(live ? latest.fix : T51_SAMPLE_FIX, {
          deviceId,
          timeField: t51TimeField,
          flag: t51Flag,
          now: live ? undefined : T51_SAMPLE_NOW,
        })
      }
      setPreview({ text: text ?? '', note: live ? 'Built from the live GPS fix.' : 'Sample data, no GPS fix yet.' })
    }
    build()
    const timer = window.setInterval(build, 1000)
    return () => window.clearInterval(timer)
  }, [format, deviceId, assetId, t51TimeField, t51Flag, latestRef])

  // Leaving the page closes the bridge link, which stops forwarding.
  useEffect(
    () => () => {
      sessionRef.current = null
      clearRetry()
      const ws = socketRef.current
      if (ws) ws.close()
    },
    [],
  )

  // After the computer wakes, the page is visible again: reconnect now instead of waiting for the next retry.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !shouldRetry(sessionRef.current)) return
      const ws = socketRef.current
      if (ws && ws.readyState === WebSocket.OPEN && forwardingRef.current) return
      clearRetry()
      sendStart()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  })

  const busy = forwarding || pending !== null
  const statusTone = reconnecting
    ? 'text-amber-700'
    : forwarding
      ? 'text-emerald-700'
      : status === STATUS_NOT_FORWARDING
        ? 'text-slate-600'
        : 'text-rose-700'

  return (
    <Card
      title="Server Exit"
      subtitle="Sends the GPS data to your server through the bridge running on this computer."
      className={className}
    >
      <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-3">
          <TextField
            id="server-ip"
            label="Server IP"
            placeholder={format === 'camco' ? 'Not used in CAMCO mode' : 'Enter Server IP'}
            value={host}
            onChange={(e) => {
              setHost(e.target.value)
              saveField({ host: e.target.value })
            }}
            disabled={busy}
            error={errors.host}
          />
          <TextField
            id="server-port"
            label="Server Port"
            placeholder="Enter Server Port"
            value={port}
            onChange={(e) => {
              setPort(e.target.value)
              saveField({ port: e.target.value })
            }}
            disabled={busy}
            error={errors.port}
            inputMode="numeric"
          />
          <TextField
            id="device-id"
            label={format === 'camco' ? 'Asset ID' : 'Device ID'}
            placeholder={format === 'camco' ? 'Enter Asset ID (for example itv008)' : 'Enter Device ID (digits)'}
            value={format === 'camco' ? assetId : deviceId}
            onChange={(e) => {
              if (format === 'camco') {
                // Asset ID takes text such as itv13 or pc-gnss.
                const text = e.target.value.slice(0, 32)
                setAssetId(text)
                saveField({ assetId: text })
                return
              }
              // Digits only, at most 16. Other text is removed as it is typed.
              const digits = e.target.value.replace(/\D/g, '').slice(0, 16)
              setDeviceId(digits)
              saveField({ deviceId: digits })
            }}
            disabled={busy}
            error={errors.device}
            inputMode={format === 'camco' ? 'text' : 'numeric'}
          />
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <SelectField
            id="server-protocol"
            label="Protocol"
            value={protocol}
            onChange={(e) => {
              setProtocol(e.target.value)
              saveField({ protocol: e.target.value })
            }}
            options={PROTOCOL_OPTIONS}
            disabled={busy}
          />
          <SelectField
            id="server-format"
            label="Send Format"
            value={format}
            onChange={(e) => {
              setFormat(e.target.value)
              saveField({ format: e.target.value })
            }}
            options={FORMAT_OPTIONS}
            disabled={busy}
          />
          <SelectField
            id="server-interval"
            label="Send Interval"
            value={intervalSec}
            onChange={(e) => {
              setIntervalSec(e.target.value)
              saveField({ intervalSec: e.target.value })
            }}
            options={INTERVAL_OPTIONS}
            disabled={busy}
          />
        </div>

        <TextField
          id="bridge-address"
          label="Bridge address"
          value={bridgeUrl}
          onChange={(e) => {
            setBridgeUrl(e.target.value)
            saveField({ bridgeUrl: e.target.value })
          }}
          disabled={busy}
          error={errors.bridge}
        />

        {(format === 't51' || format === 'camco') && (
          <div className="rounded-md border border-slate-200 px-4 py-3">
            <h4 className="text-sm font-semibold text-slate-900">Test packet</h4>
            <p className="mt-1 text-xs text-slate-500">{preview.text ? preview.note : ''}</p>
            <p className="mt-2 break-all rounded bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800" data-testid="t51-preview">
              {preview.text || (format === 'camco' ? NO_ASSET_PREVIEW : NO_DEVICE_PREVIEW)}
            </p>
            {preview.text && format === 'camco' && (
              <p className="mt-1 text-xs text-slate-500">Binary COBS, ends with 00</p>
            )}
            {preview.text && format === 't51' && (
              <p className="mt-1 text-xs text-slate-500">
                {t51Newline ? 'A newline is added after each packet.' : 'No newline is added after the packet.'}
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={onStart} disabled={busy}>
            Start Forwarding to Server
          </Button>
          <Button onClick={onStop} disabled={!forwarding}>
            Stop Forwarding
          </Button>
          <Button onClick={onTest} disabled={busy}>
            Test connection
          </Button>
        </div>

        <div className="rounded-md bg-slate-50 px-4 py-3">
          <p role="status" className={`text-sm font-semibold ${statusTone}`}>
            {status}
          </p>
          <p className="mt-1 text-xs text-slate-500">Forwarding stops if you leave this page.</p>
        </div>

        {detail && <Notice type={detail.type}>{detail.text}</Notice>}
        {testNote && <Notice type={testNote.type}>{testNote.text}</Notice>}
        {saveNote && <Notice type="warning">{saveNote}</Notice>}
        {forwarding && !connected && (
          <Notice type="warning">Connect the COM port on this page to send GPS data.</Notice>
        )}

        <div>
          <h4 className="mb-2 text-sm font-semibold text-slate-900">Live Log</h4>
          <div className="max-h-72 overflow-auto rounded-md border-2 border-slate-200 transition duration-200 hover:border-sky-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 motion-reduce:transition-none">
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Timestamp</th>
                  <th className="px-3 py-2 font-medium">Lat</th>
                  <th className="px-3 py-2 font-medium">Lng</th>
                  <th className="px-3 py-2 font-medium">{shownTarget ? `Sent to ${shownTarget}` : 'Sent to'}</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-3 text-slate-500">
                      No packets sent yet.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={row.id} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-mono text-xs">{row.time}</td>
                      <td className="px-3 py-2 font-mono text-xs">{row.lat}</td>
                      <td className="px-3 py-2 font-mono text-xs">{row.lng}</td>
                      <td className="px-3 py-2 text-xs">{row.format}</td>
                      <td className={`px-3 py-2 text-xs font-medium ${row.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {row.note ? row.note : row.received ? 'Received' : row.ok ? 'Success' : 'Failed'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Card>
  )
}
