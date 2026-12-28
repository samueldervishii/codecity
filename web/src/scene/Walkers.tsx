import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { DynamicDrawUsage, InstancedBufferAttribute, Mesh, ShaderMaterial } from 'three';
import type { Traffic } from '../city/driving.ts';
import { Walkers } from '../city/walkers.ts';
import type { Atmosphere } from './atmosphere.ts';
import { setInstances } from './instances.ts';
import { personShape } from './People.tsx';
import { personFragment, walkerVertex } from './streetShaders.ts';

/** People at the crossings with lights. Unlike the ones around buildings they have to watch the traffic, so they move here and not in the shader. */
export function CrossingPeople({ traffic, atmosphere }: { traffic: Traffic; atmosphere: Atmosphere }) {
  const { walkers, mesh, place, facing } = useMemo(() => {
    const walkers = new Walkers(traffic);
    const geometry = personShape();
    setInstances(geometry, walkers.walkers, { iLook: (w) => [w.look] });
    const place = new InstancedBufferAttribute(new Float32Array(walkers.count * 3), 3).setUsage(DynamicDrawUsage);
    const facing = new InstancedBufferAttribute(new Float32Array(walkers.count * 3), 3).setUsage(DynamicDrawUsage);
    geometry.setAttribute('iPlace', place).setAttribute('iFacing', facing);
    const mesh = new Mesh(geometry, new ShaderMaterial({ vertexShader: walkerVertex, fragmentShader: personFragment, uniforms: { ...atmosphere } }));
    mesh.frustumCulled = false;
    return { walkers, mesh, place, facing };
  }, [traffic, atmosphere]);
  useEffect(() => () => { mesh.geometry.dispose(); mesh.material.dispose(); }, [mesh]);
  const spot = useMemo(() => new Float32Array(6), []);
  useFrame(({ camera }, frameTime) => {
    walkers.step(Math.min(frameTime, 0.05), camera.position);
    mesh.visible = camera.position.y < 100;
    if (!mesh.visible) return;
    for (let i = 0; i < walkers.count; i++) {
      walkers.locate(i, spot);
      place.array.set(spot.subarray(0, 3), i * 3);
      facing.array.set(spot.subarray(3, 6), i * 3);
    }
    place.needsUpdate = facing.needsUpdate = true;
  });
  return walkers.count > 0 && <primitive object={mesh} />;
}
