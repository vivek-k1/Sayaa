"use client";

import Map, { Layer, Marker, Source } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import type { LatLng, LngLat, SafeHaven } from "@/lib/geo/types";

export default function GuardianMap({
  geometry,
  trail,
  position,
  havens,
}: {
  geometry: LngLat[];
  trail: LngLat[];
  position: LatLng | null;
  havens: SafeHaven[];
}) {
  const center = position ?? { lat: geometry[0]?.[1] ?? 28.547, lng: geometry[0]?.[0] ?? 77.2 };
  const line = (coordinates: LngLat[]) => ({
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates },
  });
  return (
    <Map mapStyle="https://tiles.openfreemap.org/styles/dark" initialViewState={{ longitude: center.lng, latitude: center.lat, zoom: 14 }} style={{ width: "100%", height: "100%" }}>
      {geometry.length > 1 && (
        <Source id="plan" type="geojson" data={line(geometry)}>
          <Layer id="plan-line" type="line" paint={{ "line-color": "#2DD4BF", "line-width": 5 }} />
        </Source>
      )}
      {trail.length > 1 && (
        <Source id="trail" type="geojson" data={line(trail)}>
          <Layer id="trail-line" type="line" paint={{ "line-color": "#F59E0B", "line-width": 3 }} />
        </Source>
      )}
      {havens.map((haven) => (
        <Marker key={haven.id} longitude={haven.position.lng} latitude={haven.position.lat} anchor="center">
          <div className="pin" style={{ background: "#38BDF8" }} title={haven.name} />
        </Marker>
      ))}
      {position && (
        <Marker longitude={position.lng} latitude={position.lat} anchor="center">
          <div className="traveler-dot" />
        </Marker>
      )}
    </Map>
  );
}
