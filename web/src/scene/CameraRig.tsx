import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Euler, MathUtils, type PerspectiveCamera, Spherical, Vector3 } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { frameCity } from '../city/framing.ts';
import type { CityLayout } from '../city/layout.ts';

export type CameraMode = 'orbit' | 'fly';
interface Props { layout: CityLayout; mode: CameraMode; onToggleFly: () => void }
interface Flight { from: Pose; to: Pose; elapsed: number; seconds: number }
interface Pose { target: Vector3; offset: Spherical }

const MOVES: Record<string, [x: number, y: number, z: number]> = {
  KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0],
};
/** Space the panel takes on the left. The city is centered in what remains. */
const PANEL = 346;
const isTyping = (event: KeyboardEvent) =>
  event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]') !== null;

/** Takes the focus out of the URL box, so that keys steer the camera again. */
const leaveInput = () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); };

/** Orbit and fly controls, the fly-in, and the F and R keys. */
export function CameraRig({ layout, mode, onToggleFly }: Props) {
  const camera = useThree((state) => state.camera) as PerspectiveCamera;
  const canvas = useThree((state) => state.gl.domElement);
  const size = useThree((state) => state.size);
  const covered = size.width > 900 ? PANEL : 0;
  const aspect = (size.width - covered) / size.height;
  const controls = useRef<OrbitControlsImpl>(null);
  const flight = useRef<Flight | null>(null);
  const pressed = useRef(new Set<string>());
  const velocity = useRef(new Vector3());
  const reach = Math.max(layout.width, 60);

  const home = useMemo((): Pose => {
    const view = frameCity(layout, camera.fov, aspect);
    const target = new Vector3(...view.target);
    return { target, offset: new Spherical().setFromVector3(new Vector3(...view.position).sub(target)) };
  }, [layout, camera, aspect]);
  const homeRef = useRef(home);
  homeRef.current = home;

  const apply = ({ target, offset }: Pose) => {
    camera.position.setFromSpherical(offset).add(target);
    camera.lookAt(target);
    controls.current?.target.copy(target);
  };

  // Shift the picture instead of the camera, so orbiting still turns around the city's center.
  useEffect(() => {
    camera.setViewOffset(size.width, size.height, -covered / 2, 0, size.width, size.height);
    return () => camera.clearViewOffset();
  }, [camera, size, covered]);

  // Fly in when a city opens. People who prefer less motion start at the end.
  useEffect(() => {
    leaveInput();
    camera.near = Math.max(0.5, reach / 400);
    camera.far = reach * 30;
    camera.updateProjectionMatrix();
    const to = homeRef.current;
    const from: Pose = {
      target: to.target.clone(),
      offset: new Spherical(to.offset.radius * 1.9, Math.max(0.35, to.offset.phi - 0.35), to.offset.theta - 0.9),
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) apply(to);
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

  useEffect(() => {
    const interrupt = () => { flight.current = null; };
    const onPointerDown = () => {
      interrupt();
      leaveInput();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'KeyR') {
        if (mode === 'fly') onToggleFly();
        const target = controls.current?.target.clone() ?? new Vector3();
        if (mode === 'fly') target.copy(camera.position).addScaledVector(camera.getWorldDirection(new Vector3()), reach * 0.3);
        const offset = new Spherical().setFromVector3(camera.position.clone().sub(target));
        // Turn the short way around.
        const to = homeRef.current;
        offset.theta = to.offset.theta + MathUtils.euclideanModulo(offset.theta - to.offset.theta + Math.PI, 2 * Math.PI) - Math.PI;
        flight.current = { from: { target, offset }, to, elapsed: 0, seconds: 0.9 };
        return;
      }
      interrupt();
      if (event.code === 'KeyF' && !event.repeat) onToggleFly();
      if (event.code in MOVES || event.code.startsWith('Shift')) pressed.current.add(event.code);
    };
    const onKeyUp = (event: KeyboardEvent) => { pressed.current.delete(event.code); };
    const release = () => pressed.current.clear();
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('wheel', interrupt, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    return () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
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

  const scratch = useMemo(() => ({ forward: new Vector3(), right: new Vector3(), wanted: new Vector3() }), []);
  useFrame((_, frameTime) => {
    const delta = Math.min(frameTime, 0.1);
    const now = flight.current;
    // Without damping the controls drop the momentum of an earlier drag, which would push the flight off course.
    if (controls.current) controls.current.enableDamping = now === null;
    if (now) {
      now.elapsed += delta;
      const t = Math.min(1, now.elapsed / now.seconds);
      const eased = 1 - (1 - t) ** 3;
      const [a, b] = [now.from.offset, now.to.offset];
      apply({
        target: now.from.target.clone().lerp(now.to.target, eased),
        offset: new Spherical(MathUtils.lerp(a.radius, b.radius, eased), MathUtils.lerp(a.phi, b.phi, eased), MathUtils.lerp(a.theta, b.theta, eased)),
      });
      if (t === 1) flight.current = null;
      return;
    }
    if (mode !== 'fly') return;
    const { forward, right, wanted } = scratch;
    camera.getWorldDirection(forward);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    wanted.set(0, 0, 0);
    for (const key of pressed.current) {
      const move = MOVES[key];
      if (move) wanted.addScaledVector(right, move[0]).addScaledVector(forward, move[2]).add(new Vector3(0, move[1], 0));
    }
    const fast = pressed.current.has('ShiftLeft') || pressed.current.has('ShiftRight');
    // Slower near the streets, faster high above the city.
    const speed = MathUtils.clamp(camera.position.y * 0.9, 18, reach * 0.6) * (fast ? 3 : 1);
    if (wanted.lengthSq() > 0) wanted.normalize().multiplyScalar(speed);
    velocity.current.lerp(wanted, 1 - Math.exp(-delta * 9));
    camera.position.addScaledVector(velocity.current, delta);
    const limit = reach * 2.5;
    camera.position.clamp(new Vector3(-limit, 3, -limit), new Vector3(limit, limit, limit));
  });

  return (
    <OrbitControls
      ref={controls} enabled={mode === 'orbit'} dampingFactor={0.09} zoomToCursor screenSpacePanning={false}
      maxPolarAngle={1.5} minDistance={8} maxDistance={reach * 4} zoomSpeed={0.9}
    />
  );
}
