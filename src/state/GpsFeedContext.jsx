import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { INITIAL_GPS_STATE, reduceLine } from '../lib/gpsState.js'
import { LineSplitter } from '../lib/lineSplitter.js'
import { portLabel } from '../lib/portLabel.js'
import { loadSavedSettings, saveSettingsPatch, SAVE_FAILED_TEXT } from '../lib/settingsApi.js'
import { autoConnectOnStart, savedPortPatch } from '../lib/savedPort.js'

export const MAX_LINES = 200
// Web Serial is only present in Chromium-based browsers on secure origins.
export const SERIAL_SUPPORTED = typeof navigator !== 'undefined' && 'serial' in navigator

const COM_SETTING_KEYS = ['baudRate', 'dataBits', 'parity', 'stopBits']
const GpsFeedContext = createContext(null)

function pickKeys(source, keys) {
  return Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]))
}

// Owns the serial connection and the GPS state, so every page reads the same live data.
export function GpsFeedProvider({ children }) {
  const [ports, setPorts] = useState([])
  const [selectedPort, setSelectedPort] = useState(null)
  const [scanning, setScanning] = useState(SERIAL_SUPPORTED)
  // link: none | connected | disconnected
  const [link, setLink] = useState('none')
  const [connectedLabel, setConnectedLabel] = useState('')
  const [settings, setSettings] = useState({ baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1 })
  const [lines, setLines] = useState([])
  const [gps, setGps] = useState(INITIAL_GPS_STATE)
  const [notice, setNotice] = useState(null)

  const portRef = useRef(null)
  const readerRef = useRef(null)
  const pipeRef = useRef(null)
  // Newest GPS state. The Server Exit section reads it between renders.
  const latestRef = useRef(INITIAL_GPS_STATE)
  // The saved port values from the settings file, once loaded. Used once, on start.
  const savedPortRef = useRef(null)
  const [savedLoaded, setSavedLoaded] = useState(false)
  // True after the first port list is read. The saved port is restored after both this and savedLoaded.
  const [listed, setListed] = useState(false)
  const restoredRef = useRef(false)
  // True when the start-up connect opened the saved device. The server section reads it to forward on start.
  const [autoConnected, setAutoConnected] = useState(false)

  // Lists ports this browser already has permission for.
  const scanPorts = useCallback(async () => {
    if (!SERIAL_SUPPORTED) return []
    setScanning(true)
    try {
      const granted = await navigator.serial.getPorts()
      setPorts(granted)
      setSelectedPort((prev) => (prev && granted.includes(prev) ? prev : null))
      setListed(true)
      return granted
    } catch {
      setNotice({ type: 'error', text: 'Could not list the ports. Reload the page and try again.' })
      return []
    } finally {
      setScanning(false)
    }
  }, [])

  const handleLine = useCallback((line) => {
    setLines((prev) => {
      const next = [...prev, line]
      return next.length > MAX_LINES ? next.slice(-MAX_LINES) : next
    })
    const next = reduceLine(latestRef.current, line, Date.now())
    latestRef.current = next
    setGps(next)
  }, [])

  // Closes the reader and the port, in the order the Web Serial examples use.
  const teardown = useCallback(async (port) => {
    try {
      await readerRef.current?.cancel()
    } catch {
      // reader already released
    }
    try {
      await pipeRef.current
    } catch {
      // pipe already ended
    }
    try {
      await port.close()
    } catch {
      // port already closed
    }
    readerRef.current = null
    pipeRef.current = null
  }, [])

  // Used when the cable is pulled or the device fails.
  const lostPort = useCallback(
    async (port) => {
      portRef.current = null
      setLink('disconnected')
      setNotice({ type: 'error', text: 'The connection was lost. Check the cable and connect again.' })
      await teardown(port)
    },
    [teardown],
  )

  const readLoop = async (port) => {
    const decoder = new TextDecoderStream()
    pipeRef.current = port.readable.pipeTo(decoder.writable).catch(() => {})
    const reader = decoder.readable.pipeThrough(new TransformStream(new LineSplitter())).getReader()
    readerRef.current = reader
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        handleLine(value)
      }
    } catch {
      if (portRef.current === port) await lostPort(port)
    } finally {
      reader.releaseLock()
    }
  }

  // Opens a port with the saved settings and starts reading it. Returns true when it opened.
  const openPort = async (port) => {
    if (!port || portRef.current) return false
    try {
      await port.open({
        baudRate: settings.baudRate,
        dataBits: settings.dataBits,
        parity: settings.parity,
        stopBits: settings.stopBits,
      })
    } catch {
      return false
    }
    portRef.current = port
    setConnectedLabel(portLabel(port, ports.indexOf(port)))
    setLines([])
    latestRef.current = INITIAL_GPS_STATE
    setGps(INITIAL_GPS_STATE)
    setLink('connected')
    readLoop(port)
    return true
  }

  const connect = async () => {
    if (!selectedPort || portRef.current) return
    setNotice(null)
    const opened = await openPort(selectedPort)
    if (!opened) {
      setNotice({
        type: 'error',
        text: 'Could not open this port. Close other programs that may use it, then try again.',
      })
    }
  }

  const disconnect = useCallback(async () => {
    const port = portRef.current
    if (!port) return
    portRef.current = null
    setLink('disconnected')
    await teardown(port)
  }, [teardown])

  // Selects a port and saves its place and USB id to the settings file, so the next start can pick it again.
  const choosePort = useCallback(
    (port, list = ports) => {
      setSelectedPort(port)
      const patch = port ? savedPortPatch(list, port) : null
      if (!patch) return
      savedPortRef.current = patch
      saveSettingsPatch(patch).then((ok) => {
        if (ok) setNotice((prev) => (prev?.text === SAVE_FAILED_TEXT ? null : prev))
        else setNotice({ type: 'warning', text: SAVE_FAILED_TEXT })
      })
    },
    [ports],
  )

  // Asks the browser's own picker for a port, then rescans.
  const addPort = async () => {
    setNotice(null)
    try {
      const granted = await navigator.serial.requestPort()
      const list = await scanPorts()
      const found = list.find((port) => port === granted)
      if (found) choosePort(found, list)
    } catch (err) {
      if (err?.name !== 'NotFoundError') {
        setNotice({ type: 'error', text: 'Could not add a port. Try again.' })
      }
    }
  }

  // Loads the saved connection settings once, when the app starts. With no file the defaults stay.
  useEffect(() => {
    let active = true
    loadSavedSettings().then((saved) => {
      if (!active) return
      if (saved) setSettings((prev) => ({ ...prev, ...pickKeys(saved, COM_SETTING_KEYS) }))
      savedPortRef.current = saved
      setSavedLoaded(true)
    })
    return () => {
      active = false
    }
  }, [])

  // On start, connects to the saved device when exactly one port has its USB id, wherever it is in the list.
  // With no match or more than one match it shows the picker and connects to nothing. A failed connect shows
  // a message and leaves Connect available. It runs once, and it does not override a port the member picked.
  useEffect(() => {
    if (!savedLoaded || !listed || restoredRef.current) return
    restoredRef.current = true
    if (selectedPort) return
    autoConnectOnStart(ports, savedPortRef.current, openPort).then((result) => {
      if (result.action === 'none') return
      if (result.action === 'choose') {
        setNotice({ type: 'warning', text: result.text })
        return
      }
      setSelectedPort(ports[result.index])
      if (result.action === 'connected') {
        setNotice(null)
        setAutoConnected(true)
      } else {
        setNotice({ type: 'error', text: result.text })
      }
    })
    // openPort is recreated each render. This effect runs once, on the render where the list and settings are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedLoaded, listed, ports, selectedPort])

  // Changes the connection settings and saves them to the settings file on this computer.
  const updateSettings = useCallback((patch) => {
    setSettings((prev) => ({ ...prev, ...patch }))
    saveSettingsPatch(patch).then((ok) => {
      if (ok) setNotice((prev) => (prev?.text === SAVE_FAILED_TEXT ? null : prev))
      else setNotice({ type: 'warning', text: SAVE_FAILED_TEXT })
    })
  }, [])

  useEffect(() => {
    scanPorts()
    if (!SERIAL_SUPPORTED) return undefined
    const onConnectionChange = () => scanPorts()
    const onDisconnect = (event) => {
      if (portRef.current && event.target === portRef.current) lostPort(portRef.current)
      scanPorts()
    }
    navigator.serial.addEventListener('connect', onConnectionChange)
    navigator.serial.addEventListener('disconnect', onDisconnect)
    return () => {
      navigator.serial.removeEventListener('connect', onConnectionChange)
      navigator.serial.removeEventListener('disconnect', onDisconnect)
    }
  }, [scanPorts, lostPort])

  useEffect(
    () => () => {
      if (portRef.current) disconnect()
    },
    [disconnect],
  )

  const value = useMemo(
    () => ({
      ports,
      selectedPort,
      setSelectedPort,
      choosePort,
      scanning,
      link,
      connected: link === 'connected',
      autoConnected,
      connectedLabel,
      settings,
      updateSettings,
      lines,
      gps,
      latestRef,
      notice,
      setNotice,
      scanPorts,
      addPort,
      connect,
      disconnect,
    }),
    // connect and addPort are recreated each render but only read state that is listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ports, selectedPort, scanning, link, autoConnected, connectedLabel, settings, lines, gps, notice, scanPorts, disconnect, updateSettings, choosePort],
  )

  return <GpsFeedContext.Provider value={value}>{children}</GpsFeedContext.Provider>
}

export function useGpsFeed() {
  const value = useContext(GpsFeedContext)
  if (!value) throw new Error('useGpsFeed must be used inside GpsFeedProvider')
  return value
}
