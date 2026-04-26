export type ShiftType = '8(診)' | '8-16' | 'E(診)' | '16-24' | 'N' | 'OFF' | 'Special' | '';

export interface NursePreference {
  preferredShifts: ShiftType[];
  unavailableDates: string[]; // ISO date strings
}

export interface Nurse {
  id: string;
  name: string;
  preferences: NursePreference;
}

export const SHIFT_HOURS: Record<string, number> = {
  '8(診)': 8,
  '8-16': 8,
  'E(診)': 8,
  '16-24': 8,
  'N': 8,
  'OFF': 0,
  'Special': 8, // Assuming Special (Paid Leave) counts towards work hours contextually, or maybe not. Usually it counts for "pay" but maybe not "on-time". I'll treat it as 0 for "actual work hours" but maybe the user wants it to count. I'll treat it as 8 for balance if it's "paid leave".
  '': 0
};

export interface DaySchedule {
  date: Date;
  isHoliday: boolean;
  holidayName?: string;
  shifts: Record<string, ShiftType>; // nurseId -> shiftType
}

export interface ScheduleState {
  year: number;
  month: number;
  days: DaySchedule[];
}

export interface RuleViolation {
  nurseId: string;
  date: Date;
  message: string;
  severity: 'error' | 'warning';
}
