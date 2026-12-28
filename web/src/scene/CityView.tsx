import type { CityGraph } from '@codeverse/shared';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer } from '@react-three/postprocessing';
import { Component, type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { type Building, layoutCity } from '../city/layout.ts';
import { Buildings } from './Buildings.tsx';
import { type CameraMode, CameraRig } from './CameraRig.tsx';
import { useFog } from './fog.ts';
import { Hover } from './Hover.tsx';
import { Labels } from './Labels.tsx';
import { Surroundings } from './Surroundings.tsx';

/** The city, full screen, with everything that belongs to moving around in it. */
export function CityView({ graph }: { graph: CityGraph }) {
  const layout = useMemo(() => layoutCity(graph), [graph]);
  const fog = useFog(layout);
  const [mode, setMode] = useState<CameraMode>('orbit');
  const [building, setBuilding] = useState<Building | null>(null);
  const hovered = useMemo(() => ({ value: -1 }), []);
  const labels = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const toggleFly = useCallback(() => setMode((now) => (now === 'orbit' ? 'fly' : 'orbit')), []);
  const language = graph.languages.find((l) => l.id === building?.language);

  return (
    <div className="city">
      <SceneBoundary>
        <Canvas flat dpr={[1, 2]} camera={{ fov: 42 }} gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}>
          <Buildings layout={layout} languages={graph.languages} fog={fog} hovered={hovered} />
          <Surroundings layout={layout} fog={fog} />
          <CameraRig layout={layout} mode={mode} onToggleFly={toggleFly} />
          <Hover layout={layout} hovered={hovered} tooltip={tooltip} onHover={setBuilding} />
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
      <Controls mode={mode} />
    </div>
  );
}

const count = (value: number | null): string => value?.toLocaleString() ?? 'not measured';

function Controls({ mode }: { mode: CameraMode }) {
  const keys: [string, string][] = mode === 'orbit'
    ? [['Drag', 'rotate'], ['Right-drag', 'move'], ['Scroll', 'zoom'], ['F', 'fly'], ['R', 'reset']]
    : [['WASD', 'fly'], ['Q E', 'down, up'], ['Shift', 'faster'], ['Drag', 'look'], ['F', 'orbit'], ['R', 'reset']];
  return (
    <dl className="controls" data-covers-city>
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
