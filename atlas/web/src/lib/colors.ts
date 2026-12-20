import * as THREE from "three";

// Depth palette: pale yellow (shallow) → amber → orange → crimson → purple (deep). Positions are km.
export const DEPTH_STOPS: [number, string][] = [
  [0, "#fff1b8"], [6, "#ffd36b"], [12, "#f6a93b"], [20, "#ff7a1a"], [35, "#d9304a"], [70, "#9b2d7f"], [150, "#5b2a8f"],
];

const stops = DEPTH_STOPS.map(([d, c]) => [d, new THREE.Color(c)] as const);

export function depthColor(depthKm: number, out = new THREE.Color()): THREE.Color {
  if (depthKm <= stops[0][0]) return out.copy(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (depthKm <= stops[i][0]) {
      const [d0, c0] = stops[i - 1], [d1, c1] = stops[i];
      return out.copy(c0).lerp(c1, (depthKm - d0) / (d1 - d0));
    }
  }
  return out.copy(stops[stops.length - 1][1]);
}

/** 256×1 RGBA lookup texture covering 0–150 km for GPU colouring. */
export function depthLUT(): THREE.DataTexture {
  const n = 256, data = new Uint8Array(n * 4), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    depthColor((i / (n - 1)) * 150, c);
    data.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4);
  }
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const PALETTE = {
  background: "#05080f", terrain: "#5d6f8c", fault: "#3fd3e6", selected: "#ffd36b", boundary: "#8aa0c2",
  plane: "#c9d4ff", grid: "#22324c",
};
