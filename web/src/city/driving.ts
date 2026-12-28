import { hash } from './layout.ts';
import { type Arm, type Lane, type Leg, legsOf, SPACING, type StreetPlan } from './lanes.ts';
import { carsTouch, clearedAt, MARGIN, type Movement, movement, poseAt } from './movements.ts';
import { pointAt, stretchAt } from './routes.ts';
import { lightAt, type Signal, signalOf } from './signals.ts';
import type { Trip } from './traffic.ts';

export const MAX_CARS = 1800;
/** Long routes get another car after this distance. */
const CAR_SPACING = 60;
/** Cars per second that a crossing takes without queues building up. */
const CAPACITY = 1;
const SPEED = 6.5;
const TURN_SPEED = 3.4;
const ACCELERATION = 4;
const BRAKING = 7;
/** Longest way a car needs to stop. */
const STOPPING = (SPEED * 1.15) ** 2 / (2 * BRAKING);
/** A car that has not moved for this many seconds starts its trip again. The longest red is about 11. */
export const STUCK_AFTER = 45;
/** Farther from the camera than this, lanes and crossings move only every few steps. */
const FAR = 150;
const FAR_STEPS = 4;
/** Cars may only start in lanes that are filled less than this, which keeps space for the traffic passing through. */
const FILL = 0.6;

export type Eye = { x: number; y: number; z: number };

interface TripPlan { legs: Leg[]; ways: (Movement | null)[]; start: number; end: number }

interface Car {
  plan: TripPlan;
  leg: number;
  speed: number;
  cruise: number;
  /** When it last moved. */
  clock: number;
  /** Where it was before that, and how long that step was. For drawing cars that move every few steps. */
  before: number; stepped: number;
  /** Allowed into the next crossing. Its place in the lane after that is reserved. */
  granted: boolean;
  asking: boolean;
  present: number;
  leaving: boolean;
  still: number;
  /** Not on the street: when to try to start again. */
  retry: number;
  driving: boolean;
}

interface LaneState {
  lane: Lane;
  /** Cars from first to last. */
  queue: number[];
  /** Cars on their way through a crossing into this lane. */
  coming: number;
  /** The car that left last, while it is still in the crossing. */
  lastOut: number;
  /** Where cars wait for permission: at the end, or a little before it if others turn past there. */
  stop: number;
  middle: Eye;
  far: boolean;
}

interface CrossingState {
  signal: Signal | null;
  /** Cars allowed in, whether they have arrived yet or not. In order of permission. */
  holders: number[];
  /** Cars that want in, in order of arrival. */
  asking: number[];
  middle: Eye;
  far: boolean;
}

/**
 * Cars on their way. Lanes are queues, so a car only looks at the one ahead of it. A car
 * enters a crossing when it has permission: nobody in there can touch it, and there is
 * room for it in the lane behind. Pure simulation: the same steps always give the same result.
 */
export class Traffic {
  readonly trips: readonly Trip[];
  readonly count: number;
  /** Trip of each car. */
  readonly trip: Int32Array;
  /** Distance driven on the current trip. */
  readonly progress: Float64Array;
  /** Cars that were stuck and had to start again. */
  stuck = 0;
  time: number;
  readonly streets: StreetPlan;
  readonly #cars: Car[];
  readonly #lanes: LaneState[];
  readonly #crossings: CrossingState[];
  /** Lanes and crossings with cars. Most of a big city is empty at any moment. */
  readonly #busyLanes = new Set<number>();
  readonly #busyCrossings = new Set<number>();
  readonly #walkers = new Map<Arm, number>();
  #tick = 0;
  #next = 0;

  constructor(trips: readonly Trip[], streets: StreetPlan, limit = MAX_CARS, time = 0) {
    this.trips = trips;
    this.streets = streets;
    this.time = time;
    const { nodes } = streets.network;
    this.#lanes = streets.lanes.map((lane) => {
      const [x, y, z] = pointAt(lane.path, lane.path.length / 2);
      return { lane, queue: [], coming: 0, lastOut: -1, stop: lane.end, middle: { x, y, z }, far: false };
    });
    this.#crossings = streets.crossings.map((c, i) => ({ signal: c.lit ? signalOf(c, i) : null, holders: [], asking: [], middle: nodes[c.nodes[0]!]!, far: false }));

    const plans = this.#plan();
    this.#makeSpace(plans);
    const cars = chooseCars(trips, plans, streets.crossings.length, limit);
    this.count = cars.length;
    this.trip = Int32Array.from(cars);
    this.progress = new Float64Array(this.count);
    this.#cars = cars.map((trip, i) => ({
      plan: plans[trip]!, leg: 0, speed: 0, cruise: SPEED * (0.85 + 0.3 * part(`car${i}`)), clock: time, before: 0, stepped: 0,
      granted: false, asking: false, present: 0, leaving: false, still: 0, retry: time + 4 * part(`start${i}`), driving: false,
    }));

    // Spread the cars of a trip along its way.
    const [perTrip, placed] = [new Map<number, number>(), new Map<number, number>()];
    for (const trip of cars) perTrip.set(trip, (perTrip.get(trip) ?? 0) + 1);
    cars.forEach((trip, i) => {
      const { edge } = trips[trip]!;
      const { start, end } = plans[trip]!;
      const nth = placed.get(trip) ?? 0;
      placed.set(trip, nth + 1);
      const offset = part(`${edge.source}>${edge.target}`);
      this.#enter(i, start + (((nth + offset) / perTrip.get(trip)!) % 1) * (end - start));
    });
  }

  /** Cars on the street now. The others wait for a free spot to start from. */
  get driving(): number { return this.#cars.reduce((sum, car) => sum + (car.driving ? 1 : 0), 0); }

  /** Moves all cars. Without an eye, everything is simulated in full detail. */
  step(delta: number, eye?: Eye): void {
    this.time += delta;
    const tick = this.#tick++;
    const skip = (place: { far: boolean; middle: Eye }, i: number): boolean => {
      if ((tick + i) % 16 === 0) place.far = eye !== undefined && Math.hypot(place.middle.x - eye.x, place.middle.y - eye.y, place.middle.z - eye.z) > FAR;
      return place.far && (tick + i) % FAR_STEPS !== 0;
    };
    for (const i of this.#busyCrossings) {
      const c = this.#crossings[i]!;
      if (skip(c, i)) continue;
      if (c.asking.length) this.#permit(c);
      if (c.holders.length) this.#cross(c);
      if (!c.asking.length && !c.holders.length) this.#busyCrossings.delete(i);
    }
    for (const i of this.#busyLanes) {
      const l = this.#lanes[i]!;
      if (!skip(l, i)) this.#drive(l);
      if (!l.queue.length) this.#busyLanes.delete(i);
    }
    for (let tries = Math.min(this.count, 150); tries > 0; tries--) {
      const i = this.#next = (this.#next + 1) % this.count;
      const car = this.#cars[i]!;
      if (car.driving || car.retry > this.time) continue;
      if (!this.#enter(i, car.plan.start)) car.retry = this.time + 0.3;
    }
  }

  /** Writes position and direction (x, y, z, dx, dy, dz) and how present the car is, 0 to 1. */
  locate(index: number, out: Float32Array | number[], offset = 0): void {
    const car = this.#cars[index]!;
    const { path } = this.trips[this.trip[index]!]!;
    // Between two rare steps, show the way from one to the other.
    const t = car.stepped > 0 ? Math.min(1, (this.time - car.clock) / car.stepped) : 1;
    const progress = car.before + (this.progress[index]! - car.before) * t;
    const i = stretchAt(path, progress);
    const span = path.at[i + 1]! - path.at[i]! || 1;
    const place = pointAt(path, progress);
    for (let k = 0; k < 3; k++) {
      out[offset + k] = place[k]!;
      out[offset + 3 + k] = (path.points[i * 3 + 3 + k]! - path.points[i * 3 + k]!) / span;
    }
    out[offset + 6] = car.driving ? Math.max(0, Math.min(car.present, (car.plan.end - progress) / 1.5)) : 0;
  }

  /** Whether people can step onto the road at this arm: no car is in the crossing, or allowed in, that uses it. */
  isFree(arm: Arm): boolean {
    return this.#crossings[arm.crossing]!.holders.every((i) => {
      const way = this.#way(this.#cars[i]!);
      return way.fromArm !== arm && way.toArm !== arm;
    });
  }

  /** While people are on the road at an arm, no car gets permission to use it. */
  walk(arm: Arm, people: 1 | -1): void { this.#walkers.set(arm, (this.#walkers.get(arm) ?? 0) + people); }

  /** Cuts trips into legs. Those that never leave a crossing have no place for a car. */
  #plan(): (TripPlan | null)[] {
    const known = new Map<string, Movement>();
    return this.trips.map(({ route, path }) => {
      const all = legsOf(this.streets, route, path);
      const [first, last] = [all.findIndex((l) => l.lane !== -1), all.findLastIndex((l) => l.lane !== -1)];
      if (first === -1) return null;
      const legs = all.slice(first, last + 1);
      const ways = legs.map((leg, i) => {
        if (leg.lane !== -1) return null;
        const [fromLane, toLane] = [legs[i - 1]!.lane, legs[i + 1]!.lane];
        // Curves differ a little when a trip starts or ends nearby, and then they are different ways.
        const shape = [-0.5, 0.25, 0.5, 0.75].map((t) => pointAt(path, t < 0 ? leg.from + t : leg.from + (leg.to - leg.from) * t).map((v) => v.toFixed(1)).join());
        const key = `${fromLane}>${toLane}:${shape.join()}`;
        let way = known.get(key);
        if (!way) {
          way = movement(path, leg.from, leg.to, { fromLane, toLane, fromArm: this.streets.lanes[fromLane]!.to, toArm: this.streets.lanes[toLane]!.from });
          known.set(key, way);
        }
        return way;
      });
      return { legs, ways, start: legs[0]!.from, end: legs.at(-1)!.to };
    });
  }

  /** Moves the places where cars wait out of the way of those turning past them. */
  #makeSpace(plans: readonly (TripPlan | null)[]): void {
    const used = new Set(plans.flatMap((plan) => plan?.ways.filter((way) => way !== null) ?? []));
    const byCrossing = Map.groupBy(used, (way) => way.fromArm.crossing);
    for (const ways of byCrossing.values()) {
      for (const from of new Set(ways.map((way) => way.fromLane))) {
        const state = this.#lanes[from]!;
        const [own, others] = [ways.filter((way) => way.fromLane === from), ways.filter((way) => way.fromLane !== from)];
        const before = (way: Movement, at: number) => poseAt(way.path, Math.max(0, way.from + at - state.lane.end));
        // The last bit driven toward it has to be out of the way too.
        const isClear = () => own.every((way) => [0, 0.2, 0.4, 0.8, 1.2].every((back) => {
          const waiting = before(way, state.stop - back);
          return !others.some((other) => other.poses.some((pose) => carsTouch(waiting, pose, MARGIN * 2)));
        }));
        while (!isClear() && state.stop > state.lane.start + 0.1) state.stop -= 0.1;
        for (const way of own) for (let at = state.stop; at < state.lane.end; at += 0.1) way.lead.push(before(way, at));
      }
    }
  }

  /** The way through the crossing that a car is in or is going to. */
  #way(car: Car): Movement { return car.plan.ways[car.leg] ?? car.plan.ways[car.leg + 1]!; }

  /** Distance of a car from the start of its lane's path. */
  #inLane(i: number): number {
    const car = this.#cars[i]!;
    return this.progress[i]! + car.plan.legs[car.leg]!.offset;
  }

  /** Where the car that left a lane last is now, as if the lane went on. */
  #leftAt({ lane, lastOut }: LaneState): number {
    const car = this.#cars[lastOut];
    return car ? lane.end + this.progress[lastOut]! - car.plan.legs[car.leg]!.from : Infinity;
  }

  /** Puts a car on the street, if there is a free spot at this place of its trip. */
  #enter(i: number, at: number): boolean {
    const car = this.#cars[i]!;
    const { legs, end } = car.plan;
    const index = legs.findIndex((l) => at < l.to);
    const leg = legs[index];
    if (!leg || leg.lane === -1 || end - at < 1e-3) return false;
    const state = this.#lanes[leg.lane]!;
    const { queue, coming, lane } = state;
    if (queue.length + coming >= Math.max(1, Math.floor(lane.room * FILL))) return false;
    const place = at + leg.offset;
    if (coming > 0 && place - lane.start < (coming + 1) * SPACING + STOPPING) return false;
    let behind = queue.findIndex((other) => this.#inLane(other) < place);
    if (behind === -1) behind = queue.length;
    const ahead = behind > 0 ? this.#inLane(queue[behind - 1]!) : this.#leftAt(state);
    if (ahead - place < SPACING) return false;
    if (behind < queue.length) {
      const next = this.#cars[queue[behind]!]!;
      // The car behind may have permission already, and then others count on it to leave the lane.
      if (next.granted || place - this.#inLane(queue[behind]!) < SPACING + next.speed ** 2 / (2 * BRAKING) + 0.6) return false;
    }
    queue.splice(behind, 0, i);
    this.#busyLanes.add(leg.lane);
    Object.assign(car, { leg: index, speed: 0, clock: this.time, before: at, stepped: 0, granted: false, asking: false, present: 0, leaving: false, still: 0, driving: true });
    this.progress[i] = at;
    return true;
  }

  /** Takes a car off the street and lets it start again soon. */
  #remove(i: number, state: LaneState): void {
    const car = this.#cars[i]!;
    state.queue.splice(state.queue.indexOf(i), 1);
    this.#forget(i, car);
    car.driving = false;
    car.retry = this.time + 0.5 + 2 * part(`${i}@${Math.round(this.time * 10)}`);
  }

  #forget(i: number, car: Car): void {
    if (!car.asking) return;
    const { asking } = this.#crossings[this.#way(car).fromArm.crossing]!;
    asking.splice(asking.indexOf(i), 1);
    car.asking = false;
  }

  /** Lets cars into a crossing, first come, first served. */
  #permit(c: CrossingState): void {
    const waiting: Movement[] = [];
    for (const i of [...c.asking]) {
      const car = this.#cars[i]!;
      const way = this.#way(car);
      const next = this.#lanes[way.toLane]!;
      if (c.signal && lightAt(c.signal, Math.abs(way.fromArm.dx) > 0.5, this.time).light !== 'green') continue;
      if ((this.#walkers.get(way.fromArm) ?? 0) + (this.#walkers.get(way.toArm) ?? 0) > 0) continue;
      const tail = next.queue.length ? this.#inLane(next.queue.at(-1)!) : Infinity;
      if (next.queue.length + next.coming >= next.lane.room || tail - next.lane.start < (next.coming + 1) * SPACING) continue;
      const free = c.holders.every((other) => {
        const holder = this.#cars[other]!;
        const its = this.#way(holder);
        const inside = holder.plan.ways[holder.leg] ? this.progress[other]! - holder.plan.legs[holder.leg]!.from : -1;
        return its === way || inside > clearedAt(its, way);
      });
      // Those who came earlier go first, unless both can go at once.
      if (!free || waiting.some((earlier) => earlier !== way && (clearedAt(earlier, way) >= 0 || clearedAt(way, earlier) >= 0))) {
        waiting.push(way);
        continue;
      }
      this.#forget(i, car);
      car.granted = true;
      next.coming++;
      c.holders.push(i);
    }
  }

  /** Moves the cars inside a crossing. */
  #cross(c: CrossingState): void {
    for (const [k, i] of [...c.holders].entries()) {
      const car = this.#cars[i]!;
      const way = car.plan.ways[car.leg];
      if (!way) continue; // not here yet
      const leg = car.plan.legs[car.leg]!;
      const next = this.#lanes[way.toLane]!;
      let [ahead, speed] = [Infinity, 0];
      if (next.queue.length) {
        const tail = next.queue.at(-1)!;
        ahead = leg.to - this.progress[i]! + this.#inLane(tail) - next.lane.start;
        speed = this.#cars[tail]!.speed;
      }
      for (let other = k - 1; other >= 0; other--) {
        const leader = this.#cars[c.holders[other]!];
        if (!leader || leader.plan.ways[leader.leg] !== way) continue;
        const gap = this.progress[c.holders[other]!]! - leader.plan.legs[leader.leg]!.from - (this.progress[i]! - leg.from);
        if (gap > 0 && gap < ahead) [ahead, speed] = [gap, leader.speed];
      }
      this.#move(i, car, way.turns ? TURN_SPEED : Infinity, ahead, speed, Infinity, c.far);
      if (this.progress[i]! < leg.to) continue;
      c.holders.splice(c.holders.indexOf(i), 1);
      const from = this.#lanes[way.fromLane]!;
      if (from.lastOut === i) from.lastOut = -1;
      next.coming--;
      next.queue.push(i);
      this.#busyLanes.add(way.toLane);
      car.leg++;
      car.granted = false;
    }
  }

  /** Moves the cars of a lane, first to last, and asks for permission for those near its end. */
  #drive(state: LaneState): void {
    const { lane } = state;
    let mayAsk = true;
    let leaderAt = this.#leftAt(state);
    let leaderSpeed = this.#cars[state.lastOut]?.speed ?? 0;
    for (const i of [...state.queue]) {
      const car = this.#cars[i]!;
      const leg = car.plan.legs[car.leg]!;
      const last = car.leg === car.plan.legs.length - 1;
      const at = this.#inLane(i);
      const toEnd = leg.to - this.progress[i]!;
      const toStop = Math.max(0, state.stop - at);
      let [ahead, speed] = [leaderAt - at, leaderSpeed];

      if (car.granted) {
        const way = this.#way(car);
        const next = this.#lanes[way.toLane]!;
        const tail = next.queue.at(-1);
        // Its reserved place is behind this car.
        if (tail !== undefined) {
          const gap = toEnd + way.length + this.#inLane(tail) - next.lane.start;
          if (gap < ahead) [ahead, speed] = [gap, this.#cars[tail]!.speed];
        }
      } else if (mayAsk && !last && !car.leaving && !car.asking && toStop < car.speed ** 2 / (2 * BRAKING) + 1.2 + car.speed * 0.15) {
        car.asking = true;
        this.#crossings[lane.to.crossing]!.asking.push(i);
        this.#busyCrossings.add(lane.to.crossing);
      }
      if (!car.granted) mayAsk = false;

      let limit = Infinity;
      if (car.granted && this.#way(car).turns) limit = slowFor(toEnd);
      for (const bend of lane.bends) if (at < bend.to) limit = Math.min(limit, slowFor(bend.from - at));
      this.#move(i, car, limit, ahead, speed, car.granted || last ? Infinity : toStop, state.far);
      [leaderAt, leaderSpeed] = [this.#inLane(i), car.speed];

      if (car.leaving) {
        if (car.present <= 0) this.#remove(i, state);
      } else if (car.still > STUCK_AFTER && !car.granted) {
        car.leaving = true;
        this.stuck++;
      } else if (this.progress[i]! >= leg.to - 1e-9) {
        if (last) this.#remove(i, state);
        else if (car.granted) {
          state.queue.splice(state.queue.indexOf(i), 1);
          state.lastOut = i;
          car.leg++;
        }
      }
    }
  }

  /** Drives as fast as is safe: able to stop behind the car ahead even if it brakes now, and before `stop`. */
  #move(i: number, car: Car, limit: number, ahead: number, aheadSpeed: number, stop: number, far: boolean): void {
    const time = this.time - car.clock;
    car.clock = this.time;
    if (time <= 0) return;
    const slack = BRAKING * time;
    const safe = (gap: number, speed: number) => (gap === Infinity ? Infinity : Math.sqrt(slack * slack + speed * speed + 2 * BRAKING * Math.max(0, gap)) - slack);
    const speed = Math.max(0, Math.min(car.speed + ACCELERATION * time, car.cruise, limit, safe(ahead - SPACING, aheadSpeed), safe(stop, 0)));
    const way = Math.max(0, Math.min(speed * time, ahead - SPACING, stop));
    car.speed = way / time;
    car.before = far ? this.progress[i]! : this.progress[i]! + way;
    car.stepped = far ? time : 0;
    this.progress[i]! += way;
    car.still = car.speed < 0.05 ? car.still + time : 0;
    car.present = Math.min(1, Math.max(0, car.present + time * (car.leaving ? -1.4 : 1.8)));
  }
}

/**
 * One car for every trip, and more for long ones. The extra cars only go where every
 * crossing on the way can take them; the busiest streets are full enough already.
 */
function chooseCars(trips: readonly Trip[], plans: readonly (TripPlan | null)[], crossings: number, limit: number): number[] {
  const flow = new Float64Array(crossings); // cars per second
  const cars: number[] = [];
  const add = (trip: number, most: number): void => {
    const { legs, start, end } = plans[trip]!;
    const passed = legs.filter((leg) => leg.lane === -1).map((leg) => leg.crossing);
    const more = (SPEED * 0.75) / (end - start + 10);
    if (passed.some((c) => flow[c]! + more > most)) return;
    for (const c of passed) flow[c]! += more;
    cars.push(trip);
  };
  const able = trips.map((_, i) => i).filter((i) => plans[i]).slice(0, limit);
  for (const i of able) add(i, Infinity);
  const rounds = Math.max(0, ...able.map((i) => trips[i]!.path.length / CAR_SPACING));
  for (let round = 1; round <= rounds; round++) for (const i of able) if (cars.length < limit && trips[i]!.path.length >= round * CAR_SPACING) add(i, CAPACITY);
  return cars;
}

const part = (text: string): number => (hash(text) % 1000) / 1000;

/** Highest speed that still allows slowing down for a turn. */
const slowFor = (distance: number): number => Math.sqrt(TURN_SPEED ** 2 + 2 * BRAKING * 0.6 * Math.max(0, distance));
