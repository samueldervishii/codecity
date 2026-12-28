import { expect, test } from 'vitest';
import { STUCK_AFTER, Traffic } from '../src/city/driving.ts';
import { CAR_LENGTH, CAR_WIDTH, planStreets, SPACING } from '../src/city/lanes.ts';
import { layoutCity } from '../src/city/layout.ts';
import { carsTouch } from '../src/city/movements.ts';
import { buildRoads } from '../src/city/roads.ts';
import { ALL_RED, lightAt, signalOf, YELLOW } from '../src/city/signals.ts';
import { syntheticGraph } from '../src/city/synthetic.ts';
import { indexBuildings, planImports } from '../src/city/traffic.ts';
import { Walkers } from '../src/city/walkers.ts';

const graph = syntheticGraph(500);
const city = layoutCity(graph);
const roads = buildRoads(city);
const { trips, journeys } = planImports(graph.edges, indexBuildings(city), roads);
const streets = planStreets(roads, journeys.map((j) => j.route));

/** Everything on the street now, as x, z, direction and size. */
function carsOf(traffic: Traffic) {
  const at: number[] = [];
  return Array.from({ length: traffic.count }, (_, car) => {
    traffic.locate(car, at);
    const flat = Math.hypot(at[3]!, at[5]!) || 1;
    return { x: at[0]!, y: at[1]!, z: at[2]!, dx: at[3]! / flat, dz: at[5]! / flat, size: at[6]! };
  }).filter((car) => car.size > 0.02);
}

function touching(traffic: Traffic): number {
  const cells = Map.groupBy(carsOf(traffic), (c) => `${Math.floor(c.x / 3)},${Math.floor(c.z / 3)}`);
  let found = 0;
  for (const [key, cars] of cells) {
    const [x, z] = key.split(',').map(Number) as [number, number];
    const near = [[0, 0], [1, 0], [0, 1], [1, 1], [1, -1]].flatMap(([i, j]) => cells.get(`${x + i!},${z + j!}`) ?? []);
    cars.forEach((a) => near.forEach((b) => { if (a !== b && Math.abs(a.y - b.y) < 0.8 && carsTouch(a, b, 0, a.size, b.size)) found++; }));
  }
  return found;
}

test.each([
  ['at 60 frames per second', 1 / 60, undefined],
  ['at 20 frames per second', 1 / 20, undefined],
  ['far from the camera', 1 / 60, { x: 0, y: 200, z: 0 }],
])('cars never overlap %s', (_, delta, eye) => {
  const traffic = new Traffic(trips, streets);
  let overlaps = 0;
  for (let step = 0; step < 50 / delta; step++) {
    traffic.step(delta, eye);
    if (step % Math.round(0.1 / delta) === 0) overlaps += touching(traffic);
  }
  expect(overlaps).toBe(0);
  expect(traffic.driving).toBeGreaterThan(traffic.count * 0.8);
  expect(traffic.stuck).toBeLessThan(traffic.count * 0.02);
}, 15_000);

test('touching is judged by the outline of the cars', () => {
  const car = { x: 0, z: 0, dx: 1, dz: 0 };
  expect(carsTouch(car, { ...car, x: CAR_LENGTH - 0.01 })).toBe(true);
  expect(carsTouch(car, { ...car, x: CAR_LENGTH + 0.01 })).toBe(false);
  expect(carsTouch(car, { ...car, z: CAR_WIDTH + 0.01 })).toBe(false);
  expect(carsTouch(car, { x: 0, z: (CAR_LENGTH + CAR_WIDTH) / 2 - 0.01, dx: 0, dz: 1 })).toBe(true);
  expect(carsTouch(car, { x: 0.8, z: 0.8, dx: Math.SQRT1_2, dz: -Math.SQRT1_2 })).toBe(false);
});

test('streets are cut into lanes that fit cars, and only busy crossings have lights', () => {
  for (const lane of streets.lanes) {
    expect(lane.end - lane.start).toBeGreaterThan(SPACING);
    expect(lane.room).toBeGreaterThanOrEqual(1);
  }
  const lit = streets.crossings.filter((c) => c.lit);
  expect(lit.length).toBeGreaterThan(3);
  expect(lit.length).toBeLessThan(streets.crossings.length / 3);
  for (const c of lit) expect(Math.min(c.loadX, c.loadZ)).toBeGreaterThan(0);
  const average = (list: typeof lit) => list.reduce((sum, c) => sum + c.load, 0) / list.length;
  expect(average(lit)).toBeGreaterThan(2 * average(streets.crossings.filter((c) => !c.lit)));
});

test('lights: never green for both, always yellow and a pause in between, longer green where it is busy', () => {
  const signal = signalOf({ loadX: 30, loadZ: 10 }, 3);
  expect(signal.greenX).toBeGreaterThan(signal.greenZ * 1.5);
  const seen = Array.from({ length: Math.round(signal.cycle * 100) }, (_, i) => [true, false].map((alongX) => lightAt(signal, alongX, i / 100).light).join());
  const seconds = (state: string) => seen.filter((s) => s === state).length / 100;
  expect(seconds('green,green') + seconds('green,yellow') + seconds('yellow,green') + seconds('yellow,yellow')).toBe(0);
  expect(seconds('green,red')).toBeCloseTo(signal.greenX, 1);
  expect(seconds('yellow,red')).toBeCloseTo(YELLOW, 1);
  expect(seconds('red,red')).toBeCloseTo(2 * ALL_RED, 1);
  // The time left is right, too.
  const { light, left } = lightAt(signal, true, 5);
  expect(lightAt(signal, true, 5 + left - 0.01).light).toBe(light);
  expect(lightAt(signal, true, 5 + left + 0.01).light).not.toBe(light);
  // Neighbors switch at different times.
  const offsets = [0, 1, 2, 3, 4].map((i) => signalOf({ loadX: 1, loadZ: 1 }, i).offset);
  offsets.forEach((a, i) => offsets.slice(i + 1).forEach((b) => expect(Math.abs(a - b)).toBeGreaterThan(1)));
});

test('people cross at lights, only while their road is red, and no car comes near them', () => {
  const traffic = new Traffic(trips, streets);
  const walkers = new Walkers(traffic);
  expect(walkers.count).toBeGreaterThan(10);
  const at: number[] = [];
  let [crossed, closest, notRed] = [0, Infinity, 0];
  const walking = new Set<number>();
  for (let step = 0; step < 60 * 20; step++) {
    traffic.step(1 / 20);
    walkers.step(1 / 20);
    const cars = walkers.walkers.some((w) => w.across >= 0) ? carsOf(traffic) : [];
    walkers.walkers.forEach((w, i) => {
      if (w.across < 0) { walking.delete(i); return; }
      if (!walking.has(i)) { walking.add(i); crossed++; }
      if (lightAt(w.signal, Math.abs(w.arm.dx) > 0.5, traffic.time).light !== 'red') notRed++;
      walkers.locate(i, at);
      if (w.across < 0.35 || w.across > 2 * w.arm.half + 0.25) return; // still on the pavement
      for (const car of cars) {
        const [x, z] = [at[0]! - car.x, at[2]! - car.z];
        const [ahead, aside] = [Math.abs(x * car.dx + z * car.dz) - CAR_LENGTH / 2, Math.abs(x * car.dz - z * car.dx) - CAR_WIDTH / 2];
        closest = Math.min(closest, Math.hypot(Math.max(0, ahead), Math.max(0, aside)));
      }
    });
  }
  expect(crossed).toBeGreaterThan(10);
  expect(notRed).toBe(0);
  expect(closest).toBeGreaterThan(0.12);
}, 15_000);

test('a car that is stuck starts again, and is counted', () => {
  // Nobody may cross: people stand on every road.
  const traffic = new Traffic(trips, streets);
  for (const crossing of streets.crossings) for (const arm of crossing.arms) traffic.walk(arm, 1);
  for (let t = 0; t < STUCK_AFTER - 5; t += 1 / 20) traffic.step(1 / 20);
  expect(traffic.stuck).toBe(0);
  for (let t = 0; t < 20; t += 1 / 20) traffic.step(1 / 20);
  expect(traffic.stuck).toBeGreaterThan(20);
  expect(touching(traffic)).toBe(0);
});
