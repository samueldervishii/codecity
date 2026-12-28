import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { DynamicDrawUsage, InstancedBufferAttribute, Mesh, ShaderMaterial } from 'three';
import type { StreetPlan } from '../city/lanes.ts';
import { lightAt, signalOf } from '../city/signals.ts';
import type { Atmosphere } from './atmosphere.ts';
import { setInstances } from './instances.ts';
import { boxes } from './parts.ts';
import { signalFragment, signalVertex } from './streetShaders.ts';

interface Props { streets: StreetPlan; /** Time of the traffic. */ clock: { time: number }; atmosphere: Atmosphere }

const LAMP = { green: 0, yellow: 1, red: 2 } as const;

/** One pole for each road into a crossing with lights. */
export function TrafficLights({ streets, clock, atmosphere }: Props) {
  const { mesh, state, poles } = useMemo(() => {
    const poles = streets.crossings.flatMap((crossing, i) => {
      if (!crossing.lit) return [];
      const signal = signalOf(crossing, i);
      const node = streets.network.nodes[crossing.nodes[0]!]!;
      return crossing.arms.map((arm) => ({ arm, signal, node }));
    });
    const geometry = boxes('aLamp', [
      { size: [0.05, 1.4, 0.05], at: [0, 0, 0], value: [-1] },
      { size: [0.19, 0.52, 0.13], at: [0, 1.3, 0], value: [-1] },
      ...([0, 1, 2] as const).map((lamp) => ({ size: [0.115, 0.115, 0.05] as [number, number, number], at: [0, 1.345 + lamp * 0.155, -0.075] as [number, number, number], value: [lamp] })),
    ]);
    setInstances(geometry, poles, {
      // Right of the arriving cars, next to the line where they stop.
      iPosition: ({ arm, node }) => {
        const [along, across] = [arm.meets + 0.74, arm.half + 0.2];
        return [node.x + arm.dx * along + arm.dz * across, node.y, node.z + arm.dz * along - arm.dx * across];
      },
      iFacing: ({ arm }) => [arm.dx, arm.dz],
    });
    const state = new InstancedBufferAttribute(new Float32Array(poles.length).fill(-1), 1).setUsage(DynamicDrawUsage);
    geometry.setAttribute('iLight', state);
    const mesh = new Mesh(geometry, new ShaderMaterial({ vertexShader: signalVertex, fragmentShader: signalFragment, uniforms: { ...atmosphere } }));
    mesh.frustumCulled = false;
    return { mesh, state, poles };
  }, [streets, atmosphere]);
  useEffect(() => () => { mesh.geometry.dispose(); mesh.material.dispose(); }, [mesh]);
  useFrame(() => {
    poles.forEach(({ arm, signal }, i) => {
      const lamp = LAMP[lightAt(signal, Math.abs(arm.dx) > 0.5, clock.time).light];
      if (state.array[i] === lamp) return;
      state.array[i] = lamp;
      state.needsUpdate = true;
    });
  });
  return poles.length > 0 && <primitive object={mesh} />;
}
