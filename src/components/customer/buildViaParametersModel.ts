import type { ConfiguratorVerdict } from '../../domain/cableConfigurator/cableConfiguratorEngine';
import type { BadgeTone } from '../ui';
import { CONFIGURATOR_FIELDS, type ConfiguratorSelections } from '../../domain/cableConfigurator/cableConfiguratorFields';

/** Build via parameters (rc7): result card states of the canvas VipParams board. */
export type BuildResultStatus = 'CONFIGURATION_REQUIRED' | 'CHECKING' | 'EXISTING' | 'NEW' | 'INVALID';

export function parameterSetCount(sel: ConfiguratorSelections): number {
  return CONFIGURATOR_FIELDS.filter((f) => Boolean(sel[f.key])).length;
}

export function buildResultStatus(input: {
  verdict: ConfiguratorVerdict;
  pending: boolean;
  matchTotal: number;
  partialMatchTotal: number | null;
}): { status: BuildResultStatus; label: string; text: string; tone: BadgeTone } {
  const { verdict, pending, matchTotal, partialMatchTotal } = input;
  if (verdict === 'INVALID') {
    return {
      status: 'INVALID',
      label: 'Not a valid combination',
      text: 'These values cannot be combined. Change a parameter or clear one.',
      tone: 'error',
    };
  }
  if (verdict === 'EXISTING_MATCH' || (verdict !== 'INCOMPLETE' && !pending && matchTotal > 0)) {
    return {
      status: 'EXISTING',
      label: 'Existing cable',
      text: 'A released Energya cable matches these parameters. Select it to add it to your inquiry.',
      tone: 'info',
    };
  }
  if (verdict === 'VALID_NEW_DESIGN') {
    if (pending) {
      return { status: 'CHECKING', label: 'Checking the catalog', text: 'Looking for a released cable with these parameters…', tone: 'info' };
    }
    return {
      status: 'NEW',
      label: 'Valid new cable',
      text: 'No released cable matches. This is a valid combination: add it to a new-design request for the Technical Office.',
      tone: 'success',
    };
  }
  const still = partialMatchTotal != null ? `${partialMatchTotal} released cables still match. ` : '';
  return {
    status: 'CONFIGURATION_REQUIRED',
    label: 'Configuration required',
    text: `${still}Set family, voltage, conductor material, size, cores and the other required (*) parameters to finish.`,
    tone: 'info',
  };
}
