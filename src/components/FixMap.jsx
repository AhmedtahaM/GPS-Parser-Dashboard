import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const START_ZOOM = 16

// Shows the latest valid position as a marker and the recent positions as a trail.
export default function FixMap({ latitude, longitude, trail }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const lineRef = useRef(null)
  const centredRef = useRef(false)

  // Creates the map once and removes it on unmount.
  useEffect(() => {
    const map = L.map(containerRef.current)
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map)
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      markerRef.current = null
      lineRef.current = null
      centredRef.current = false
    }
  }, [])

  // Moves the marker and trail when a new valid position arrives.
  useEffect(() => {
    const map = mapRef.current
    if (!map || latitude === null || longitude === null) return
    const here = [latitude, longitude]
    if (markerRef.current) {
      markerRef.current.setLatLng(here)
    } else {
      markerRef.current = L.circleMarker(here, {
        radius: 8,
        color: '#075985',
        weight: 2,
        fillColor: '#0ea5e9',
        fillOpacity: 0.9,
      }).addTo(map)
    }
    const points = trail.map((p) => [p.lat, p.lng])
    if (lineRef.current) {
      lineRef.current.setLatLngs(points)
    } else {
      lineRef.current = L.polyline(points, { color: '#0284c7', weight: 3, opacity: 0.8 }).addTo(map)
    }
    if (!centredRef.current) {
      map.setView(here, START_ZOOM)
      centredRef.current = true
    } else if (!map.getBounds().contains(here)) {
      map.panTo(here)
    }
  }, [latitude, longitude, trail])

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="Map of the latest GPS position"
      tabIndex={0}
      className="h-96 w-full overflow-hidden rounded-md border-2 border-slate-200 transition duration-200 hover:border-sky-500 active:border-sky-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 motion-reduce:transition-none"
    />
  )
}
