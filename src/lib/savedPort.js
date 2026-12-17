// Remembers the COM port the member picked. Web Serial gives no stable port name, so a saved port is
// found by its USB id (vendor and product) only, not by its place in the port list. On start the page
// connects by itself only when exactly one port has the saved USB id. When none or several do, it does not
// guess: the member is asked to choose the port.

export const PORT_NOT_FOUND_TEXT = 'The saved device was not found. Plug it in, then choose the port.'
export const PORT_CHOOSE_ONE_TEXT = 'More than one matching device is plugged in. Choose the port to use.'
export const AUTO_CONNECT_FAILED_TEXT =
  'The saved device was found but could not be opened. Close other programs that may use it, then press Connect.'

const hex4 = (n) => n.toString(16).toLowerCase().padStart(4, '0')

// "vendor:product" in hex, "vendor" alone when only the vendor is known, or "" for a port with no USB ids.
export function portUsbKey(port) {
  const info = typeof port?.getInfo === 'function' ? port.getInfo() : {}
  if (info.usbVendorId == null) return ''
  if (info.usbProductId == null) return hex4(info.usbVendorId)
  return `${hex4(info.usbVendorId)}:${hex4(info.usbProductId)}`
}

// The values to save for the chosen port, or null when the port is not in the list.
export function savedPortPatch(ports, port) {
  const index = ports.indexOf(port)
  if (index < 0) return null
  return { portIndex: index, portUsb: portUsbKey(port) }
}

// The list indexes of every port whose USB id is the saved one. Empty when no USB id was saved.
export function matchingPortIndexes(ports, portUsb) {
  if (typeof portUsb !== 'string' || portUsb === '') return []
  const found = []
  ports.forEach((port, index) => {
    if (portUsbKey(port) === portUsb) found.push(index)
  })
  return found
}

// The list index of the saved port, or -1 when no port or more than one port has the saved USB id.
export function findSavedPort(ports, saved) {
  const found = matchingPortIndexes(ports, saved?.portUsb)
  return found.length === 1 ? found[0] : -1
}

// True when the only port in the list may be connected by itself. That is when there is no saved USB id to
// compare, or the port has no USB ids so it cannot be compared. A port that reports a different USB id is a
// different device, so it is not connected.
function singlePortCanConnect(port, portUsb) {
  if (typeof portUsb !== 'string' || portUsb === '') return true
  return portUsbKey(port) === ''
}

// What to do when the page starts.
// 'none': nothing was saved. 'connect': select one port and connect. That is the port with the saved USB id,
// or the only port in the list when it has no USB ids or no USB id was saved.
// 'choose': show the picker with the text, and connect to nothing.
export function restorePlan(ports, saved) {
  if (saved?.portIndex === undefined && saved?.portUsb === undefined) return { action: 'none' }
  const found = matchingPortIndexes(ports, saved?.portUsb)
  if (found.length === 1) return { action: 'connect', index: found[0] }
  if (ports.length === 1 && singlePortCanConnect(ports[0], saved?.portUsb)) return { action: 'connect', index: 0 }
  if (found.length === 0) return { action: 'choose', text: PORT_NOT_FOUND_TEXT }
  return { action: 'choose', text: PORT_CHOOSE_ONE_TEXT }
}

// Runs the start-up connect once. open(port) must resolve to true only when the port opened.
// It is never called more than once, so a failed connect does not loop.
// Returns 'connected' or 'failed' (with the message to show) for a single match, otherwise the restore plan.
export async function autoConnectOnStart(ports, saved, open) {
  const plan = restorePlan(ports, saved)
  if (plan.action !== 'connect') return plan
  let opened = false
  try {
    opened = (await open(ports[plan.index])) === true
  } catch {
    opened = false
  }
  if (opened) return { action: 'connected', index: plan.index }
  return { action: 'failed', index: plan.index, text: AUTO_CONNECT_FAILED_TEXT }
}
