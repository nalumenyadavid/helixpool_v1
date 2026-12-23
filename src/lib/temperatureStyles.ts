import type { TemperatureRegime } from '../types';

export interface TempRegimeStyle {
  label: string;
  shortLabel: string;
  symbol: string;
  cardClass: string;
  headerClass: string;
  textClass: string;
}

export const TEMP_REGIME_STYLES: Record<TemperatureRegime, TempRegimeStyle> = {
  ambient: {
    label: 'Ambient (15–25°C)',
    shortLabel: 'Ambient',
    symbol: '○',
    cardClass: 'border-slate-300 bg-white',
    headerClass: 'bg-slate-100 border-b border-slate-200 text-slate-900',
    textClass: 'text-slate-800',
  },
  '4C': {
    label: '4°C Refrigerated',
    shortLabel: '4°C',
    symbol: '❄',
    cardClass: 'border-cyan-400 bg-cyan-50/40',
    headerClass: 'bg-cyan-100 border-b border-cyan-300 text-cyan-950',
    textClass: 'text-cyan-900',
  },
  minus20: {
    label: '−20°C Frozen',
    shortLabel: '−20°C',
    symbol: '❄❄',
    cardClass: 'border-blue-400 bg-blue-50/40',
    headerClass: 'bg-blue-100 border-b border-blue-300 text-blue-950',
    textClass: 'text-blue-900',
  },
  minus80: {
    label: '−80°C Ultra-Cold',
    shortLabel: '−80°C',
    symbol: '❄❄❄',
    cardClass: 'border-indigo-500 bg-indigo-50/45',
    headerClass: 'bg-indigo-100 border-b border-indigo-300 text-indigo-950',
    textClass: 'text-indigo-900',
  },
  dry_ice: {
    label: 'Dry Ice (UN1845)',
    shortLabel: 'Dry Ice',
    symbol: '◆',
    cardClass: 'border-violet-500 bg-violet-50/45',
    headerClass: 'bg-violet-100 border-b border-violet-300 text-violet-950',
    textClass: 'text-violet-900',
  },
  unknown: {
    label: 'Unknown Temperature',
    shortLabel: 'Unknown',
    symbol: '!',
    cardClass: 'border-red-500 bg-red-50/60',
    headerClass: 'bg-red-100 border-b border-red-300 text-red-950',
    textClass: 'text-red-900',
  },
};
