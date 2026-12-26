import React, { createContext, useContext, useMemo, useState } from 'react';
import { Html } from '@react-three/drei';

type LabelLayer = { current: HTMLDivElement | null };

const LabelLayerContext = createContext<LabelLayer | null>(null);

/**
 * The page element the scene's text labels are put in, one for the life of the view. Left to itself, drei's Html first uses the
 * canvas' parent and then the scene's event element; each change makes a second React root on the same label, and closing the view
 * then removed a node that was already gone ("removeChild" on Node). A layer of our own never changes.
 */
export function useSceneLabelLayer(): { layer: LabelLayer; element: React.ReactElement } {
  const [layer] = useState<LabelLayer>(() => ({ current: null }));
  const element = useMemo(
    // Kept when React lets the element go: the scene closes a moment later and still takes its labels out of it.
    () => <div ref={(node) => { if (node) layer.current = node; }} className="pointer-events-none absolute inset-0 overflow-hidden" data-testid="scene-labels" />,
    [layer]
  );
  return { layer, element };
}

export const SceneLabelLayer: React.FC<{ layer: LabelLayer; children: React.ReactNode }> = ({ layer, children }) => (
  <LabelLayerContext.Provider value={layer}>{children}</LabelLayerContext.Provider>
);

/** A text label standing at a point of the 3D scene. */
export function SceneLabel({ position, zIndexRange, style, children }: { position: [number, number, number]; zIndexRange?: [number, number]; style?: React.CSSProperties; children: React.ReactNode }) {
  const layer = useContext(LabelLayerContext);
  return (
    <Html portal={(layer ?? undefined) as React.RefObject<HTMLElement> | undefined} position={position} center zIndexRange={zIndexRange} style={style}>
      {children}
    </Html>
  );
}
