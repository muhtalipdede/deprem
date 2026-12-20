// Fault fly-through: the camera travels underground along a major fault zone.
// The routes are approximate camera paths through well-known towns on each zone; they are not fault traces
// (the faults drawn in the scene come from GEM).
import { create } from "zustand";
import * as THREE from "three";
import { toXY } from "./projection";

export interface FlyRoute { id: string; name: { tr: string; en: string }; waypoints: [number, number, string][] }

export const ROUTES: FlyRoute[] = [
  { id: "naf", name: { tr: "Kuzey Anadolu Fayı", en: "North Anatolian Fault" }, waypoints: [
    [26.4, 40.6, "Saros"], [27.3, 40.75, "Ganos"], [28.5, 40.82, "Marmara"], [29.9, 40.72, "İzmit"], [30.3, 40.7, "Sapanca"],
    [31.2, 40.78, "Düzce"], [32.2, 40.8, "Gerede"], [33.4, 40.95, "Ilgaz"], [34.0, 41.02, "Tosya"], [34.8, 40.98, "Osmancık"],
    [35.65, 40.95, "Havza"], [36.57, 40.69, "Erbaa"], [37.0, 40.58, "Niksar"], [38.1, 40.17, "Suşehri"], [39.5, 39.75, "Erzincan"],
    [40.4, 39.55, "Tercan"], [41.0, 39.3, "Karlıova"]] },
  { id: "eaf", name: { tr: "Doğu Anadolu Fayı", en: "East Anatolian Fault" }, waypoints: [
    [41.0, 39.3, "Karlıova"], [40.3, 38.95, "Bingöl"], [39.9, 38.72, "Palu"], [39.3, 38.45, "Sivrice"], [38.8, 38.25, "Pütürge"],
    [38.25, 38.03, "Çelikhan"], [37.65, 37.8, "Gölbaşı"], [37.3, 37.5, "Pazarcık"], [36.85, 37.38, "Türkoğlu"], [36.63, 37.0, "İslahiye"],
    [36.5, 36.8, "Hassa"], [36.16, 36.2, "Antakya"]] },
];

export function routeCurve(r: FlyRoute) {
  const pts = r.waypoints.map(([lon, lat]) => { const [x, y] = toXY(lon, lat); return new THREE.Vector3(x, y, 0); });
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
  return { curve, length: curve.getLength() };
}

interface FlyState {
  active: FlyRoute | null; s: number; playing: boolean; speed: number; depth: number;
  set: (p: Partial<FlyState>) => void;
}
export const useFly = create<FlyState>((set) => ({
  active: null, s: 0, playing: false, speed: 30, depth: 8,
  set: (p) => set(p),
}));
