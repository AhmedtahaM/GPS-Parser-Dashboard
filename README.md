# TMT Fleet Insight - GPS Parser Dashboard

An internal dashboard for learning and monitoring GPS (NMEA) data. It has three pages:

- **Overview** - the latest valid position from the connected receiver on a map (OpenStreetMap), with a trail since Connect, plus fix, satellites and last update time. Nothing is shown until a port sends data.
- **Parser Playground** - paste one NMEA GGA sentence and see latitude, longitude, time, fix quality, satellites, HDOP and altitude. The checksum is checked. A test line can be loaded to try it.
- **COM Port Settings** - scan the serial ports this browser may use, connect, read live NMEA lines, show the position on a map in the Parsed Location card, and optionally forward positions to a server through the local bridge.

## Position filter

Bad GPS readings are ignored, so they never change the map or the server data. A reading is used only when:

- the fix quality is 1 or more, with at least 4 satellites and an HDOP of 5 or less;
- the coordinates are present and within range;
- the latest RMC sentence does not say the receiver has no fix (status V).

A sudden jump that would need more than 200 km/h is held back. If the receiver keeps reporting the new place, it is accepted after three held readings. Ignored readings are still counted as lines.

## Automatic reconnect

When forwarding to the server is on and the link drops, for example after the computer sleeps, the dashboard reconnects by itself. It waits 2 seconds, then 4, 8 and so on, up to 30 seconds between tries. When the dashboard page is shown again after the computer wakes, it reconnects straight away. Press **Stop Forwarding** to cancel.

## Install

Requires Node.js 18 or newer.

```
npm install
```

## Run

```
npm run dev
```

Then open the address shown in the terminal (usually http://localhost:5173).

To run the unit tests:

```
npm test
```

To build a production copy in `dist/`:

```
npm run build
```

## Run the bridge on Windows

Open PowerShell in the `bridge` folder, then run these two steps:

1. `npm.cmd install`
2. `node bridge.js`

## Server Exit with T51 (Windows)

1. Open PowerShell in the `bridge` folder, run `npm.cmd install`, then `node bridge.js`. Leave it open.
2. In another PowerShell window, run `npm run dev`, then open http://localhost:5173 in the browser.
3. In **Server Exit**, enter the server IP and port, choose Protocol TCP, Send Format **T51**, and the **Device ID** (digits only, 4 to 16 digits; the sample uses 8). Press **Start Forwarding to Server**.

Use **Test connection** first to check the server is reachable. It sends nothing.

### T51 packet layout

The sample packet holds five records. The dashboard sends one packet per send interval for the single device, so each packet is the header plus one record:

```
T51^PDSUP1 | 30657646 | 31.1845N | 29.8676E | 36.49 | 090004 | 171226 | EE | 20261217090010
```

| Part | Value sent | Notes |
| --- | --- | --- |
| Header | `T51^PDSUP1` | `T51^PDSUP` plus the number of records in the packet (this dashboard sends one record, so 1; the sample with 5 records has PDSUP5, with 2 records PDSUP2) |
| Device ID | digits as entered | Setting in the Server Exit panel |
| Latitude | 2 digits, 4 decimals, N or S | From the live fix |
| Longitude | 2 digits, 4 decimals, E or W | From the live fix |
| Heading | degrees 0 to 360, 2 decimals, not padded | Guess, see below |
| Time | HHMMSS | Guess: GPS fix time (UTC), see below |
| Date | DDMMYY | UTC date |
| Flag | `EE` | Setting `t51Flag`, sample value kept |
| Sent time | YYYYMMDDHHMMSS | UTC, when the packet was built |

Decisions and guesses from the sample:

- **Heading (guess).** The sample has one variable number per record (36.49, 214.74, 211.12, 36.33, 213.04). These values are in the 0 to 360 range and roughly follow the direction of travel between the coordinates, so they are read as heading. Speed is not in the sample, so the packet has no speed field. If the server needs speed, the layout must be confirmed first.
- **Time field "090004".** It changes between records (090004, 090005) and sits right before the date, so it is read as the GPS fix time. Setting `t51TimeField` to a 6-digit value (for example `090004`) forces a fixed value instead. Empty means the fix time.
- **Flag "EE".** The meaning is unknown. It is kept as the setting `t51Flag` (sample value EE).
- **Line ending.** The bridge adds a newline after JSON and NMEA packets. For T51 it adds nothing, so the packet is sent exactly as written. Set `t51Newline` to `true` in the settings file to add one.

The **Test packet** box in Server Exit shows the exact text of the next packet. With no GPS fix yet it shows the sample data.

These settings live in `bridge/settings/dashboard-settings.json`: `deviceId`, `t51TimeField`, `t51Flag` and `t51Newline`. The first three are set on the page or the file; `t51Flag`, `t51TimeField` and `t51Newline` are only changed in the file.

## Connect a real device

1. Plug the GPS receiver into this computer and find its port in **COM Port Settings** (Use **Add Port** if it is missing).
2. Set **Baud Rate** to the speed the receiver uses (see the receiver's manual; 9600 is common), with Data Bits, Parity and Stop Bits to match.
3. If you use **Server Exit**, start the bridge on the same computer first: open a terminal in the `bridge/` folder and run `node bridge.js`.
4. On **COM Port Settings**, press **Connect** first, then **Start Forwarding to Server** if you need it. The map on **Overview** fills in once the receiver reports a valid position.

The page stays connected while you move between pages. Press **Disconnect** to stop reading the port.

## Open the COM Port page

Use **Chrome** or **Edge** on a desktop computer. Open the page from `localhost` or an `https` address. Web Serial does not work in Firefox or Safari, or on a plain `http` address.

1. Plug in the GPS receiver (USB serial adapter).
2. Open **COM Port Settings**. The page scans automatically. Press **Rescan Ports** to scan again.
3. If your port is not in the list, press **Add Port**. The browser then shows its own picker. Choose the port and allow it.
4. Pick the port in **Select COM Port**, set Baud Rate, Data Bits, Parity and Stop Bits to match the receiver, then press **Connect**.
5. Press **Disconnect** when you are done.

## Web Serial limits

- The browser does not show Windows COM names such as COM8. Ports are labelled with their USB vendor and product IDs (for example `USB device VID 0x067B PID 0x2303`) and a number such as "Port 1". The COM number is shown in Windows Device Manager.
- The browser only lists ports the user has already allowed. Use **Add Port** to allow a new one.
- The page only reads. It does not send commands to the receiver.
- A port can be open in only one program at a time. Close other GPS or terminal programs first.
- The position comes from GGA sentences. A receiver that only sends RMC does not place a marker on the map.

## Project layout

- `src/lib/nmea.js` - pure NMEA parser (GGA, RMC, GSA, VTG), checksum check, valid-position filter, and merge into one fix.
- `src/lib/nmea.test.js` - unit tests for the parser and filter.
- `src/lib/gpsState.js` - running GPS state: counts lines, keeps the last valid position and the trail.
- `src/lib/gpsView.js` - plain values for the Overview cards.
- `src/lib/gpsState.test.js` - unit tests for the state and the Overview values.
- `src/lib/serverExit.js` - packet building, checks and retry timing for Server Exit.
- `src/lib/lineSplitter.js` - splits the serial text stream into lines.
- `src/lib/portLabel.js` - port labels from USB IDs.
- `src/state/GpsFeedContext.jsx` - owns the serial connection, so every page reads the same live data.
- `src/components/FixMap.jsx` - Leaflet map with the marker and trail.
- `src/components/ServerExitSettings.jsx` - Server Exit section.
- `src/pages/` - the three pages.
- `src/noMockData.test.js` - checks that no fake fleet data is left in the project.
- `bridge/` - local Node bridge that relays the connection to the server.
