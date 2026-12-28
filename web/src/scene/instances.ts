import { InstancedBufferAttribute, type InstancedBufferGeometry } from 'three';

/** Adds one value per instance, `size` numbers each. */
export function setInstances<T>(geometry: InstancedBufferGeometry, items: readonly T[], attributes: Record<string, (item: T, index: number) => number[]>): void {
  geometry.instanceCount = items.length;
  for (const [name, read] of Object.entries(attributes)) {
    const values = items.map(read);
    geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(values.flat()), values[0]?.length ?? 1));
  }
}
