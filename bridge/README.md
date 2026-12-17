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

- The COM port is remembered by its place in the port list and its USB id. When the dashboard opens, it selects the saved port if the computer still reports it in the same place. It never connects by itself: press Connect to start. If the port is not found (for example after a replug into another USB slot), the page asks you to choose the port again. The other saved settings are kept.
- The bridge must be running for settings to be saved and loaded.
- The file holds only these settings. No passwords or tokens are saved.
- To go back to the built-in defaults, stop the bridge and delete that file.
