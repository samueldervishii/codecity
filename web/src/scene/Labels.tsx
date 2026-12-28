import { useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo } from 'react';
import { Vector3 } from 'three';
import { type Box, chooseLabels, type LabelCandidate } from '../city/labels.ts';
import type { CityLayout, District } from '../city/layout.ts';
import { useFrame } from './frame.ts';

interface Props {
  layout: CityLayout;
  /** Element that covers the canvas. Labels are HTML, so bloom and fog never touch them. */
  container: RefObject<HTMLDivElement | null>;
}

/** District names. Which ones are shown depends on how large each district is on screen. */
export function Labels({ layout, container }: Props) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);

  const labels = useMemo(() => {
    const measure = document.createElement('canvas').getContext('2d')!;
    // The city itself is named in the panel.
    return layout.districts.filter((d) => d.level > 1).map((district) => {
      const main = district.level === 2;
      measure.font = `600 ${main ? 15 : 12.5}px system-ui, sans-serif`;
      return { district, main, width: measure.measureText(district.name).width + 18, height: main ? 26 : 22, element: null as HTMLSpanElement | null, x: 0, y: 0 };
    });
  }, [layout]);
  const shown = useMemo(() => ({ ids: new Set<string>() }), [layout]);

  useEffect(() => () => labels.forEach((label) => { label.element?.remove(); label.element = null; }), [labels]);

  const point = useMemo(() => new Vector3(), []);
  useFrame(() => {
    const parent = container.current;
    if (!parent) return;
    const candidates: LabelCandidate[] = [];
    for (const label of labels) {
      const span = project(label.district);
      if (!span) continue;
      label.x = span.x;
      label.y = span.y;
      candidates.push({ id: label.district.id, main: label.main, width: label.width, height: label.height, ...span });
    }
    const reserved = [...document.querySelectorAll('[data-covers-city]')].map((e): Box => e.getBoundingClientRect());
    shown.ids = chooseLabels(candidates, shown.ids, size, reserved);
    for (const label of labels) {
      const visible = shown.ids.has(label.district.id);
      if (visible && !label.element) {
        label.element = document.createElement('span');
        label.element.className = label.main ? 'label main' : 'label';
        label.element.textContent = label.district.name;
        parent.append(label.element);
      }
      if (!label.element) continue;
      label.element.classList.toggle('visible', visible);
      if (visible) label.element.style.transform = `translate(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  });

  /** Center and size of a district on screen, or null if it is behind the camera. */
  function project(d: District) {
    point.set(d.x, d.y, d.z).project(camera);
    if (point.z > 1 || Math.abs(point.x) > 1.05 || Math.abs(point.y) > 1.05) return null;
    const [x, y] = [(point.x + 1) * size.width / 2, (1 - point.y) * size.height / 2];
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) {
      point.set(d.x + sx * d.width, d.y, d.z + sz * d.depth).project(camera);
      if (point.z > 1) return null; // the camera is inside it
      left = Math.min(left, point.x); right = Math.max(right, point.x);
      top = Math.min(top, point.y); bottom = Math.max(bottom, point.y);
    }
    return { x, y, spanX: (right - left) * size.width / 2, spanY: (bottom - top) * size.height / 2 };
  }
  return null;
}
