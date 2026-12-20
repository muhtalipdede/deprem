// TR-LCC: Lambert Conformal Conic (φ1=37°, φ2=41°, φ0=39°, λ0=35°, WGS84), kilometres.
// Must match the backend PROJ definition (+proj=lcc +lat_1=37 +lat_2=41 +lat_0=39 +lon_0=35 +datum=WGS84 +units=km).
const a = 6378.137;
const f = 1 / 298.257223563;
const e = Math.sqrt(2 * f - f * f);
const rad = Math.PI / 180;
const phi1 = 37 * rad, phi2 = 41 * rad, phi0 = 39 * rad, lam0 = 35 * rad;

const m = (p: number) => Math.cos(p) / Math.sqrt(1 - e * e * Math.sin(p) ** 2);
const t = (p: number) => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - e * Math.sin(p)) / (1 + e * Math.sin(p)), e / 2);
const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
const F = m(phi1) / (n * Math.pow(t(phi1), n));
const rho0 = a * F * Math.pow(t(phi0), n);

export function toXY(lon: number, lat: number): [number, number] {
  const rho = a * F * Math.pow(t(lat * rad), n);
  const th = n * (lon * rad - lam0);
  return [rho * Math.sin(th), rho0 - rho * Math.cos(th)];
}

export function toLonLat(x: number, y: number): [number, number] {
  const rho = Math.sign(n) * Math.sqrt(x * x + (rho0 - y) ** 2);
  const tt = Math.pow(rho / (a * F), 1 / n);
  const th = Math.atan2(x, rho0 - y);
  let p = Math.PI / 2 - 2 * Math.atan(tt);
  for (let i = 0; i < 8; i++) {
    const es = e * Math.sin(p);
    p = Math.PI / 2 - 2 * Math.atan(tt * Math.pow((1 - es) / (1 + es), e / 2));
  }
  return [(th / n + lam0) / rad, p / rad];
}

export function bboxToXY(b: [number, number, number, number]) {
  const c = [toXY(b[0], b[1]), toXY(b[2], b[1]), toXY(b[0], b[3]), toXY(b[2], b[3])];
  const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  return { xmin: Math.min(...xs), xmax: Math.max(...xs), ymin: Math.min(...ys), ymax: Math.max(...ys) };
}
