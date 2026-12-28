import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Mesh, ShaderMaterial } from 'three';
import type { CityLayout } from '../city/layout.ts';
import type { Pedestrian } from '../city/people.ts';
import type { Atmosphere } from './atmosphere.ts';
import { setInstances } from './instances.ts';
import { boxes } from './parts.ts';
import { personFragment, personVertex } from './streetShaders.ts';

/** Legs, body and head of someone about half a unit tall. */
export const personShape = () => boxes('aPart', [
  { size: [0.06, 0.25, 0.07], at: [-0.045, 0, 0], value: [0] },
  { size: [0.06, 0.25, 0.07], at: [0.045, 0, 0], value: [1] },
  { size: [0.2, 0.25, 0.12], at: [0, 0.23, 0], value: [2], taper: 0.8 },
  { size: [0.1, 0.11, 0.1], at: [0, 0.5, 0], value: [3] },
]);

interface Props { people: readonly Pedestrian[]; layout: CityLayout; atmosphere: Atmosphere }

/** Pedestrians. They move in the vertex shader and disappear with distance. */
export function People({ people, layout, atmosphere }: Props) {
  const mesh = useMemo(() => {
    const geometry = personShape();
    setInstances(geometry, people, {
      iCenter: ({ building }) => { const b = layout.buildings[building]!; return [b.x, b.y, b.z]; },
      iHalf: (p) => [p.halfX, p.halfZ],
      iWalk: (p) => [p.start, p.speed, p.look],
    });
    const mesh = new Mesh(geometry, new ShaderMaterial({ vertexShader: personVertex, fragmentShader: personFragment, uniforms: { ...atmosphere } }));
    mesh.frustumCulled = false;
    return mesh;
  }, [people, layout, atmosphere]);
  useEffect(() => () => { mesh.geometry.dispose(); mesh.material.dispose(); }, [mesh]);
  // High above the city nobody can be seen, so do not even ask the GPU.
  useFrame(({ camera }) => { mesh.visible = people.length > 0 && camera.position.y < 100; });
  return <primitive object={mesh} />;
}
