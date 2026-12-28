import { BoxGeometry, BufferAttribute, type BufferGeometry, InstancedBufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A box standing on `y`, with a value repeated on all its vertices. */
export interface Part { size: [number, number, number]; at: [number, number, number]; value: number[]; /** Narrower at the top. */ taper?: number }

/** Merges boxes into one geometry to be instanced. `name` holds each box's value. */
export function boxes(name: string, parts: Part[]): InstancedBufferGeometry {
  const merged = mergeGeometries(parts.map(({ size, at, value, taper }) => {
    const box: BufferGeometry = new BoxGeometry(...size).translate(0, size[1] / 2, 0);
    const position = box.attributes.position!;
    if (taper !== undefined) {
      for (let i = 0; i < position.count; i++) {
        if (position.getY(i) > size[1] / 2) position.setXYZ(i, position.getX(i) * taper, position.getY(i), position.getZ(i) * taper);
      }
    }
    box.translate(...at);
    box.setAttribute(name, new BufferAttribute(new Float32Array(Array.from({ length: position.count }, () => value).flat()), value.length));
    box.deleteAttribute('uv');
    return box;
  }));
  const geometry = new InstancedBufferGeometry();
  geometry.index = merged.index;
  for (const [key, attribute] of Object.entries(merged.attributes)) geometry.setAttribute(key, attribute);
  return geometry;
}
