import { type CityGraph, type FileNode, OTHER_LANGUAGE } from '@codeverse/shared';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { useCallback, useMemo, useRef, useState } from 'react';
import { floorsOf } from '../city/floors.ts';
import type { Building } from '../city/layout.ts';
import { MAX_CARS, Traffic } from '../city/driving.ts';
import { focusOn, isUse } from '../city/traffic.ts';
import { FileDetails } from '../panel/FileDetails.tsx';
import type { CityPlan } from '../state/cityPlan.ts';
import { prefersLessMotion } from '../state/motion.ts';
import { useAtmosphere } from './atmosphere.ts';
import { Buildings } from './Buildings.tsx';
import { type CameraMode, CameraRig } from './CameraRig.tsx';
import { Cars } from './Cars.tsx';
import { CityError } from './CityError.tsx';
import { ContextKeeper } from './ContextKeeper.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { FloorNames } from './FloorNames.tsx';
import { piecesOf } from './floorPieces.ts';
import { Hover } from './Hover.tsx';
import { Labels } from './Labels.tsx';
import { People } from './People.tsx';
import { Routes } from './Routes.tsx';
import { Streets } from './Streets.tsx';
import { Surroundings } from './Surroundings.tsx';
import { TrafficLights } from './TrafficLights.tsx';
import { CrossingPeople } from './Walkers.tsx';
import { XRay } from './XRay.tsx';

interface Props { graph: CityGraph; plan: CityPlan; /** Shows cars and people. */ alive: boolean; panelOpen: boolean }

/** The city, full screen, with everything that belongs to moving around in it. */
export function CityView({ graph, plan, alive, panelOpen }: Props) {
  const { layout, network, streets } = plan;
  const atmosphere = useAtmosphere(layout);
  const [mode, setMode] = useState<CameraMode>('orbit');
  const [pointed, setPointed] = useState<{ building: Building | null; floor: number }>({ building: null, floor: -1 });
  const { building } = pointed;
  /** Buildings opened one after another. The last one is selected; the others are for the back button. */
  const [trail, setTrail] = useState<readonly number[]>([]);
  const selected = trail.at(-1) ?? -1;
  /** Floor marked by a click, together with the building it belongs to. */
  const [mark, setMark] = useState({ building: -1, floor: -1 });
  const marked = mark.building === selected ? mark.floor : -1;
  const select = useCallback((index: number, floor = -1) => {
    setTrail((now) => (index === -1 ? [] : now.at(-1) === index ? now : [...now, index]));
    if (floor !== -1) setMark((now) => (now.building === index && now.floor === floor ? { building: -1, floor: -1 } : { building: index, floor }));
  }, []);
  const openFile = useCallback((id: string) => select(plan.buildings.get(id) ?? -1), [select, plan]);
  const hovered = useMemo(() => ({ value: -1 }), []);
  const hoveredFloor = useMemo(() => ({ value: -1 }), []);
  const point = useCallback((building: Building | null, floor: number) => setPointed({ building, floor }), []);
  const labels = useRef<HTMLDivElement>(null);
  const floorNames = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const toggleFly = useCallback(() => setMode((now) => (now === 'orbit' ? 'fly' : 'orbit')), []);
  const language = graph.languages.find((l) => l.id === building?.language);

  const focus = useMemo(() => (selected === -1 ? null : focusOn(selected, graph, plan.buildings, layout, network)), [selected, graph, plan, layout, network]);
  /** What the glass walls of the selected building show. */
  const inside = useMemo(() => {
    const opened = layout.buildings[selected];
    const file = opened && graph.nodes.find((n): n is FileNode => n.kind === 'file' && n.id === opened.id);
    if (!file) return null;
    const { shape, color } = graph.languages.find((l) => l.id === file.language) ?? OTHER_LANGUAGE;
    try {
      const floors = floorsOf(file);
      return { building: opened, shape, color, floors, pieces: piecesOf(floors, shape) };
    } catch (error) {
      console.error('The x-ray failed.', error);
      return null;
    }
  }, [graph, layout, selected]);
  /** Building whose x-ray failed. It stays an ordinary building. */
  const [opaque, setOpaque] = useState(-1);
  const xray = selected === opaque ? null : inside;
  const floor = xray?.floors[pointed.floor];
  // Cars stand for code that is used. Other kinds of dependencies get a route but no cars.
  const trips = useMemo(() => (focus ? [...focus.incoming, ...focus.outgoing].filter((t) => isUse(t.edge.kind)) : plan.trips), [focus, plan]);
  // The lights keep their rhythm when other cars take over.
  const clock = useMemo(() => ({ time: 0, streets }), [streets]);
  const traffic = useMemo(() => new Traffic(trips, streets, MAX_CARS, clock.time), [trips, streets, clock]);

  const [lost, setLost] = useState(false);
  const [rebuilds, setRebuilds] = useState(0);
  const rebuild = useCallback(() => setRebuilds((now) => now + 1), []);

  return (
    <div className="city">
      <ErrorBoundary what="The city" fallback={(error) => <CityError error={error} />}>
        <Canvas key={rebuilds} flat dpr={[1, 2]} camera={{ fov: 42 }} gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}>
          <ContextKeeper rebuilds={rebuilds} onLost={setLost} onRebuild={rebuild} />
          <CameraRig layout={layout} mode={mode} onToggleFly={toggleFly} panelOpen={panelOpen} selected={selected} />
          <Surroundings layout={layout} atmosphere={atmosphere} dimmed={focus !== null} moving={alive || !prefersLessMotion()} />
          <Streets layout={layout} streets={streets} loads={plan.loads} atmosphere={atmosphere} />
          <Buildings layout={layout} languages={graph.languages} atmosphere={atmosphere} hovered={hovered} xray={xray !== null} selected={selected} focus={focus} />
          {xray && (
            <ErrorBoundary key={selected} what="The x-ray" fallback={() => null} onError={() => setOpaque(selected)}>
              <XRay {...xray} atmosphere={atmosphere} hoveredFloor={hoveredFloor} marked={marked} />
              <FloorNames building={xray.building} floors={xray.floors} pieces={xray.pieces} buildings={layout.buildings} container={floorNames} />
            </ErrorBoundary>
          )}
          {focus && <Routes focus={focus} atmosphere={atmosphere} />}
          {alive && <Cars traffic={traffic} clock={clock} layout={layout} languages={graph.languages} atmosphere={atmosphere} />}
          {alive && <TrafficLights streets={streets} clock={clock} atmosphere={atmosphere} />}
          {alive && <CrossingPeople traffic={traffic} atmosphere={atmosphere} />}
          {alive && <People people={plan.people} layout={layout} atmosphere={atmosphere} />}
          <Hover
            layout={layout} hovered={hovered} selected={selected} pieces={xray?.pieces ?? NONE} hoveredFloor={hoveredFloor}
            tooltip={tooltip} onHover={point} onSelect={select}
          />
          <Labels layout={layout} container={labels} />
          <EffectComposer multisampling={4}>
            <Bloom mipmapBlur intensity={0.55} luminanceThreshold={0.62} luminanceSmoothing={0.25} radius={0.6} />
          </EffectComposer>
        </Canvas>
      </ErrorBoundary>
      {lost && <p className="notice" role="status">The browser took the graphics away. Bringing the city back.</p>}
      <div className="labels" ref={labels} aria-hidden="true" />
      <div className="labels" aria-hidden="true"><div className="floor-names" ref={floorNames} data-covers-city /></div>
      <div className="tooltip" ref={tooltip} hidden={!building}>
        {floor ? (
          <>
            <strong>{floor.name}</strong>
            <span>Complexity {count(floor.complexity)}</span>
          </>
        ) : building && (
          <>
            <strong>{building.name}</strong>
            <span><i style={{ background: language?.color }} />{language?.label ?? building.language}</span>
            <span>{count(building.loc)} lines, complexity {count(building.complexity)}</span>
            {building.warning && <span className="warning">Partly parsed</span>}
          </>
        )}
      </div>
      <div className="bottom" data-covers-city>
        <Controls mode={mode} selecting={focus !== null} floors={xray !== null} />
      </div>
      {selected !== -1 && (
        <FileDetails
          key={selected} marked={xray?.floors[marked] ?? null} graph={graph} id={layout.buildings[selected]!.id} onOpen={openFile} onClose={() => setTrail([])}
          onBack={trail.length > 1 ? () => setTrail(trail.slice(0, -1)) : null}
        />
      )}
    </div>
  );
}

const NONE: never[] = [];
const count = (value: number | null): string => value?.toLocaleString() ?? 'not measured';

function Controls({ mode, selecting, floors }: { mode: CameraMode; selecting: boolean; floors: boolean }) {
  const keys: [string, string][] = mode === 'orbit'
    ? [['Drag', 'rotate'], ['Right-drag', 'move'], ['Scroll', 'zoom'], ['F', 'fly'], ['R', 'reset']]
    : [['WASD', 'fly'], ['Q E', 'down, up'], ['Shift', 'faster'], ['Drag', 'look'], ['F', 'orbit'], ['R', 'reset']];
  if (floors) keys.push(['Click', 'pick a floor']);
  keys.push(selecting ? ['Esc', 'close'] : ['Click', 'open a file']);
  return (
    <dl className="controls">
      {keys.map(([key, action]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{action}</dd></div>)}
    </dl>
  );
}
