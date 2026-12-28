import type { CityGraph } from '@codeverse/shared';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { Component, type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import type { Building } from '../city/layout.ts';
import { type Focus, focusOn } from '../city/traffic.ts';
import type { CityPlan } from '../state/cityPlan.ts';
import { prefersLessMotion } from '../state/motion.ts';
import { useAtmosphere } from './atmosphere.ts';
import { Buildings } from './Buildings.tsx';
import { type CameraMode, CameraRig } from './CameraRig.tsx';
import { Cars } from './Cars.tsx';
import { Hover } from './Hover.tsx';
import { Labels } from './Labels.tsx';
import { People } from './People.tsx';
import { Routes } from './Routes.tsx';
import { Streets } from './Streets.tsx';
import { Surroundings } from './Surroundings.tsx';
import { INCOMING, OUTGOING } from './theme.ts';

interface Props { graph: CityGraph; plan: CityPlan; /** Shows cars and people. */ alive: boolean; panelOpen: boolean }

/** The city, full screen, with everything that belongs to moving around in it. */
export function CityView({ graph, plan, alive, panelOpen }: Props) {
  const { layout, network } = plan;
  const atmosphere = useAtmosphere(layout);
  const [mode, setMode] = useState<CameraMode>('orbit');
  const [building, setBuilding] = useState<Building | null>(null);
  const [selected, setSelected] = useState(-1);
  const hovered = useMemo(() => ({ value: -1 }), []);
  const labels = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const toggleFly = useCallback(() => setMode((now) => (now === 'orbit' ? 'fly' : 'orbit')), []);
  const language = graph.languages.find((l) => l.id === building?.language);

  const focus = useMemo(() => (selected === -1 ? null : focusOn(selected, graph, plan.buildings, layout, network)), [selected, graph, plan, layout, network]);
  // Cars stand for imports only, so other kinds of dependencies get a route but no cars.
  const trips = useMemo(() => (focus ? [...focus.incoming, ...focus.outgoing].filter((t) => t.edge.kind === 'imports') : plan.trips), [focus, plan]);

  return (
    <div className="city">
      <SceneBoundary>
        <Canvas flat dpr={[1, 2]} camera={{ fov: 42 }} gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}>
          <CameraRig layout={layout} mode={mode} onToggleFly={toggleFly} panelOpen={panelOpen} />
          <Surroundings layout={layout} atmosphere={atmosphere} dimmed={focus !== null} moving={alive || !prefersLessMotion()} />
          <Streets layout={layout} network={network} loads={plan.loads} atmosphere={atmosphere} />
          <Buildings layout={layout} languages={graph.languages} atmosphere={atmosphere} hovered={hovered} selected={selected} focus={focus} />
          {focus && <Routes focus={focus} atmosphere={atmosphere} />}
          {alive && <Cars trips={trips} layout={layout} languages={graph.languages} atmosphere={atmosphere} />}
          {alive && <People people={plan.people} layout={layout} atmosphere={atmosphere} />}
          <Hover layout={layout} hovered={hovered} tooltip={tooltip} onHover={setBuilding} onSelect={setSelected} />
          <Labels layout={layout} container={labels} />
          <EffectComposer multisampling={4}>
            <Bloom mipmapBlur intensity={0.55} luminanceThreshold={0.62} luminanceSmoothing={0.25} radius={0.6} />
          </EffectComposer>
        </Canvas>
      </SceneBoundary>
      <div className="labels" ref={labels} aria-hidden="true" />
      <div className="tooltip" ref={tooltip} hidden={!building}>
        {building && (
          <>
            <strong>{building.name}</strong>
            <span><i style={{ background: language?.color }} />{language?.label ?? building.language}</span>
            <span>{count(building.loc)} lines, complexity {count(building.complexity)}</span>
            {building.warning && <span className="warning">Partly parsed</span>}
          </>
        )}
      </div>
      <div className="bottom" data-covers-city>
        {focus && <Selection name={layout.buildings[selected]!.name} focus={focus} />}
        <Controls mode={mode} selecting={focus !== null} />
      </div>
    </div>
  );
}

const count = (value: number | null): string => value?.toLocaleString() ?? 'not measured';

/** Names the selected building and explains the colors of its routes. */
function Selection({ name, focus }: { name: string; focus: Focus }) {
  const inferred = [...focus.incoming, ...focus.outgoing].some((t) => t.edge.status === 'INFERRED');
  return (
    <p className="selection" role="status">
      <strong>{name}</strong>
      <span><i style={{ background: INCOMING }} />{focus.incoming.length.toLocaleString()} incoming</span>
      <span><i style={{ background: OUTGOING }} />{focus.outgoing.length.toLocaleString()} outgoing</span>
      {inferred && <span><i className="dashed" />inferred</span>}
    </p>
  );
}

function Controls({ mode, selecting }: { mode: CameraMode; selecting: boolean }) {
  const keys: [string, string][] = mode === 'orbit'
    ? [['Drag', 'rotate'], ['Right-drag', 'move'], ['Scroll', 'zoom'], ['F', 'fly'], ['R', 'reset']]
    : [['WASD', 'fly'], ['Q E', 'down, up'], ['Shift', 'faster'], ['Drag', 'look'], ['F', 'orbit'], ['R', 'reset']];
  keys.push(selecting ? ['Esc', 'deselect'] : ['Click', 'show routes']);
  return (
    <dl className="controls">
      {keys.map(([key, action]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{action}</dd></div>)}
    </dl>
  );
}

/** Shows a message instead of a blank page when WebGL is missing. */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    return this.state.failed
      ? <p className="error" role="alert">The city could not be drawn. It needs WebGL 2; check that hardware acceleration is on in your browser.</p>
      : this.props.children;
  }
}
