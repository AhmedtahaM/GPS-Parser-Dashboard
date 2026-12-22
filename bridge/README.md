# GPS Server Bridge

This small program runs on the same computer as the GPS dashboard. The dashboard cannot open a raw TCP connection by itself, so it sends the data to this bridge, and the bridge sends it on to your server.

Flow: GNSS receiver -> COM port -> dashboard parser -> this bridge -> your server.

## What you need

- Node.js 18 or newer
- The dashboard open in Chrome or Edge

## Run it

In this `bridge` folder:

```
npm install
node bridge.js
```

Leave the window open while you forward data. You should see:

```
Bridge listening on ws://127.0.0.1:8787
```

## Settings (optional)

- `PORT` - the local port. Default is 8787.
- `ALLOWED_ORIGINS` - extra dashboard web addresses that may connect, separated by commas. Only needed if the dashboard is not opened from localhost.

Example on Windows PowerShell:

```
$env:PORT=8787; node bridge.js
```

## Line ending after each packet

The bridge adds a newline after every packet it sends, so JSON and NMEA lines arrive one per line. The dashboard passes the choice in the start message (`terminator`): `"\n"` for JSON and NMEA, and `""` for T51. T51 is therefore sent exactly as written, with no extra newline, unless the dashboard setting `t51Newline` is `true`. A start message without `terminator` gets a newline, as before.

## Safety notes

- The bridge only listens on this computer (127.0.0.1). It will not start on any other address.
- Only pages opened from localhost can connect, unless you add an address with `ALLOWED_ORIGINS`.
- Only one dashboard can be connected at a time.
- The bridge does not reconnect by itself. If the server link drops, the dashboard shows the status, and you press Start again.
- Payloads are never written to the console.

## Testing

The bridge was tested with a small local TCP listener on this computer only. It has not been tested with your real server or GNSS device yet.

## Saved settings

The dashboard's connection settings (Baud Rate, Data Bits, Parity, Stop Bits), its chosen COM port, and its Server Exit settings (server IP, port, protocol, send format, interval and bridge address) are saved to a small file on this computer: `bridge/settings/dashboard-settings.json`. The file is loaded when the dashboard opens, so the values stay after a refresh.

- The COM port is remembered by its USB id (vendor and product) and its place in the port list. When the dashboard opens, it finds the saved device by its USB id, so a different USB slot does not matter. If exactly one port has that USB id, the dashboard connects to it by itself, then forwards to the saved server address with the same checks as Start Forwarding to Server. If no port or more than one port has it, the dashboard shows the port list with a short message and connects to nothing. A failed connect shows a message and leaves the Connect button available. The other saved settings are kept.
- The bridge must be running for settings to be saved and loaded.
- The file holds only these settings. No passwords or tokens are saved.
- To go back to the built-in defaults, stop the bridge and delete that file.
