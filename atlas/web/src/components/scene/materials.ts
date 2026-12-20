import * as THREE from "three";

/** Standard PBR material with a view-dependent rim term — gives volumes an illuminated, vascular look
 *  without bloom-heavy glow. Works with vertex colours and clipping planes. */
export function rimMaterial(opts: { opacity: number; emissive?: number; rim?: number; color?: THREE.ColorRepresentation }) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: !opts.color, color: opts.color ?? "#ffffff", roughness: 0.42, metalness: 0.05,
    transparent: opts.opacity < 0.999, opacity: opts.opacity, depthWrite: opts.opacity > 0.9, side: THREE.DoubleSide,
  });
  const base = opts.emissive ?? 0.16, rim = opts.rim ?? 0.85;
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
       float fres = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.2);
       totalEmissiveRadiance += diffuseColor.rgb * (${base.toFixed(3)} + ${rim.toFixed(3)} * fres);`,
    );
  };
  m.customProgramCacheKey = () => `rim-${base}-${rim}`;
  return m;
}
