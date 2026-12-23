import React, { useState } from 'react';
import { Tabs } from '../../ui/Tabs';
import { ContainerSafetyPanel } from './ContainerSafetyPanel';
import { DrumSafetyPanel } from './DrumSafetyPanel';
import { PackingOptionsPanel } from './PackingOptionsPanel';

/**
 * R13-7A: Technical Office > Packing data. The packing list (rules, spools and coils, pallet) and the drum and container
 * safety data, on the page the Technical Office already works in. The same three panels as Master Data: for an engineer they
 * are read-only (the server decides who may change them, and a reader is shown no change button).
 */
type Section = 'packing' | 'drum-safety' | 'container-safety';

const SECTIONS: Array<{ id: Section; label: string }> = [
  { id: 'packing', label: 'Packing list' },
  { id: 'drum-safety', label: 'Drum safety data' },
  { id: 'container-safety', label: 'Container safety data' },
];

export const TechnicalOfficePackingData: React.FC = () => {
  const [section, setSection] = useState<Section>('packing');
  return (
    <div className="space-y-3" data-testid="to-packing-data">
      <Tabs label="Packing data sections" activeId={section} onChange={(id) => setSection(id as Section)} items={SECTIONS} className="eq-panel px-1" />
      {section === 'packing' && <PackingOptionsPanel />}
      {section === 'drum-safety' && <DrumSafetyPanel />}
      {section === 'container-safety' && <ContainerSafetyPanel />}
    </div>
  );
};
