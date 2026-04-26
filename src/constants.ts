import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const NURSE_NAMES = [
  '哲寧', '毓錚', '芷芸', '惠英', '耀文', '銘文', '昱淇', '嘉蓉'
];

export const SHIFT_TYPES: { value: string; label: string; color: string }[] = [
  { value: '8(診)', label: '白班 (診)', color: 'bg-blue-50 text-blue-700 border-blue-200' },
  { value: '8-16', label: '白班 (8-16)', color: 'bg-blue-100 text-blue-800 border-blue-300' },
  { value: 'E(診)', label: '小夜 (診)', color: 'bg-orange-50 text-orange-700 border-orange-200' },
  { value: '16-24', label: '小夜 (16-24)', color: 'bg-orange-100 text-orange-800 border-orange-300' },
  { value: 'N', label: '大夜 (N)', color: 'bg-indigo-100 text-indigo-700 border-indigo-200' },
  { value: 'OFF', label: '休假', color: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'Special', label: '特休', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
];

export const SHIFT_TRANSITION_RULES = {
  // Rule: N cannot skip to Day or Small Night immediately. Need 1 day rest.
  'N': { forbiddenNext: ['8(診)', '8-16', 'E(診)', '16-24'], minRest: 1 },
  // Rule: E cannot skip to Day immediately. Need 1 day rest.
  'E(診)': { forbiddenNext: ['8(診)', '8-16'], minRest: 1 },
  '16-24': { forbiddenNext: ['8(診)', '8-16'], minRest: 1 },
};
