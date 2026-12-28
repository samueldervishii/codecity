import { DITHER, FOG } from './shaders.ts';

export const roadVertex = /* glsl */ `
attribute vec2 aRoad; // across the road from its center line, and along it, in world units
attribute vec3 aInfo; // surface, half width, load 0..1
varying vec2 vRoad;
varying vec3 vWorld;
flat varying vec3 vInfo;
void main() {
  vRoad = aRoad;
  vInfo = aInfo;
  vWorld = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;

export const roadFragment = /* glsl */ `
${DITHER}
${FOG}
varying vec2 vRoad;
varying vec3 vWorld;
flat varying vec3 vInfo;

/** Painted line that fades instead of flickering once it is thinner than a pixel. */
float paint(float away, float halfWidth) {
  float pixel = max(fwidth(away), 0.0001);
  return smoothstep(halfWidth + pixel, halfWidth - pixel * 0.5, away) * min(1.0, halfWidth * 2.0 / pixel);
}

void main() {
  float surface = vInfo.x;
  float across = abs(vRoad.x);
  float dist = distance(vWorld, cameraPosition);
  vec3 color;
  if (surface < 0.5) { // pavement
    color = vec3(0.034, 0.04, 0.062);
    float joints = paint(abs(fract(vRoad.y / 0.7) - 0.5) * 0.7, 0.012);
    color *= 1.0 - 0.35 * joints;
    color += vec3(0.03, 0.036, 0.055) * paint(abs(across - vInfo.y), 0.035); // curb
  } else if (surface < 3.5) {
    color = vec3(0.0085, 0.0095, 0.0145);
    // Busy roads carry a faint warm glow.
    color += vec3(1.0, 0.5, 0.17) * 0.075 * vInfo.z * exp(-across * across / (vInfo.y * vInfo.y) * 1.4);
    if (surface < 1.5 || surface > 2.5) {
      float dash = smoothstep(0.02, 0.06, 0.25 - abs(fract(vRoad.y / 1.8) - 0.5));
      color += vec3(0.24, 0.25, 0.27) * paint(across, 0.03) * dash;
      color += vec3(0.085, 0.09, 0.105) * paint(abs(across - vInfo.y + 0.09), 0.022);
    }
  } else if (surface < 4.5) color = vec3(0.012, 0.016, 0.036); // side of a ramp
  else { // zebra crossing, or the line where cars stop
    float stripe = surface > 5.5 ? 1.0 : paint(abs(fract(vRoad.x / 0.34) - 0.5) * 0.34, 0.08);
    color = mix(vec3(0.0085, 0.0095, 0.0145), vec3(0.2, 0.21, 0.23), stripe);
  }

  gl_FragColor = vec4(dither(applyFog(color * uDim, dist)), 1.0);
}`;

/** The pool of light under a lamp. */
export const poolVertex = /* glsl */ `
attribute vec3 iPosition;
attribute vec2 iFacing;
varying vec2 vPool;
varying vec3 vWorld;
void main() {
  vPool = position.xz;
  vWorld = iPosition + position * 2.4 + vec3(iFacing.x, 0.0, iFacing.y) * 0.4;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const poolFragment = /* glsl */ `
${FOG}
varying vec2 vPool;
varying vec3 vWorld;
void main() {
  float away = dot(vPool, vPool);
  float light = max(0.0, exp(-away * 3.2) - 0.041) * 0.2;
  // What the haze lets through; the haze itself is already in the picture.
  vec3 lit = applyFog(vec3(1.0, 0.66, 0.32) * light, distance(vWorld, cameraPosition)) - applyFog(vec3(0.0), distance(vWorld, cameraPosition));
  gl_FragColor = vec4(lit * uDim, 1.0);
}`;

/** Lamps, doors: small fixed things placed and turned per instance. */
export const propVertex = /* glsl */ `
attribute vec3 aGlow; // light given off; negative means unlit surface
attribute vec3 iPosition;
attribute vec2 iFacing;
attribute float iLit;
uniform float uReach; // beyond this distance it is too small to matter
varying vec3 vColor;
varying vec3 vWorld;
void main() {
  // -z of the model points along iFacing.
  vec3 turned = vec3(-position.x * iFacing.y - position.z * iFacing.x, position.y, position.x * iFacing.x - position.z * iFacing.y);
  vWorld = turned + iPosition;
  vColor = aGlow.x < 0.0 ? vec3(0.03, 0.035, 0.05) : mix(vec3(0.05, 0.055, 0.07), aGlow, iLit);
  gl_Position = distance(iPosition, cameraPosition) > uReach
    ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const propFragment = /* glsl */ `
${FOG}
varying vec3 vColor;
varying vec3 vWorld;
void main() {
  gl_FragColor = vec4(applyFog(vColor * uDim, distance(vWorld, cameraPosition)), 1.0);
}`;

export const signalVertex = /* glsl */ `
attribute float aLamp; // 0 green, 1 yellow, 2 red; negative for the pole
attribute vec3 iPosition;
attribute vec2 iFacing;
attribute float iLight;
varying vec3 vColor;
varying vec3 vWorld;
void main() {
  vec3 turned = vec3(-position.x * iFacing.y - position.z * iFacing.x, position.y, position.x * iFacing.x - position.z * iFacing.y);
  vWorld = turned + iPosition;
  float away = distance(iPosition, cameraPosition);
  vec3 lamp = aLamp < 0.5 ? vec3(0.1, 1.9, 0.75) : aLamp < 1.5 ? vec3(2.0, 1.25, 0.12) : vec3(2.2, 0.1, 0.07);
  // Bright up close, a faint dot from afar.
  vColor = aLamp < -0.5 ? vec3(0.03, 0.035, 0.05) : lamp * (abs(aLamp - iLight) < 0.5 ? mix(1.25, 0.3, smoothstep(25.0, 150.0, away)) : 0.035);
  gl_Position = away > 220.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const signalFragment = /* glsl */ `
${FOG}
varying vec3 vColor;
varying vec3 vWorld;
void main() { gl_FragColor = vec4(applyFog(vColor * mix(uDim, 1.0, 0.35), distance(vWorld, cameraPosition)), 1.0); }`;

const CAR = /* glsl */ `
attribute vec4 iPlace; // position, and how present the car is
attribute vec3 iDirection;
attribute vec3 iColor;
/** The model drives toward -z. */
vec3 placeCar(vec3 p) {
  vec3 forward = normalize(iDirection);
  vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  // From far away cars grow a little, to stay visible as dots of light.
  float scale = iPlace.w * clamp(distance(iPlace.xyz, cameraPosition) * 0.0065, 1.0, 2.7);
  return iPlace.xyz + (right * p.x + cross(right, forward) * p.y - forward * p.z) * scale;
}`;

export const carVertex = /* glsl */ `
${CAR}
attribute float aPart;
varying vec3 vColor;
varying vec3 vWorld;
void main() {
  vWorld = placeCar(position);
  float shade = 0.55 + 0.45 * normal.y + 0.12 * abs(normal.x);
  float away = distance(iPlace.xyz, cameraPosition);
  float far = smoothstep(60.0, 320.0, away);
  // Lamps shrink below a pixel with distance. Brighter ones still leave a glint and some bloom.
  float lamps = 1.0 + 5.0 * smoothstep(40.0, 200.0, away);
  vColor = aPart < 0.5 ? iColor * mix(0.8, 1.5, far) * shade
    : aPart < 1.5 ? mix(vec3(0.02, 0.03, 0.05), iColor, 0.12)
    : aPart < 2.5 ? vec3(1.9, 1.75, 1.4) * lamps
    : aPart < 3.5 ? vec3(1.9, 0.07, 0.04) * lamps
    : vec3(0.008);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const carFragment = /* glsl */ `
${FOG}
varying vec3 vColor;
varying vec3 vWorld;
void main() { gl_FragColor = vec4(applyFog(vColor, distance(vWorld, cameraPosition)), 1.0); }`;

export const beamVertex = /* glsl */ `
${CAR}
varying vec2 vBeam;
varying float vStrength;
void main() {
  vBeam = uv;
  vec3 world = placeCar(position);
  vStrength = iPlace.w * exp(-distance(world, cameraPosition) / 260.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

export const beamFragment = /* glsl */ `
varying vec2 vBeam;
varying float vStrength;
void main() {
  float side = abs(vBeam.x - 0.5) * 2.0;
  float light = (1.0 - vBeam.y) * (1.0 - vBeam.y) * smoothstep(1.0, 0.2, side);
  gl_FragColor = vec4(vec3(1.0, 0.92, 0.74) * light * 0.3 * vStrength, 1.0);
}`;

const PERSON = /* glsl */ `
attribute float aPart; // 0 and 1 legs, 2 body, 3 head
uniform float uTime;
varying vec3 vColor;
varying vec3 vWorld;

/** Draws a person. pace is 0 for someone standing; look, 0 to 1, picks size and clothes. */
void drawPerson(vec3 foot, vec2 heading, float pace, float look) {
  float dist = distance(foot, cameraPosition);
  if (dist > 85.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // only visible up close
  float size = (0.88 + 0.24 * look) * (1.0 - smoothstep(60.0, 85.0, dist));

  float stride = pace > 0.0 ? sin(uTime * pace * 13.0 + look * 40.0) : 0.0;
  vec3 p = position;
  if (aPart < 1.5) p.z += (aPart < 0.5 ? 1.0 : -1.0) * stride * 0.09 * (1.0 - smoothstep(0.0, 0.24, p.y));
  p.y += abs(stride) * 0.012;
  p *= size;
  vWorld = foot + vec3(-p.x * heading.y - p.z * heading.x, p.y, p.x * heading.x - p.z * heading.y);

  float hue = fract(look * 7.31);
  vec3 coat = hue < 0.2 ? vec3(0.62, 0.16, 0.14) : hue < 0.4 ? vec3(0.16, 0.3, 0.58) : hue < 0.6 ? vec3(0.62, 0.52, 0.34)
    : hue < 0.8 ? vec3(0.2, 0.42, 0.34) : vec3(0.5, 0.5, 0.55);
  vec3 skin = mix(vec3(0.3, 0.17, 0.1), vec3(0.75, 0.53, 0.4), fract(look * 3.77));
  vec3 base = aPart < 1.5 ? vec3(0.07, 0.08, 0.13) : aPart < 2.5 ? coat : skin;
  vColor = base * (0.62 + 0.3 * normal.y + 0.12 * normal.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export const personVertex = /* glsl */ `
${PERSON}
attribute vec3 iCenter;
attribute vec2 iHalf;
attribute vec3 iWalk; // start, speed, look
void main() {
  // Walk around the building's pavement. Everything follows from the time, so nothing is sent per frame.
  float around = 4.0 * (iHalf.x + iHalf.y);
  float s = mod(iWalk.x * around + uTime * iWalk.y, around);
  vec2 side = iHalf * 2.0;
  vec2 at;
  vec2 heading;
  if (s < side.x) { at = vec2(-iHalf.x + s, iHalf.y); heading = vec2(1.0, 0.0); }
  else if (s < side.x + side.y) { at = vec2(iHalf.x, iHalf.y - (s - side.x)); heading = vec2(0.0, -1.0); }
  else if (s < 2.0 * side.x + side.y) { at = vec2(iHalf.x - (s - side.x - side.y), -iHalf.y); heading = vec2(-1.0, 0.0); }
  else { at = vec2(-iHalf.x, -iHalf.y + (s - 2.0 * side.x - side.y)); heading = vec2(0.0, 1.0); }
  drawPerson(iCenter + vec3(at.x, 0.0, at.y), heading * sign(iWalk.y), abs(iWalk.y), iWalk.z);
}`;

export const walkerVertex = /* glsl */ `
${PERSON}
attribute vec3 iPlace;
attribute vec3 iFacing; // direction, and 1 while walking
attribute float iLook;
void main() { drawPerson(iPlace, iFacing.xy, iFacing.z * 0.8, iLook); }`;

export const personFragment = /* glsl */ `
${FOG}
varying vec3 vColor;
varying vec3 vWorld;
void main() { gl_FragColor = vec4(applyFog(vColor * mix(uDim, 1.0, 0.25), distance(vWorld, cameraPosition)), 1.0); }`;

export const routeVertex = /* glsl */ `
attribute vec2 aSide;
attribute vec3 aRoute; // distance along, 1 for outgoing, 1 for dashed
varying float vAlong;
flat varying vec2 vKind;
varying vec3 vWorld;
void main() {
  // Never thinner than a few pixels, so routes can be followed from anywhere.
  float width = max(0.19, distance(position, cameraPosition) * 0.0011);
  vec3 world = position + vec3(aSide.x, 0.0, aSide.y) * width;
  vAlong = aRoute.x;
  vKind = aRoute.yz;
  vWorld = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

export const routeFragment = /* glsl */ `
${FOG}
uniform vec3 uIncoming;
uniform vec3 uOutgoing;
uniform float uTime;
uniform float uPeriod; // length of a dash and its gap
uniform float uStrength;
varying float vAlong;
flat varying vec2 vKind;
varying vec3 vWorld;
void main() {
  if (vKind.y > 0.5 && fract(vAlong / uPeriod) > 0.5) discard;
  vec3 color = vKind.x > 0.5 ? uOutgoing : uIncoming;
  // Pulses run in the direction of the dependency.
  float pulse = pow(1.0 - fract(vAlong / (uPeriod * 7.0) - uTime * 0.55), 5.0);
  color *= 0.72 + 0.75 * pulse;
  gl_FragColor = vec4(applyFog(color, distance(vWorld, cameraPosition) * 0.6) * uStrength, 1.0);
}`;
