import React from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { CONFIGURATOR_SECTIONS } from '../../../../domain/cableConfigurator/cableConfiguratorFields';
import type { ConfiguratorVerdict, SectionStatus } from '../../../../domain/cableConfigurator/cableConfiguratorEngine';

/** Section progress: a step is ticked only when its required fields are filled and it has no error (legacy sectionState). */
export const ConfiguratorStepStrip: React.FC<{ sections: SectionStatus[]; verdict: ConfiguratorVerdict; pending?: boolean }> = ({
  sections,
  verdict,
  pending = false,
}) => {
  const valid = !pending && (verdict === 'EXISTING_MATCH' || verdict === 'VALID_NEW_DESIGN');
  return (
    <nav aria-label="Configurator steps" className="px-3 py-2 rounded-panel border border-slate-200/80 bg-white overflow-x-auto">
      <ol className="flex items-center gap-1.5 min-w-max text-[12px]">
        {CONFIGURATOR_SECTIONS.map((section, index) => {
          const done = sections.find((s) => s.section === section.id)?.complete ?? false;
          return (
            <li key={section.id} className="flex items-center gap-1.5">
              <a href={`#cfg-section-${section.id}`} className="flex items-center gap-1.5 hover:text-brand-700">
                <span
                  className={`w-5 h-5 rounded-chip flex items-center justify-center text-[10px] font-bold tabular-nums ${
                    done ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500 border border-slate-200'
                  }`}
                >
                  {done ? <Check className="h-3 w-3" /> : index + 1}
                </span>
                <span className={done ? 'font-semibold text-slate-900' : 'text-slate-500'}>{section.step}</span>
              </a>
              <ChevronRight className="h-3.5 w-3.5 text-slate-300" />
            </li>
          );
        })}
        <li className="flex items-center gap-1.5">
          <span
            className={`w-5 h-5 rounded-chip flex items-center justify-center text-[10px] font-bold ${
              valid ? 'bg-success-600 text-white' : 'bg-slate-100 text-slate-500 border border-slate-200'
            }`}
          >
            {valid ? <Check className="h-3 w-3" /> : 8}
          </span>
          <span className={valid ? 'font-semibold text-slate-900' : 'text-slate-500'}>Validation Result</span>
        </li>
      </ol>
    </nav>
  );
};
