"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Map, { Layer, Marker, Source, type MapLayerMouseEvent, type MapRef } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { useSayaa } from "@/components/state/SayaaProvider";
import type { LngLat } from "@/lib/geo/types";

const STYLE = "https://tiles.openfreemap.org/styles/dark";

function line(coordinates: LngLat[]) {
  return { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates } };
}

export default function SayaaMap() {
  const { heat, showHeat, routes, havens, position, deviationTrail, phase, selectedHaven, setSelectedHaven, corridorId } = useSayaa();
  const mapRef = useRef<MapRef>(null);
  const framedCorridor = useRef("");
  const [beforeId, setBeforeId] = useState<string | undefined>();
  const safest = routes.find((route) => route.id === "safest");
  const fastest = routes.find((route) => route.id === "fastest");
  const center = position ?? { lat: corridorId === "bengaluru" ? 12.9698 : 28.547, lng: corridorId === "bengaluru" ? 77.64 : 77.203 };

  const heatData = useMemo(() => heat ?? { type: "FeatureCollection" as const, features: [] }, [heat]);

  useEffect(() => {
    setBeforeId(undefined);
  }, [corridorId]);

  useEffect(() => {
    if (!position || phase === "ROUTING" || !mapRef.current || framedCorridor.current === corridorId) return;
    framedCorridor.current = corridorId;
    mapRef.current.easeTo({ center: [position.lng, position.lat], zoom: 14.2, duration: 600 });
  }, [corridorId, phase, position]);

  return (
    <div className="map-canvas">
      <Map
        ref={mapRef}
        mapStyle={STYLE}
        initialViewState={{ longitude: center.lng, latitude: center.lat, zoom: 14 }}
        style={{ width: "100%", height: "100%" }}
        onLoad={(event) => {
          const layers = event.target.getStyle().layers ?? [];
          const symbol = layers.find((layer) => layer.type === "symbol");
          if (symbol) setBeforeId(symbol.id);
          event.target.easeTo({ center: [center.lng, center.lat], duration: 400 });
        }}
        onClick={(event: MapLayerMouseEvent) => {
          const hit = event.features?.find((feature) => feature.layer?.id === "haven-hit");
          if (!hit) setSelectedHaven(null);
        }}
      >
        {showHeat && heatData.features.length > 0 && (
          <Source id="hex" type="geojson" data={heatData}>
            <Layer
              id="hex-fill"
              type="fill"
              beforeId={beforeId}
              paint={{
                "fill-color": ["interpolate", ["linear"], ["get", "score100"], 0, "#F59E0B", 100, "#2DD4BF"],
                "fill-opacity": ["interpolate", ["linear"], ["get", "score100"], 0, 0.28, 100, 0.14],
              }}
            />
          </Source>
        )}
        {fastest && fastest.geometry.length > 1 && (
          <Source id="fastest" type="geojson" data={line(fastest.geometry)}>
            <Layer id="fastest-line" type="line" paint={{ "line-color": "#F59E0B", "line-width": 3, "line-dasharray": [1.4, 1.2] }} />
          </Source>
        )}
        {safest && safest.geometry.length > 1 && (
          <Source id="safest" type="geojson" data={line(safest.geometry)}>
            <Layer id="safest-line" type="line" paint={{ "line-color": "#2DD4BF", "line-width": 5 }} />
          </Source>
        )}
        {deviationTrail.length > 1 && (
          <Source id="deviation" type="geojson" data={line(deviationTrail)}>
            <Layer id="deviation-line" type="line" paint={{ "line-color": "#F59E0B", "line-width": 4 }} />
          </Source>
        )}
        {havens.map((haven) => (
          <Marker key={haven.id} longitude={haven.position.lng} latitude={haven.position.lat} anchor="center">
            <button className="pin" style={{ background: "#38BDF8" }} aria-label={`${haven.kind}. ${haven.name}`} onClick={() => setSelectedHaven(haven)} />
          </Marker>
        ))}
        {position && phase !== "IDLE" && phase !== "ROUTING" && (
          <Marker longitude={position.lng} latitude={position.lat} anchor="center">
            <div className={phase === "ESCALATED" ? "traveler-dot sos" : "traveler-dot"} />
          </Marker>
        )}
      </Map>
      {selectedHaven && (
        <article className="haven-card">
          <p className="muted">{selectedHaven.kind}</p>
          <h2 style={{ margin: "4px 0" }}>{selectedHaven.name}</h2>
          <p>{selectedHaven.note}</p>
          <button className="ghost" type="button" onClick={() => setSelectedHaven(null)}>Close</button>
        </article>
      )}
    </div>
  );
}
