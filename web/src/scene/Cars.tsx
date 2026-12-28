import type { CityGraph } from '@codeverse/shared';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { AdditiveBlending, BufferAttribute, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';
import type { CityLayout } from '../city/layout.ts';
import type { Traffic } from '../city/driving.ts';
import type { Atmosphere } from './atmosphere.ts';
import { boxes } from './parts.ts';
import { beamFragment, beamVertex, carFragment, carVertex } from './streetShaders.ts';

interface Props { traffic: Traffic; /** Keeps the time when the traffic is replaced. */ clock: { time: number }; layout: CityLayout; languages: CityGraph['languages']; atmosphere: Atmosphere }

/** Cars, each on the way from an importing file to the file it imports. */
export function Cars({ traffic, clock, layout, languages, atmosphere }: Props) {
  const { meshes, place, direction } = useMemo(() => {
    const colors = new Map(languages.map((l) => [l.id, new Color(l.color)]));
    const place = new InstancedBufferAttribute(new Float32Array(traffic.count * 4), 4).setUsage(DynamicDrawUsage);
    const direction = new InstancedBufferAttribute(new Float32Array(traffic.count * 3), 3).setUsage(DynamicDrawUsage);
    const color = new InstancedBufferAttribute(new Float32Array(traffic.count * 3), 3);
    for (let i = 0; i < traffic.count; i++) {
      colors.get(layout.buildings[traffic.trips[traffic.trip[i]!]!.source]!.language)?.toArray(color.array, i * 3);
    }

    const car = boxes('aPart', [
      { size: [0.5, 0.1, 1.04], at: [0, 0.05, 0], value: [4] },
      { size: [0.52, 0.2, 1.14], at: [0, 0.13, 0], value: [0] },
      { size: [0.44, 0.18, 0.56], at: [0, 0.33, 0.06], value: [1], taper: 0.78 },
      { size: [0.34, 0.03, 0.4], at: [0, 0.5, 0.06], value: [0] },
      ...[-0.17, 0.17].flatMap((x) => [
        { size: [0.13, 0.08, 0.04] as [number, number, number], at: [x, 0.19, -0.57] as [number, number, number], value: [2] },
        { size: [0.14, 0.07, 0.04] as [number, number, number], at: [x, 0.2, 0.57] as [number, number, number], value: [3] },
      ]),
    ]);
    // Light on the road ahead. It widens with distance from the car.
    const beam = new InstancedBufferGeometry();
    beam.setAttribute('position', new BufferAttribute(new Float32Array([-0.2, 0.05, -0.6, 0.2, 0.05, -0.6, 0.62, 0.05, -3.4, -0.62, 0.05, -3.4]), 3));
    beam.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    beam.setIndex([0, 1, 2, 0, 2, 3]);
    for (const geometry of [car, beam]) {
      geometry.instanceCount = traffic.count;
      geometry.setAttribute('iPlace', place).setAttribute('iDirection', direction).setAttribute('iColor', color);
    }
    const body = new Mesh(car, new ShaderMaterial({ vertexShader: carVertex, fragmentShader: carFragment, uniforms: { ...atmosphere } }));
    const light = new Mesh(beam, new ShaderMaterial({
      vertexShader: beamVertex, fragmentShader: beamFragment, blending: AdditiveBlending, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    }));
    const meshes = [body, light];
    for (const mesh of meshes) mesh.frustumCulled = false;
    return { meshes, place, direction };
  }, [traffic, layout, languages, atmosphere]);
  useEffect(() => () => meshes.forEach((mesh) => { mesh.geometry.dispose(); mesh.material.dispose(); }), [meshes]);

  const spot = useMemo(() => new Float32Array(7), []);
  useFrame(({ camera }, frameTime) => {
    const delta = Math.min(frameTime, 0.05);
    traffic.step(delta, camera.position);
    clock.time = traffic.time;
    const [at, facing] = [place.array, direction.array];
    const turn = Math.min(1, delta * 12);
    for (let i = 0; i < traffic.count; i++) {
      traffic.locate(i, spot);
      const present = spot[6]!;
      // Turn smoothly, except when the car has just set off again from the start.
      const jump = at[i * 4 + 3] === 0 || Math.abs(at[i * 4]! - spot[0]!) + Math.abs(at[i * 4 + 2]! - spot[2]!) > 3;
      for (let k = 0; k < 3; k++) {
        at[i * 4 + k] = spot[k]!;
        facing[i * 3 + k]! += (spot[3 + k]! - facing[i * 3 + k]!) * (jump ? 1 : turn);
      }
      at[i * 4 + 3] = present;
    }
    place.needsUpdate = true;
    direction.needsUpdate = true;
  });
  return traffic.count > 0 && meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />);
}
