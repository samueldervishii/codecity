import { useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, Color, CustomBlending, DoubleSide, GreaterDepth, MaxEquation, Mesh, OneFactor, ShaderMaterial } from 'three';
import type { Focus, Trip } from '../city/traffic.ts';
import type { Atmosphere } from './atmosphere.ts';
import { useFrame } from './frame.ts';
import { routeFragment, routeVertex } from './streetShaders.ts';
import { INCOMING, OUTGOING } from './theme.ts';

/** Brightness of a route behind a building. */
const HIDDEN = 0.05;

/** The ways to and from the selected building. */
export function Routes({ focus, atmosphere }: { focus: Focus; atmosphere: Atmosphere }) {
  const period = useMemo(() => ({ value: 1 }), []);
  const meshes = useMemo(() => {
    const position: number[] = [];
    const side: number[] = [];
    const route: number[] = [];
    const index: number[] = [];
    const add = (trip: Trip, outgoing: boolean, dashed: boolean) => {
      const { points, at } = trip.path;
      const first = position.length / 3;
      for (let i = 0; i < at.length; i++) {
        const [before, after] = [Math.max(0, i - 1) * 3, Math.min(at.length - 1, i + 1) * 3];
        const [dx, dz] = [points[after]! - points[before]!, points[after + 2]! - points[before + 2]!];
        const length = Math.hypot(dx, dz) || 1;
        for (const s of [-1, 1]) {
          position.push(points[i * 3]!, points[i * 3 + 1]! + 0.02, points[i * 3 + 2]!);
          side.push((-dz / length) * s, (dx / length) * s);
          route.push(at[i]!, outgoing ? 1 : 0, dashed ? 1 : 0);
        }
        if (i > 0) index.push(...[-2, -1, 0, -1, 1, 0].map((k) => first + i * 2 + k));
      }
    };
    // Dashed ones first: where a confirmed route shares the road, it stays solid.
    for (const dashed of [true, false]) {
      for (const [trips, outgoing] of [[focus.incoming, false], [focus.outgoing, true]] as const) {
        for (const trip of trips) if ((trip.edge.status === 'INFERRED') === dashed) add(trip, outgoing, dashed);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    geometry.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 2));
    geometry.setAttribute('aRoute', new BufferAttribute(new Float32Array(route), 3));
    geometry.setIndex(index);
    const material = (strength: number) => new ShaderMaterial({
      vertexShader: routeVertex, fragmentShader: routeFragment, side: DoubleSide, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -10,
      uniforms: {
        ...atmosphere, uPeriod: period, uStrength: { value: strength }, uIncoming: { value: new Color(INCOMING) }, uOutgoing: { value: new Color(OUTGOING) },
      },
    });
    const open = new Mesh(geometry, material(1));
    open.renderOrder = 0.7; // on top of the asphalt
    // Stretches behind buildings are barely there, or they would seem to run over the roofs. Taking the brighter color keeps shared roads from adding up.
    const hidden = new Mesh(geometry, material(HIDDEN));
    Object.assign(hidden.material, {
      transparent: true, depthFunc: GreaterDepth, blending: CustomBlending, blendEquation: MaxEquation, blendSrc: OneFactor, blendDst: OneFactor,
    });
    hidden.renderOrder = 1;
    open.frustumCulled = hidden.frustumCulled = false;
    return [open, hidden];
  }, [focus, atmosphere, period]);
  useEffect(() => () => meshes.forEach((mesh) => { mesh.geometry.dispose(); mesh.material.dispose(); }), [meshes]);
  const camera = useThree((state) => state.camera);
  useFrame(() => { period.value = Math.max(1.4, camera.position.y * 0.028); });
  return meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />);
}
