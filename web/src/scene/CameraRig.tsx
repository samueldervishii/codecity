import { OrbitControls } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Euler, MathUtils, type PerspectiveCamera, Spherical, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { frameBuilding, frameCity, type View } from '../city/framing.ts';
import type { CityLayout } from '../city/layout.ts';
import { prefersLessMotion } from '../state/motion.ts';
import { useFrame } from './frame.ts';

export type CameraMode = 'orbit' | 'fly';
interface Props {
  layout: CityLayout; mode: CameraMode; onToggleFly: () => void;
  /** The panel on the left. */
  panelOpen: boolean;
  /** Index of the building to fly to, or -1. Its details cover the right side. */
  selected: number;
}
interface Flight { from: Pose; to: Pose; elapsed: number; seconds: number }
interface Pose { target: Vector3; offset: Spherical }

const MOVES: Record<string, [x: number, y: number, z: number]> = {
  KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0],
};
/** Pixels covered by the open panel on the left, the details on the right and the key hints at the bottom. */
const PANEL = 346;
const DETAILS = 396;
const HINTS = 64;
/** On narrow windows the details are a sheet at the bottom instead. The style sheet has the same numbers. */
const SHEET_BELOW = 1000;
const SHEET_HEIGHT = 0.45;
const isTyping = (event: KeyboardEvent) =>
  event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]') !== null;

/** Takes the focus out of the URL box, so that keys steer the camera again. */
const leaveInput = () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); };

/** Orbit and fly controls, the fly-in, and the F and R keys. */
export function CameraRig({ layout, mode, onToggleFly, panelOpen, selected }: Props) {
  const camera = useThree((state) => state.camera) as PerspectiveCamera;
  const canvas = useThree((state) => state.gl.domElement);
  const size = useThree((state) => state.size);
  const sheet = size.width < SHEET_BELOW;
  const left = panelOpen && size.width >= 700 ? PANEL : 0;
  const right = selected !== -1 && !sheet ? DETAILS : 0;
  const bottom = selected !== -1 && sheet ? size.height * SHEET_HEIGHT : HINTS;
  const controls = useRef<OrbitControlsImpl>(null);
  const flight = useRef<Flight | null>(null);
  const pressed = useRef(new Set<string>());
  const velocity = useRef(new Vector3());
  /** What the camera keeps in view when the window or a panel changes. null once the visitor has moved it. */
  const goal = useRef<'city' | 'building' | null>('city');
  const shown = useRef(-1);
  const shift = useRef({ x: (left - right) / 2, y: bottom / 2 });
  const reach = Math.max(layout.width, 60);

  /** Turns a framing function into a pose for the part of the window that no panel covers. */
  const poseFor = (frame: (fov: number, aspect: number) => View): Pose => {
    const height = Math.max(size.height - bottom, 100);
    const fov = MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(camera.fov / 2)) * (height / size.height)));
    const view = frame(fov, Math.max(size.width - left - right, 100) / height);
    const target = new Vector3(...view.target);
    return { target, offset: new Spherical().setFromVector3(new Vector3(...view.position).sub(target)) };
  };
  const cityPose = () => poseFor((fov, aspect) => frameCity(layout, fov, aspect));
  const buildingPose = () => poseFor((fov, aspect) => {
    const away = camera.position.clone().sub(controls.current?.target ?? new Vector3());
    return frameBuilding(layout.buildings, selected, fov, aspect, Math.atan2(away.x, away.z));
  });

  const fly = (to: Pose, seconds: number) => {
    const target = controls.current?.target.clone() ?? new Vector3();
    if (mode === 'fly') target.copy(camera.position).addScaledVector(camera.getWorldDirection(new Vector3()), reach * 0.3);
    const offset = new Spherical().setFromVector3(camera.position.clone().sub(target));
    // Turn the short way around.
    offset.theta = to.offset.theta + MathUtils.euclideanModulo(offset.theta - to.offset.theta + Math.PI, 2 * Math.PI) - Math.PI;
    if (prefersLessMotion()) {
      apply(to);
      flight.current = null;
    } else flight.current = { from: { target, offset }, to, elapsed: 0, seconds };
  };

  const apply = ({ target, offset }: Pose) => {
    camera.position.setFromSpherical(offset).add(target);
    camera.lookAt(target);
    controls.current?.target.copy(target);
  };

  // Fly to a building when it is selected. When the window or a panel changes, show the same thing again.
  useEffect(() => {
    const isNew = selected !== shown.current;
    shown.current = selected;
    if (isNew && selected !== -1) {
      goal.current = 'building';
      if (mode === 'fly') onToggleFly();
      fly(buildingPose(), 1.3);
      return;
    }
    if (isNew && goal.current === 'building') goal.current = null;
    if (goal.current) fly(goal.current === 'city' ? cityPose() : buildingPose(), 0.5);
  }, [layout, size, left, selected]);

  // Fly in when a city opens. People who prefer less motion start at the end.
  useEffect(() => {
    camera.far = reach * 30;
    camera.updateProjectionMatrix();
    if (selected !== -1) return; // a new canvas after a lost context: the effect above goes to the building
    leaveInput();
    goal.current = 'city';
    const to = cityPose();
    const from: Pose = {
      target: to.target.clone(),
      offset: new Spherical(to.offset.radius * 1.9, Math.max(0.35, to.offset.phi - 0.35), to.offset.theta - 0.9),
    };
    if (prefersLessMotion()) apply(to);
    else {
      apply(from);
      flight.current = { from, to, elapsed: 0, seconds: 2.4 };
    }
  }, [layout]);

  // Leaving fly mode: orbit around the point on the ground we were looking at.
  useEffect(() => {
    pressed.current.clear();
    velocity.current.set(0, 0, 0);
    if (mode !== 'orbit' || flight.current) return;
    const forward = camera.getWorldDirection(new Vector3());
    const distance = forward.y < -0.05 ? camera.position.y / -forward.y : reach * 0.4;
    controls.current?.target.copy(camera.position).addScaledVector(forward, MathUtils.clamp(distance, 10, reach));
  }, [mode]);

  const flyHome = useRef(() => {});
  flyHome.current = () => fly(cityPose(), 0.9);
  useEffect(() => {
    const interrupt = () => {
      flight.current = null;
      goal.current = null;
    };
    const onPointerDown = () => {
      if (flight.current) interrupt();
      leaveInput();
    };
    // Pressing alone may be a click on a building, which leaves the view as it is.
    const onPointerMove = (event: PointerEvent) => { if (event.buttons) goal.current = null; };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'KeyR') {
        if (mode === 'fly') onToggleFly();
        goal.current = 'city';
        flyHome.current();
        return;
      }
      if (event.code === 'KeyF' || event.code in MOVES) interrupt();
      if (event.code === 'KeyF' && !event.repeat) onToggleFly();
      if (event.code in MOVES || event.code.startsWith('Shift')) pressed.current.add(event.code);
    };
    const onKeyUp = (event: KeyboardEvent) => { pressed.current.delete(event.code); };
    const release = () => pressed.current.clear();
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('wheel', interrupt, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('wheel', interrupt);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
    };
  }, [mode, canvas, onToggleFly, camera, reach]);

  // Fly mode looks around by dragging, so the pointer stays free for hovering.
  useEffect(() => {
    if (mode !== 'fly') return;
    const angles = new Euler(0, 0, 0, 'YXZ');
    const onMove = (event: PointerEvent) => {
      if (event.buttons === 0) return;
      angles.setFromQuaternion(camera.quaternion);
      angles.y -= event.movementX * 0.0032;
      angles.x = MathUtils.clamp(angles.x - event.movementY * 0.0032, -1.5, 1.5);
      angles.z = 0;
      camera.quaternion.setFromEuler(angles);
    };
    const onDown = (event: PointerEvent) => canvas.setPointerCapture(event.pointerId);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
    };
  }, [mode, camera, canvas]);

  const scratch = useMemo(() => ({ forward: new Vector3(), aside: new Vector3(), wanted: new Vector3() }), []);
  useFrame((_, frameTime) => {
    const delta = Math.min(frameTime, 0.1);
    // Shift the picture rather than the camera, so orbiting still turns around the city's center.
    const settle = prefersLessMotion() ? 1 : Math.min(1, delta * 8);
    shift.current.x += ((left - right) / 2 - shift.current.x) * settle;
    shift.current.y += (bottom / 2 - shift.current.y) * settle;
    camera.setViewOffset(size.width, size.height, -shift.current.x, shift.current.y, size.width, size.height);
    // Down in the streets things come close; high above, a farther near plane keeps depth precise.
    camera.near = MathUtils.clamp((camera.position.y - layout.height) * 0.4, 0.25, reach / 80);
    camera.updateProjectionMatrix();

    const now = flight.current;
    // Without damping the controls drop the momentum of an earlier drag, which would push the flight off course.
    if (controls.current) controls.current.enableDamping = now === null;
    if (now) {
      now.elapsed += delta;
      const t = Math.min(1, now.elapsed / now.seconds);
      const eased = t * t * (3 - 2 * t) * 0.35 + (1 - (1 - t) ** 3) * 0.65;
      const [a, b] = [now.from.offset, now.to.offset];
      apply({
        target: now.from.target.clone().lerp(now.to.target, eased),
        offset: new Spherical(MathUtils.lerp(a.radius, b.radius, eased), MathUtils.lerp(a.phi, b.phi, eased), MathUtils.lerp(a.theta, b.theta, eased)),
      });
      if (t === 1) flight.current = null;
      return;
    }
    if (mode !== 'fly') return;
    const { forward, aside, wanted } = scratch;
    camera.getWorldDirection(forward);
    aside.set(1, 0, 0).applyQuaternion(camera.quaternion);
    wanted.set(0, 0, 0);
    for (const key of pressed.current) {
      const move = MOVES[key];
      if (move) wanted.addScaledVector(aside, move[0]).addScaledVector(forward, move[2]).add(new Vector3(0, move[1], 0));
    }
    const fast = pressed.current.has('ShiftLeft') || pressed.current.has('ShiftRight');
    // Slower near the streets, faster high above the city.
    const speed = MathUtils.clamp(camera.position.y * 0.9, 9, reach * 0.6) * (fast ? 3 : 1);
    if (wanted.lengthSq() > 0) wanted.normalize().multiplyScalar(speed);
    velocity.current.lerp(wanted, 1 - Math.exp(-delta * 9));
    camera.position.addScaledVector(velocity.current, delta);
    const limit = reach * 2.5;
    camera.position.clamp(new Vector3(-limit, 2.2, -limit), new Vector3(limit, limit, limit));
  });

  return (
    <OrbitControls
      ref={controls} enabled={mode === 'orbit'} dampingFactor={0.09} zoomToCursor screenSpacePanning={false}
      maxPolarAngle={1.5} minDistance={5} maxDistance={reach * 4} zoomSpeed={0.9}
    />
  );
}
