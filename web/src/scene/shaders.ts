/** A little noise, about one step of an 8-bit screen, hides banding in dark gradients. */
export const DITHER = /* glsl */ `
vec3 dither(vec3 color) {
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  return color * (1.0 + noise * 0.09) + noise * 0.0003;
}`;

export const FOG = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uDim; // 1, or less while one building is in focus
vec3 applyFog(vec3 color, float dist) {
  float f = dist * uFogDensity;
  return mix(uFogColor, color, exp(-f * f));
}`;

export const buildingVertex = /* glsl */ `
attribute float aU;
attribute vec2 aWall;
attribute float aTop;
attribute vec3 iPosition;
attribute vec3 iSize;
attribute vec3 iColor;
attribute vec3 iInfo; // seed, lit, index
attribute float iFocus; // see Buildings.tsx
uniform float uRound;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vColor;
varying vec2 vWall; // position on the wall in world units: along, up
varying float vRoof;
varying float vEdge;
flat varying float vLength;
flat varying float vTop;
flat varying vec3 vInfo;
flat varying float vFace;
flat varying float vFocus;

void main() {
  vFocus = iFocus;
  vec3 world = position * iSize + iPosition;
  vNormal = normalize(normal / iSize);
  vWorld = world;
  vColor = iColor;
  vRoof = step(0.5, normal.y);
  vLength = uRound > 0.5 ? 1.5708 * (iSize.x + iSize.z) : length(aWall * iSize.xz);
  vWall = vec2(aU * vLength, position.y * iSize.y);
  vEdge = (1.0 - aU) * min(iSize.x, iSize.z) * 0.5;
  vTop = aTop * iSize.y;
  vInfo = iInfo;
  vFace = uRound > 0.5 ? 0.0 : dot(normal.xz, vec2(3.0, 7.0)) + 11.0 + aTop * 17.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

export const buildingFragment = /* glsl */ `
${FOG}
uniform vec4 uWindow; // cell width, cell height, lit share across, lit share up
uniform float uHover;
varying vec3 vNormal;
varying vec3 vWorld;
varying vec3 vColor;
varying vec2 vWall;
varying float vRoof;
varying float vEdge;
flat varying float vLength;
flat varying float vTop;
flat varying vec3 vInfo;
flat varying float vFace;
flat varying float vFocus;
uniform vec3 uIncoming;
uniform vec3 uOutgoing;

// Integer hash: gives the same windows on every GPU.
float random(ivec3 p, uint seed) {
  uvec3 q = uvec3(p);
  uint h = seed ^ (q.x * 374761393u) ^ (q.y * 668265263u) ^ (q.z * 2147483647u);
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = (h ^ (h >> 16u)) * 2654435769u;
  return float((h ^ (h >> 15u)) & 0xffffu) / 65535.0;
}

const vec3 GRAY = vec3(0.075, 0.08, 0.095);

/** Draws one grid of windows over the wall color. */
vec3 windows(vec3 wall, vec2 at, vec2 grid, float size) {
  vec2 cell = at / grid;
  vec2 id = floor(cell);
  vec2 blur = fwidth(cell);
  vec2 inside = smoothstep(uWindow.zw * 0.5 + blur * 0.5, uWindow.zw * 0.5 - blur * 0.5, abs(fract(cell) - 0.5));
  // Whole windows only: none cut off at the roof, the base or the corner.
  bool fits = cell.y >= 0.0 && (id.y + 1.0) * grid.y < vTop - 1.0 && (size < 1.5 || (id.x + 1.0) * grid.x < vLength + 0.01);
  float window = fits ? inside.x * inside.y : 0.0;

  uint seed = uint(vInfo.x);
  ivec3 key = ivec3(id, int(vFace * 10.0) + int(size) * 1009);
  float share = (0.26 + 0.4 * random(ivec3(7, 7, 7), seed)) / (1.0 + 0.35 * log2(size));
  float on = step(random(key, seed), share);
  float tone = random(key + ivec3(0, 0, 977), seed);
  vec3 warm = mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.84, 0.55), tone);
  vec3 glow = mix(warm, vColor, 0.1) * (0.7 + 0.8 * tone) / (1.0 + 0.22 * log2(size));
  vec3 dark = vInfo.y > 0.5 ? wall * 0.55 + vec3(0.006, 0.01, 0.022) : GRAY * 0.45;
  return mix(wall, vInfo.y > 0.5 ? mix(dark, glow, on) : dark, window);
}

void main() {
  float lit = vInfo.y;
  float hover = 1.0 - step(0.5, abs(vInfo.z - uHover));
  float facing = 0.62 + 0.38 * dot(normalize(vNormal), normalize(vec3(0.45, 0.35, 0.8)));
  vec3 color;
  // While one building is in focus, its neighbors wear the color of the route that joins them.
  vec3 trimColor = lit > 0.5 ? vColor * 1.05 : GRAY * 1.9;
  if (vFocus > 1.5) trimColor = vFocus > 3.5 ? vec3(1.3) : vFocus > 2.5 ? uOutgoing : uIncoming;

  if (vRoof > 0.5) {
    // Roofs carry the language color, because from far above they are all one sees.
    float line = max(fwidth(vEdge), 0.0001);
    float width = max(0.3, line * 1.2);
    float rim = 1.0 - smoothstep(width - line, width + line, vEdge);
    color = lit > 0.5 ? mix(vColor * 0.26, trimColor * 0.95, rim) : mix(GRAY * 1.3, trimColor * 1.2, rim);
  } else {
    float ground = smoothstep(0.0, 7.0, vWall.y);
    vec3 wall = lit > 0.5 ? mix(vec3(0.012, 0.016, 0.036), vColor * 0.15, 0.55) : GRAY;
    color = wall * facing * mix(0.55, 1.25, ground);

    // Windows smaller than a pixel would shimmer or blur to gray. Merge them into larger,
    // sparser ones with distance instead, blending between two sizes.
    vec2 grid = vec2(vLength / max(1.0, floor(vLength / uWindow.x)), uWindow.y);
    vec2 at = vec2(vWall.x, vTop - 0.6 - vWall.y);
    vec2 pixel = fwidth(vWall) / grid;
    float level = max(0.0, log2(max(pixel.x, pixel.y) * 2.6));
    float size = exp2(floor(level));
    vec3 near = windows(color, at, grid * size, size);
    color = fract(level) < 0.02 ? near : mix(near, windows(color, at, grid * size * 2.0, size * 2.0), fract(level));

    // Colored trim along the top of each tier.
    float fromTop = vTop - vWall.y;
    float line = fwidth(fromTop);
    float trim = 1.0 - smoothstep(0.34 - line, 0.34 + line, fromTop);
    color = mix(color, trimColor, trim);
  }

  color *= vFocus < 0.5 ? uDim : 1.0;
  color = mix(color, color * 1.6 + vColor * 0.14 + 0.07, max(hover, step(3.5, vFocus)));
  gl_FragColor = vec4(applyFog(color, distance(vWorld, cameraPosition)), 1.0);
}`;

export const platformVertex = /* glsl */ `
attribute vec3 iPosition;
attribute vec3 iSize;
attribute float iLevel;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormal;
flat varying vec3 vSize;
flat varying float vLevel;
void main() {
  vec3 world = position * iSize + iPosition;
  vWorld = world;
  vLocal = position * iSize;
  vNormal = normal;
  vSize = iSize;
  vLevel = iLevel;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

export const platformFragment = /* glsl */ `
${FOG}
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormal;
flat varying vec3 vSize;
flat varying float vLevel;
void main() {
  vec3 low = vec3(0.007, 0.01, 0.026);
  vec3 high = vec3(0.032, 0.041, 0.09);
  vec3 color = mix(low, high, clamp((vLevel - 1.0) / 5.0, 0.0, 1.0));
  vec3 border = vec3(0.085, 0.14, 0.36);
  if (vNormal.y > 0.5) {
    vec2 toEdge = vSize.xz * 0.5 - abs(vLocal.xz);
    float edge = min(toEdge.x, toEdge.y);
    float line = fwidth(edge);
    float width = max(0.22, line);
    color = mix(color, border, 1.0 - smoothstep(width - line * 0.5, width + line * 0.5, edge));
    color += border * 0.1 * exp(-edge * 0.6);
  } else {
    color = mix(color * 0.6, border * 0.4, smoothstep(-1.6, 0.0, vLocal.y));
  }
  gl_FragColor = vec4(applyFog(color * mix(uDim, 1.0, 0.45), distance(vWorld, cameraPosition)), 1.0);
}`;

export const groundVertex = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

export const groundFragment = /* glsl */ `
${DITHER}
${FOG}
uniform float uCity;
varying vec3 vWorld;
void main() {
  // Light spilling out of the city.
  vec2 outside = max(abs(vWorld.xz) - uCity * 0.5, 0.0);
  float glow = exp(-length(outside) / (uCity * 0.16));
  vec3 color = vec3(0.003, 0.005, 0.014) + vec3(0.012, 0.017, 0.048) * glow;
  gl_FragColor = vec4(dither(applyFog(color, distance(vWorld, cameraPosition))), 1.0);
}`;

export const skyVertex = /* glsl */ `
varying vec3 vDirection;
void main() {
  vDirection = position;
  vec4 clip = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = clip.xyww; // always behind everything
}`;

export const skyFragment = /* glsl */ `
${DITHER}
uniform vec3 uHorizon;
uniform vec3 uZenith;
varying vec3 vDirection;
float random(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  vec3 direction = normalize(vDirection);
  float up = clamp(direction.y, 0.0, 1.0);
  vec3 color = mix(uHorizon, uZenith, 1.0 - pow(1.0 - up, 3.5));
  // Sparse stars, fading toward the haze.
  vec3 cell = direction * 170.0;
  float star = step(0.996, random(floor(cell))) * smoothstep(0.35, 0.05, length(fract(cell) - 0.5));
  color += vec3(0.75, 0.82, 1.0) * star * smoothstep(0.08, 0.45, up) * 0.6;
  gl_FragColor = vec4(dither(color), 1.0);
}`;

export const beaconVertex = /* glsl */ `
attribute vec3 iPosition;
attribute float iPhase;
uniform float uTime;
varying float vPulse;
varying float vMast;
varying vec3 vWorld;
void main() {
  vPulse = 0.45 + 0.55 * smoothstep(-0.2, 0.9, sin(uTime * 2.6 + iPhase));
  vMast = step(position.y, 1.2);
  // Grows with distance, so it stays a few pixels wide from anywhere.
  float scale = max(1.0, distance(iPosition, cameraPosition) * 0.0045);
  vec3 world = position * scale + iPosition;
  vWorld = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

export const beaconFragment = /* glsl */ `
${FOG}
varying float vPulse;
varying float vMast;
varying vec3 vWorld;
void main() {
  vec3 color = mix(vec3(3.4, 0.55, 0.12) * vPulse, vec3(0.12, 0.13, 0.17), vMast);
  gl_FragColor = vec4(applyFog(color * uDim, distance(vWorld, cameraPosition)), 1.0);
}`;
