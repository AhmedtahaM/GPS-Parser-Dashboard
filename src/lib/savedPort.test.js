import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadSettings, saveSettings } from '../../bridge/settingsStore.js'
import {
  AUTO_CONNECT_FAILED_TEXT,
  autoConnectOnStart,
  findSavedPort,
  matchingPortIndexes,
  PORT_CHOOSE_ONE_TEXT,
  PORT_NOT_FOUND_TEXT,
  portUsbKey,
  restorePlan,
  savedPortPatch,
} from './savedPort.js'

// A fake Web Serial port that reports the given USB ids, the same way the browser does.
const usbPort = (usbVendorId, usbProductId) => ({
  getInfo: () => (usbVendorId == null ? {} : { usbVendorId, usbProductId }),
})

const DEVICE = usbPort(0x1a86, 0x7523)
const OTHER = usbPort(0x10c4, 0xea60)

let dir
let file

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gps-port-'))
  file = join(dir, 'settings', 'dashboard-settings.json')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('saved COM port', () => {
  it('builds the USB key as vendor:product in lowercase hex', () => {
    expect(portUsbKey(DEVICE)).toBe('1a86:7523')
    expect(portUsbKey(usbPort(0x00ab, 0x0cd))).toBe('00ab:00cd')
    expect(portUsbKey(usbPort(0x1a86, null))).toBe('1a86')
    expect(portUsbKey(usbPort(null, null))).toBe('')
  })

  it('saves the place in the list and the USB key of the chosen port', () => {
    expect(savedPortPatch([OTHER, DEVICE], DEVICE)).toEqual({ portIndex: 1, portUsb: '1a86:7523' })
  })

  it('saves nothing for a port that is not in the list', () => {
    expect(savedPortPatch([OTHER], DEVICE)).toBeNull()
  })

  it('auto-connects a saved device that is in a different place in the list', () => {
    // Saved as place 1. After a replug the same device is listed first.
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    expect(findSavedPort([DEVICE, OTHER], saved)).toBe(0)
    expect(restorePlan([DEVICE, OTHER], saved)).toEqual({ action: 'connect', index: 0 })
  })

  it('still auto-connects when the device is in the same place', () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    expect(restorePlan([OTHER, DEVICE], saved)).toEqual({ action: 'connect', index: 1 })
  })

  it('matches on the USB id only, so the saved place does not matter', () => {
    // Saved as place 5, but the device is now the only port, at place 0.
    const saved = { portIndex: 5, portUsb: '1a86:7523' }
    expect(restorePlan([DEVICE], saved)).toEqual({ action: 'connect', index: 0 })
  })

  it('connects to nothing and shows the picker when no port has the saved USB id', () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    // The device is unplugged: only one other port is left.
    expect(restorePlan([OTHER], saved)).toEqual({ action: 'choose', text: PORT_NOT_FOUND_TEXT })
    // The list is empty.
    expect(restorePlan([], saved)).toEqual({ action: 'choose', text: PORT_NOT_FOUND_TEXT })
  })

  it('does not match a device with another USB id that sits at the saved place', () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    expect(restorePlan([DEVICE, OTHER], { portIndex: 1, portUsb: '2341:0043' })).toEqual({
      action: 'choose',
      text: PORT_NOT_FOUND_TEXT,
    })
    // The device comes back at the same place but with a different USB id: not the same device.
    expect(restorePlan([OTHER, usbPort(0x2341, 0x0043)], saved)).toEqual({ action: 'choose', text: PORT_NOT_FOUND_TEXT })
  })

  it('shows the picker to choose one when two ports have the saved USB id, and does not guess', () => {
    const saved = { portIndex: 0, portUsb: '1a86:7523' }
    const twin = usbPort(0x1a86, 0x7523)
    expect(matchingPortIndexes([DEVICE, OTHER, twin], saved.portUsb)).toEqual([0, 2])
    expect(findSavedPort([DEVICE, OTHER, twin], saved)).toBe(-1)
    expect(restorePlan([DEVICE, OTHER, twin], saved)).toEqual({ action: 'choose', text: PORT_CHOOSE_ONE_TEXT })
  })

  it('does nothing on start when no port was saved', () => {
    expect(restorePlan([OTHER, DEVICE], undefined)).toEqual({ action: 'none' })
    expect(restorePlan([OTHER, DEVICE], {})).toEqual({ action: 'none' })
  })

  it('does not select anything from incomplete saved values', () => {
    expect(findSavedPort([DEVICE], { portIndex: 0 })).toBe(-1)
    expect(findSavedPort([DEVICE], { portUsb: '' })).toBe(-1)
    expect(findSavedPort([usbPort(null, null)], { portUsb: '' })).toBe(-1)
    // No USB id was saved and only one port is plugged in: nothing can disagree, so the single port is used.
    expect(restorePlan([DEVICE], { portIndex: 0 })).toEqual({ action: 'connect', index: 0 })
  })

  it('single port without USB ids auto-connects on start', async () => {
    // The browser gives no USB ids for a virtual port, so the saved identity cannot match it.
    const open = vi.fn().mockResolvedValue(true)
    const noIds = usbPort(null, null)
    // Saved from a port that had no USB ids, so no USB id was saved.
    expect(await autoConnectOnStart([noIds], { portIndex: 0, portUsb: '' }, open)).toEqual({
      action: 'connected',
      index: 0,
    })
    // Saved with a USB id that this port cannot show.
    expect(await autoConnectOnStart([noIds], { portIndex: 2, portUsb: '1a86:7523' }, open)).toEqual({
      action: 'connected',
      index: 0,
    })
    expect(open).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenCalledWith(noIds)
  })

  it('single port with no saved USB id connects even when the port has USB ids', () => {
    expect(restorePlan([DEVICE], { portIndex: 4, portUsb: '' })).toEqual({ action: 'connect', index: 0 })
    expect(restorePlan([OTHER], { portIndex: 0 })).toEqual({ action: 'connect', index: 0 })
  })

  it('several ports without USB ids do not auto-connect', async () => {
    const open = vi.fn().mockResolvedValue(true)
    const ports = [usbPort(null, null), usbPort(null, null)]
    expect(await autoConnectOnStart(ports, { portIndex: 0, portUsb: '' }, open)).toEqual({
      action: 'choose',
      text: PORT_NOT_FOUND_TEXT,
    })
    expect(await autoConnectOnStart(ports, { portIndex: 1, portUsb: '1a86:7523' }, open)).toEqual({
      action: 'choose',
      text: PORT_NOT_FOUND_TEXT,
    })
    expect(open).not.toHaveBeenCalled()
  })

  it('single port with the saved USB id connects, wherever the saved place was', async () => {
    const saved = { portIndex: 3, portUsb: '1a86:7523' }
    const open = vi.fn().mockResolvedValue(true)
    expect(restorePlan([DEVICE], saved)).toEqual({ action: 'connect', index: 0 })
    expect(await autoConnectOnStart([DEVICE], saved, open)).toEqual({ action: 'connected', index: 0 })
    expect(open).toHaveBeenCalledWith(DEVICE)
  })

  it('single port with a different USB id does not connect and shows the picker', async () => {
    const saved = { portIndex: 0, portUsb: '1a86:7523' }
    const open = vi.fn().mockResolvedValue(true)
    expect(await autoConnectOnStart([OTHER], saved, open)).toEqual({ action: 'choose', text: PORT_NOT_FOUND_TEXT })
    expect(open).not.toHaveBeenCalled()
  })

  it('two ports, one with the saved USB id and one without ids, connects to the match', () => {
    expect(restorePlan([usbPort(null, null), DEVICE], { portIndex: 0, portUsb: '1a86:7523' })).toEqual({
      action: 'connect',
      index: 1,
    })
  })

  it('a failed connect on the single port without USB ids shows the message once, no retry', async () => {
    const open = vi.fn().mockResolvedValue(false)
    const noIds = usbPort(null, null)
    const result = await autoConnectOnStart([noIds], { portIndex: 0, portUsb: '' }, open)
    expect(result).toEqual({ action: 'failed', index: 0, text: AUTO_CONNECT_FAILED_TEXT })
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('a failed auto-connect shows the message and does not loop', async () => {
    const saved = { portIndex: 0, portUsb: '1a86:7523' }
    const open = vi.fn().mockResolvedValue(false)
    const result = await autoConnectOnStart([DEVICE], saved, open)
    expect(result).toEqual({ action: 'failed', index: 0, text: AUTO_CONNECT_FAILED_TEXT })
    // Tried exactly once: no retry.
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(DEVICE)
  })

  it('an auto-connect that throws is also reported once, with the message', async () => {
    const saved = { portIndex: 0, portUsb: '1a86:7523' }
    const open = vi.fn().mockRejectedValue(new Error('busy'))
    const result = await autoConnectOnStart([DEVICE], saved, open)
    expect(result.action).toBe('failed')
    expect(result.text).toBe(AUTO_CONNECT_FAILED_TEXT)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('a successful auto-connect opens only the matched device', async () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    const open = vi.fn().mockResolvedValue(true)
    const result = await autoConnectOnStart([DEVICE, OTHER], saved, open)
    expect(result).toEqual({ action: 'connected', index: 0 })
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(DEVICE)
  })

  it('no matching device: auto-connect connects to nothing and shows the picker', async () => {
    const saved = { portIndex: 1, portUsb: '1a86:7523' }
    const open = vi.fn().mockResolvedValue(true)
    const result = await autoConnectOnStart([OTHER], saved, open)
    expect(result).toEqual({ action: 'choose', text: PORT_NOT_FOUND_TEXT })
    expect(open).not.toHaveBeenCalled()
  })

  it('two matching devices: auto-connect connects to nothing and shows the picker', async () => {
    const saved = { portIndex: 0, portUsb: '1a86:7523' }
    const open = vi.fn().mockResolvedValue(true)
    const result = await autoConnectOnStart([DEVICE, usbPort(0x1a86, 0x7523)], saved, open)
    expect(result).toEqual({ action: 'choose', text: PORT_CHOOSE_ONE_TEXT })
    expect(open).not.toHaveBeenCalled()
  })

  it('a saved port is restored from the settings file after a restart', () => {
    const patch = savedPortPatch([OTHER, DEVICE], DEVICE)
    saveSettings(file, { baudRate: 115200, host: '10.0.0.5', ...patch })
    const saved = loadSettings(file)
    expect(saved).toMatchObject({ baudRate: 115200, host: '10.0.0.5', portIndex: 1, portUsb: '1a86:7523' })
    expect(restorePlan([DEVICE, OTHER], saved)).toEqual({ action: 'connect', index: 0 })
  })

  it('a broken settings file gives no saved port, so the page starts from its defaults', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mkdirSync(join(dir, 'settings'), { recursive: true })
    writeFileSync(file, '{"portIndex": 1, "portUsb": ')
    const saved = loadSettings(file)
    expect(saved).toEqual({})
    expect(restorePlan([OTHER, DEVICE], saved)).toEqual({ action: 'none' })
  })
})
