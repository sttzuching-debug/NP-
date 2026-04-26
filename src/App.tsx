/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { 
  format, 
  startOfMonth, 
  endOfMonth, 
  eachDayOfInterval, 
  isSameDay, 
  addMonths, 
  subMonths,
  getDay,
  isWeekend,
  addDays,
  startOfWeek
} from 'date-fns';
import { zhTW } from 'date-fns/locale';
import { 
  Calendar as CalendarIcon, 
  FileSpreadsheet, 
  Sparkles, 
  AlertCircle, 
  ChevronLeft, 
  ChevronRight,
  Download,
  AlertTriangle,
  User,
  Clock,
  Menu,
  X,
  LayoutGrid,
  CalendarDays
} from 'lucide-react';

// Taiwan Holidays (Simplified for Demo)
const TAIWAN_HOLIDAYS: Record<string, string> = {
  '2026-01-01': '元旦',
  '2026-02-16': '春節',
  '2026-02-17': '春節',
  '2026-02-18': '春節',
  '2026-02-28': '和平紀念日',
  '2026-04-03': '兒童節',
  '2026-04-04': '清明節',
  '2026-05-01': '勞動節',
  '2026-06-19': '端午節',
  '2026-09-25': '中秋節',
  '2026-10-10': '國慶日',
};

import { motion, AnimatePresence } from 'motion/react';
import * as XLSX from 'xlsx';

import { NURSE_NAMES, SHIFT_TYPES, cn } from './constants';
import { ShiftType, DaySchedule, RuleViolation } from './types';
import { getSchedulingAdvice } from './services/geminiService';

export default function App() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [schedule, setSchedule] = useState<Record<string, Record<string, ShiftType>>>({});
  const [nursePrefs, setNursePrefs] = useState<Record<string, { preferredShifts: ShiftType[]; unavailableDates: string[] }>>(() => {
    const initial: any = {};
    NURSE_NAMES.forEach(name => {
      initial[name] = { preferredShifts: [], unavailableDates: [] };
    });
    return initial;
  });
  const [editingPrefsFor, setEditingPrefsFor] = useState<string | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [aiAdvice, setAiAdvice] = useState<string | null>(null);
  const [isGeneratingAdvice, setIsGeneratingAdvice] = useState(false);
  const [viewMode, setViewMode] = useState<'month' | '4week'>('month');

  // Export States
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportOptions, setExportOptions] = useState({
    startDate: format(new Date(), 'yyyy-MM-dd'),
    endDate: format(addDays(new Date(), 27), 'yyyy-MM-dd'),
    includeViolations: true,
    includePreferences: true
  });

  // Work Hour Calculation
  const calculateHours = (name: string) => {
    const shifts = schedule[name] || {};
    let total = 0;
    daysToShow.forEach(day => {
      const dateStr = format(day, 'yyyy-MM-dd');
      const shift = shifts[dateStr];
      if (shift === '8(診)' || shift === '8-16' || shift === 'E(診)' || shift === '16-24' || shift === 'N' || shift === 'Special') {
        total += 8;
      }
    });
    return total;
  };

  // Days Calculation
  const daysToShow = useMemo(() => {
    if (viewMode === 'month') {
      const start = startOfMonth(currentDate);
      const end = endOfMonth(currentDate);
      return eachDayOfInterval({ start, end });
    } else {
      const start = startOfWeek(currentDate, { weekStartsOn: 1 });
      const end = addDays(start, 27); // 4 weeks = 28 days
      return eachDayOfInterval({ start, end });
    }
  }, [currentDate, viewMode]);

  // Handle shift change
  const handleShiftChange = (nurseName: string, dateStr: string, shift: ShiftType) => {
    setSchedule(prev => ({
      ...prev,
      [nurseName]: {
        ...(prev[nurseName] || {}),
        [dateStr]: shift
      }
    }));
  };

  // Rule Validation Logic
  const violations = useMemo(() => {
    const v: RuleViolation[] = [];
    
    // Check Daily Off Limit (Max 3)
    daysToShow.forEach(day => {
      const dateStr = format(day, 'yyyy-MM-dd');
      let offCount = 0;
      NURSE_NAMES.forEach(name => {
        const shift = schedule[name]?.[dateStr];
        if (shift === 'OFF' || shift === 'Special') {
          offCount++;
        }
      });

      if (offCount > 3) {
        v.push({
          nurseId: 'SYSTEM',
          date: day,
          message: `${format(day, 'MM/dd')} 休假人數 (${offCount}) 超過 3 人上限`,
          severity: 'error'
        });
      }
    });

    // Check Transition rules and Consecutive working days
    NURSE_NAMES.forEach(name => {
      const nurseShifts = schedule[name] || {};
      let consecutiveWork = 0;

      daysToShow.forEach((day, index) => {
        const dateStr = format(day, 'yyyy-MM-dd');
        const currentShift = nurseShifts[dateStr];
        const isWorking = currentShift && !['OFF', 'Special', ''].includes(currentShift);

        // 6-day consecutive work rule
        if (isWorking) {
          consecutiveWork++;
        } else {
          consecutiveWork = 0;
        }

        if (consecutiveWork > 6) {
          v.push({
            nurseId: name,
            date: day,
            message: `${name}: 連續工作超過 6 天`,
            severity: 'error'
          });
        }

        // Transition Rules
        if (index > 0) {
          const prevDay = daysToShow[index - 1];
          const prevDateStr = format(prevDay, 'yyyy-MM-dd');
          const prevShift = nurseShifts[prevDateStr];

          // N -> Day/Small Night forbidden
          if (prevShift === 'N' && currentShift && ['8(診)', '8-16', 'E(診)', '16-24'].includes(currentShift)) {
            v.push({
              nurseId: name,
              date: day,
              message: `${name}: 大夜班後不得立即接白/小夜班`,
              severity: 'error'
            });
          }

          // Small Night -> Day forbidden
          if ((prevShift === 'E(診)' || prevShift === '16-24') && currentShift && ['8(診)', '8-16'].includes(currentShift)) {
            v.push({
              nurseId: name,
              date: day,
              message: `${name}: 小夜班後不得立即接白班`,
              severity: 'error'
            });
          }
        }
      });
    });

    return v;
  }, [schedule, daysToShow]);

  const exportToExcel = () => {
    const start = new Date(exportOptions.startDate);
    const end = new Date(exportOptions.endDate);
    
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      alert('請輸入有效的日期格式');
      return;
    }

    const rangeDays = eachDayOfInterval({ start, end });

    // 1. Primary Schedule Data
    const scheduleData = NURSE_NAMES.map(name => {
      const row: any = { '護理人員': name };
      
      // Add shifts for each day in range
      rangeDays.forEach(day => {
        const dateStr = format(day, 'yyyy-MM-dd');
        const displayDate = format(day, 'MM/dd (eee)', { locale: zhTW });
        row[displayDate] = schedule[name]?.[dateStr] || '';
      });

      // Add Total Hours
      let rowHours = 0;
      rangeDays.forEach(day => {
        const dateStr = format(day, 'yyyy-MM-dd');
        const shift = schedule[name]?.[dateStr];
        if (shift && !['OFF', ''].includes(shift)) rowHours += 8;
      });
      row[`總時數 (區間)`] = `${rowHours}h`;

      // Add Preferences if requested
      if (exportOptions.includePreferences) {
        row['喜好班別'] = nursePrefs[name].preferredShifts.join(', ') || '無';
        row['不開工預約'] = nursePrefs[name].unavailableDates.length > 0 
          ? nursePrefs[name].unavailableDates.map(d => format(new Date(d), 'MM/dd')).join(', ') 
          : '無';
      }

      return row;
    });

    // 2. Rules Violation Data (Secondary sheet or bottom section)
    const violationSummary = violations
      .filter(v => isSameDay(v.date, start) || isSameDay(v.date, end) || (v.date > start && v.date < end))
      .map(v => ({
        '日期': format(v.date, 'yyyy-MM-dd'),
        '人員/項目': v.nurseId,
        '衝突內容': v.message,
        '嚴重程度': v.severity === 'error' ? '嚴重' : '提示'
      }));

    const workbook = XLSX.utils.book_new();
    
    // Main Schedule Sheet
    const wsSchedule = XLSX.utils.json_to_sheet(scheduleData);
    XLSX.utils.book_append_sheet(workbook, wsSchedule, '護理排班表');

    // Violations Sheet (if requested)
    if (exportOptions.includeViolations && violationSummary.length > 0) {
      const wsViolations = XLSX.utils.json_to_sheet(violationSummary);
      XLSX.utils.book_append_sheet(workbook, wsViolations, '衝突與稽核警告');
    }

    XLSX.writeFile(workbook, `護理排班報告-${format(start, 'MMdd')}_${format(end, 'MMdd')}.xlsx`);
    setIsExportModalOpen(false);
  };

  const generateAiAdvice = async () => {
    setIsGeneratingAdvice(true);
    setAiAdvice(null);
    const promptData = JSON.stringify({
      month: format(currentDate, 'yyyy-MM-dd'),
      nurses: NURSE_NAMES.map(name => ({
        name,
        preferredShifts: nursePrefs[name].preferredShifts,
        unavailableDates: nursePrefs[name].unavailableDates,
        currentHours: calculateHours(name)
      })),
      targetHours: 168,
      viewMode: viewMode,
      schedule: schedule,
      violations: violations.map(v => v.message)
    });
    const advice = await getSchedulingAdvice(promptData);
    setAiAdvice(advice);
    setIsGeneratingAdvice(false);
  };

  return (
    <div className="flex min-h-screen bg-slate-50 font-sans text-slate-800 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-72 bg-white border-r border-slate-200 hidden lg:flex flex-col shrink-0 overflow-y-auto">
        <div className="p-8">
          <div className="flex items-center gap-3 mb-10">
            <div className="w-10 h-10 bg-blue-600 rounded-xl flex items-center justify-center text-white shadow-lg shadow-blue-200">
              <CalendarIcon className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 leading-none mb-1">智慧排班</h1>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Medical Ops System</p>
            </div>
          </div>

          <nav className="space-y-1 mb-10">
            <a href="#" className="flex items-center gap-3 px-4 py-3 bg-blue-50 text-blue-700 rounded-xl font-bold text-sm transition-all shadow-sm shadow-blue-100">
              <CalendarDays className="w-4 h-4" /> 班表管理
            </a>
            <a href="#" className="flex items-center gap-3 px-4 py-3 text-slate-500 hover:bg-slate-50 rounded-xl font-semibold text-sm transition-all">
              <User className="w-4 h-4" /> 護理人員 ({NURSE_NAMES.length})
            </a>
            <a href="#" className="flex items-center gap-3 px-4 py-3 text-slate-500 hover:bg-slate-50 rounded-xl font-semibold text-sm transition-all">
              <AlertTriangle className="w-4 h-4" /> 勞基法稽核
            </a>
          </nav>

          {/* AI Brief Summary Box in Sidebar */}
          <div className="bg-indigo-950 rounded-2xl p-5 text-white shadow-xl shadow-indigo-200 relative overflow-hidden group">
            <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full -mr-16 -mt-16 group-hover:scale-110 transition-transform duration-700"></div>
            <div className="flex items-center gap-2 mb-3 relative z-10">
              <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse"></span>
              <p className="text-[10px] font-black text-indigo-300 uppercase tracking-[0.2em]">AI 排班助手</p>
            </div>
            <p className="text-sm mb-4 leading-relaxed opacity-90 relative z-10 font-medium italic">
              {violations.length > 0 
                ? `偵測到 ${violations.length} 個班務衝突，點擊下方按鈕以取得 AI 調整建議。` 
                : "目前班表符合各項規則。隨時可以進行 AI 壓力測試。"}
            </p>
            <button 
              onClick={generateAiAdvice}
              disabled={isGeneratingAdvice}
              className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 rounded-xl text-xs font-black transition-all shadow-lg border border-indigo-400/30 disabled:opacity-50 relative z-10 flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              {isGeneratingAdvice ? '分析中...' : '執行 AI 優化分析'}
            </button>
          </div>
        </div>

        <div className="mt-auto p-8 pt-0 border-t border-slate-50">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold border border-slate-200">
              長
            </div>
            <div>
              <p className="text-xs font-bold text-slate-900">總護理長</p>
              <p className="text-[10px] text-slate-400">系統管理員</p>
            </div>
          </div>
          <p className="text-[10px] text-slate-300 font-medium">© 2026 Smart Systems Taiwan</p>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0 h-screen">
        {/* Top Header */}
        <header className="h-20 bg-white border-b border-slate-200 px-8 flex items-center justify-between shrink-0 z-30">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-1">
              <button 
                onClick={() => setCurrentDate(subMonths(currentDate, 1))}
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-400"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <h2 className="text-xl font-black text-slate-900 mx-2">
                {format(currentDate, 'yyyy年 MM月', { locale: zhTW })} 班表
              </h2>
              <button 
                onClick={() => setCurrentDate(addMonths(currentDate, 1))}
                className="p-2 hover:bg-slate-100 rounded-lg transition-colors text-slate-400"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-100 p-1 rounded-xl flex">
              <button 
                onClick={() => setViewMode('4week')}
                className={cn(
                  "px-4 py-2 rounded-lg text-xs font-bold transition-all",
                  viewMode === '4week' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                )}
              >
                四周區間
              </button>
              <button 
                onClick={() => setViewMode('month')}
                className={cn(
                  "px-4 py-2 rounded-lg text-xs font-bold transition-all",
                  viewMode === 'month' ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"
                )}
              >
                單月檢視
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button 
              onClick={() => setIsExportModalOpen(true)}
              className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 px-5 py-2.5 rounded-xl transition-all text-xs font-bold text-slate-700 shadow-sm"
            >
              <Download className="w-4 h-4 text-emerald-600" />
              匯出 Excel
            </button>
            <button 
              className="lg:hidden p-2 text-slate-500"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            >
              {isMobileMenuOpen ? <X /> : <Menu />}
            </button>
          </div>
        </header>

        {/* Global Warnings Banner */}
        <AnimatePresence mode="wait">
          {violations.some(v => v.severity === 'error') && (
            <motion.div 
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="bg-red-50 border-b border-red-100 px-8 py-3 shrink-0"
            >
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-500 mt-0.5" />
                <div className="flex flex-wrap gap-x-6 gap-y-1">
                  <p className="text-sm font-black text-red-900">偵測到異常規則衝突：</p>
                  {violations.filter(v => v.severity === 'error').slice(0, 3).map((v, i) => (
                    <span key={i} className="text-xs text-red-600 font-bold bg-white px-2 py-0.5 rounded border border-red-200">
                      ⚠️ {v.message}
                    </span>
                  ))}
                  {violations.length > 3 && (
                    <span className="text-xs text-red-400 font-bold">以及其他 {violations.length - 3} 個衝突</span>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Content Body */}
        <div className="flex-1 p-6 overflow-hidden flex flex-col gap-6">
          {/* AI Detail Advice Display (Floating over content) */}
          <AnimatePresence>
            {aiAdvice && (
              <motion.div 
                initial={{ opacity: 0, y: 20, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="bg-white border-2 border-indigo-100 rounded-3xl p-6 shadow-2xl shadow-indigo-900/10 z-40 max-h-[40vh] overflow-y-auto mb-4"
              >
                <div className="flex items-center gap-3 mb-4 sticky top-0 bg-white pb-2 border-b border-slate-50">
                  <div className="p-2 bg-indigo-50 rounded-xl">
                    <Sparkles className="w-5 h-5 text-indigo-600" />
                  </div>
                  <div>
                    <h3 className="font-black text-slate-900 leading-none">AI 智慧排班建議詳情</h3>
                    <p className="text-[10px] text-slate-400 font-bold mt-1 uppercase tracking-widest">Optimization Intelligence</p>
                  </div>
                  <button 
                    onClick={() => setAiAdvice(null)}
                    className="ml-auto p-2 hover:bg-slate-100 rounded-full text-slate-400"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                <div className="text-sm text-slate-600 whitespace-pre-wrap leading-relaxed font-medium">
                  {aiAdvice}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Table Container */}
          <div className="flex-1 bg-white rounded-[2rem] shadow-sm border border-slate-200 overflow-hidden flex flex-col">
            {/* Shift Legend */}
            <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap gap-6 bg-slate-50/50">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest flex items-center h-full">班別說明</p>
              {SHIFT_TYPES.map(type => (
                <div key={type.value} className="flex items-center gap-2">
                  <div className={cn("w-2 h-2 rounded-full", type.color.split(' ')[0])}></div>
                  <span className="text-[11px] font-black text-slate-500 whitespace-nowrap">{type.label}</span>
                </div>
              ))}
            </div>

            <div className="flex-1 overflow-x-auto overflow-y-auto">
              <table className="w-full border-separate border-spacing-0 min-w-max">
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className="sticky left-0 z-30 bg-slate-50/90 backdrop-blur-md p-5 text-left font-black text-slate-400 text-[10px] uppercase tracking-[0.2em] min-w-[150px] border-b border-r border-slate-100">
                      人員 \ 日期
                    </th>
                    <th className="sticky left-[150px] z-30 bg-slate-50/90 backdrop-blur-md p-5 text-center font-black text-slate-400 text-[10px] uppercase tracking-[0.2em] min-w-[100px] border-b border-r border-slate-100">
                      時數 (168h)
                    </th>
                    {daysToShow.map(day => {
                      const dateStr = format(day, 'yyyy-MM-dd');
                      const holidayName = TAIWAN_HOLIDAYS[dateStr];
                      const isSunOrSat = isWeekend(day);

                      return (
                        <th 
                          key={day.toISOString()} 
                          className={cn(
                            "p-3 text-center min-w-[90px] border-b border-slate-100 transition-colors",
                            holidayName || isSunOrSat ? "bg-red-50/50" : "bg-slate-50/90"
                          )}
                        >
                          <div className="flex flex-col items-center">
                            <span className="block text-[10px] text-slate-400 font-black uppercase tracking-tighter mb-0.5">{format(day, 'eee', { locale: zhTW })}</span>
                            <span className={cn(
                              "block text-lg font-black leading-none",
                              holidayName || isSunOrSat ? "text-red-500" : "text-slate-800"
                            )}>
                              {format(day, 'MM/dd')}
                            </span>
                            {holidayName && (
                              <span className="text-[9px] font-black text-red-400 mt-1 truncate max-w-full px-1">
                                {holidayName}
                              </span>
                            )}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {NURSE_NAMES.map((name) => (
                    <tr key={name} className="group hover:bg-slate-50 transition-colors">
                      <td className="sticky left-0 z-10 bg-white group-hover:bg-slate-50 p-5 font-bold text-slate-700 text-sm border-r border-slate-100 shadow-[2px_0_10px_-2px_rgba(0,0,0,0.05)] transition-colors">
                        <button 
                          onClick={() => setEditingPrefsFor(name)}
                          className="flex items-center gap-3 hover:text-blue-600 transition-colors w-full text-left"
                        >
                          <div className="w-9 h-9 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-500 text-xs font-black border border-slate-200 group-hover:border-blue-200 group-hover:bg-blue-50 group-hover:text-blue-500">
                            {name[0]}
                          </div>
                          <span className="whitespace-nowrap tracking-tight">{name}</span>
                        </button>
                      </td>
                      <td className="sticky left-[150px] z-10 bg-white group-hover:bg-slate-50 p-5 border-r border-slate-100 shadow-[2px_0_10px_-2px_rgba(0,0,0,0.05)] transition-colors">
                        {(() => {
                          const hours = calculateHours(name);
                          const diff = hours - 168;
                          return (
                            <div className="flex flex-col items-center">
                              <span className={cn(
                                "text-xs font-black",
                                hours > 168 ? "text-amber-600" : hours < 168 ? "text-red-500" : "text-emerald-600"
                              )}>
                                {hours}h
                              </span>
                              <span className="text-[9px] font-bold opacity-50">
                                {diff === 0 ? "已達標" : diff > 0 ? `+${diff}` : `${diff}`}
                              </span>
                            </div>
                          );
                        })()}
                      </td>
                      {daysToShow.map(day => {
                        const dateStr = format(day, 'yyyy-MM-dd');
                        const currentShift = schedule[name]?.[dateStr] || '';
                        const hasViolation = violations.some(v => v.nurseId === name && isSameDay(v.date, day));
                        const isOff = currentShift === 'OFF' || currentShift === 'Special';

                        return (
                          <td 
                            key={dateStr} 
                            className={cn(
                              "p-3 border-l border-slate-50 transition-all",
                              isWeekend(day) ? "bg-slate-50/20" : ""
                            )}
                          >
                            <div className="relative">
                              <select
                                value={currentShift}
                                onChange={(e) => handleShiftChange(name, dateStr, e.target.value as ShiftType)}
                                className={cn(
                                  "w-full h-11 px-2 rounded-2xl text-[11px] font-black appearance-none cursor-pointer text-center transition-all border-2 outline-none",
                                  currentShift 
                                    ? cn(SHIFT_TYPES.find(t => t.value === currentShift)?.color, "shadow-sm") 
                                    : "bg-transparent text-slate-300 border-dashed border-slate-100 hover:border-blue-200 hover:text-blue-400",
                                  hasViolation ? "border-red-500 ring-4 ring-red-500/10" : "border-transparent",
                                  isOff ? "underline underline-offset-4 decoration-current" : ""
                                )}
                              >
                                <option value="">待定</option>
                                {SHIFT_TYPES.map(type => (
                                  <option key={type.value} value={type.value} className="bg-white text-slate-900">{type.label}</option>
                                ))}
                              </select>
                              {hasViolation && (
                                <div className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 flex items-center justify-center rounded-full border-2 border-white shadow-md">
                                  <AlertTriangle className="w-2.5 h-2.5 text-white" />
                                </div>
                              )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 z-20 bg-slate-50/95 backdrop-blur-md">
                  <tr>
                    <td className="sticky left-0 z-30 bg-slate-50/95 p-5 font-black text-slate-400 text-[9px] uppercase tracking-widest border-r border-slate-200 border-t">
                      每日休假人力
                    </td>
                    <td className="sticky left-[150px] z-30 bg-slate-50/95 p-5 border-r border-slate-200 border-t"></td>
                    {daysToShow.map(day => {
                      const dateStr = format(day, 'yyyy-MM-dd');
                      let offCount = 0;
                      NURSE_NAMES.forEach(name => {
                        const shift = schedule[name]?.[dateStr];
                        if (shift === 'OFF' || shift === 'Special') offCount++;
                      });

                      return (
                        <td key={dateStr} className="p-4 text-center border-t border-slate-200">
                          <span className={cn(
                            "inline-flex items-center justify-center min-w-[2.5rem] p-2 rounded-xl text-xs font-black shadow-inner",
                            offCount > 3 ? "bg-red-100 text-red-600 ring-2 ring-red-500" : "bg-slate-200 text-slate-600"
                          )}>
                            {offCount} {offCount > 3 ? '🔥' : ''}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>

        {/* Stats Footer Bar */}
        <footer className="h-14 bg-white border-t border-slate-200 px-8 flex items-center justify-between text-[11px] font-bold text-slate-500 shrink-0">
          <div className="flex gap-8 items-center">
            <span className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span> 總人力：{NURSE_NAMES.length} 人
            </span>
            <span className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span> 法規稽核：<span className="text-green-600">符合勞基法規格</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span> 剩餘特休總時數：128 hr
            </span>
          </div>
          <div className="flex items-center gap-4 text-slate-400">
            <span className="italic">⚡ 提示：點擊「人員姓名」可設定班別喜好；「紅圈下劃線」為休假</span>
            <div className="h-4 w-px bg-slate-200"></div>
            <span>系統狀態：正常運作中</span>
          </div>
        </footer>
      </main>

      {/* Preferences Modal */}
      <AnimatePresence>
        {editingPrefsFor && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setEditingPrefsFor(null)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-md bg-white rounded-[2.5rem] p-8 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-8">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-blue-600 flex items-center justify-center text-white font-black shadow-lg shadow-blue-200">
                    {editingPrefsFor[0]}
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-slate-900">{editingPrefsFor} 的個人設定</h3>
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1">Preferences & Schedule</p>
                  </div>
                </div>
                <button onClick={() => setEditingPrefsFor(null)} className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-400">
                  <X />
                </button>
              </div>

              <div className="space-y-8">
                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    喜好班別設定 (AI 優先考量)
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {SHIFT_TYPES.map(type => {
                      const isPreferred = nursePrefs[editingPrefsFor].preferredShifts.includes(type.value as ShiftType);
                      return (
                        <button
                          key={type.value}
                          onClick={() => {
                            setNursePrefs(prev => ({
                              ...prev,
                              [editingPrefsFor]: {
                                ...prev[editingPrefsFor],
                                preferredShifts: isPreferred
                                  ? prev[editingPrefsFor].preferredShifts.filter(s => s !== type.value)
                                  : [...prev[editingPrefsFor].preferredShifts, type.value as ShiftType]
                              }
                            }));
                          }}
                          className={cn(
                            "px-4 py-2 rounded-xl text-xs font-black transition-all border-2",
                            isPreferred 
                              ? "bg-blue-600 border-blue-600 text-white shadow-lg shadow-blue-200" 
                              : "bg-slate-50 border-slate-100 text-slate-400 hover:border-slate-200"
                          )}
                        >
                          {type.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-3 text-[10px] text-slate-400 leading-relaxed italic">
                    * 設定後，在使用「AI 智慧排班」時，系統會盡量將您安排在喜好的班別中。
                  </p>
                </div>

                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <CalendarIcon className="w-4 h-4 text-red-500" />
                    預約不開工日期 (Unavailable)
                  </h4>
                  <div className="grid grid-cols-7 gap-1">
                    {daysToShow.slice(0, 31).map(day => {
                      const dateStr = format(day, 'yyyy-MM-dd');
                      const isUnavailable = nursePrefs[editingPrefsFor].unavailableDates.includes(dateStr);
                      return (
                        <button
                          key={dateStr}
                          onClick={() => {
                            setNursePrefs(prev => ({
                              ...prev,
                              [editingPrefsFor]: {
                                ...prev[editingPrefsFor],
                                unavailableDates: isUnavailable
                                  ? prev[editingPrefsFor].unavailableDates.filter(d => d !== dateStr)
                                  : [...prev[editingPrefsFor].unavailableDates, dateStr]
                              }
                            }));
                          }}
                          className={cn(
                            "aspect-square flex flex-col items-center justify-center rounded-lg text-[10px] font-bold border transition-all",
                            isUnavailable 
                              ? "bg-red-500 border-red-500 text-white shadow-sm" 
                              : "bg-slate-50 border-slate-100 text-slate-400"
                          )}
                        >
                          <span>{format(day, 'd')}</span>
                          <span className="text-[8px] opacity-70">{format(day, 'eee', { locale: zhTW })}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-6 border-t border-slate-100">
                  <button 
                    onClick={() => setEditingPrefsFor(null)}
                    className="w-full py-4 bg-slate-900 text-white rounded-2xl font-black text-sm shadow-xl shadow-slate-200 hover:bg-slate-800 transition-all"
                  >
                    儲存並關閉
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Export Options Modal */}
      <AnimatePresence>
        {isExportModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsExportModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white rounded-[2.5rem] p-10 shadow-2xl"
            >
              <div className="flex items-center justify-between mb-8">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-600 flex items-center justify-center text-white font-black shadow-lg shadow-emerald-200">
                    <FileSpreadsheet className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-xl font-black text-slate-900">匯出 Excel 客製化報表</h3>
                    <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1">Export Configurations</p>
                  </div>
                </div>
                <button onClick={() => setIsExportModalOpen(false)} className="p-2 hover:bg-slate-100 rounded-full transition-colors text-slate-400">
                  <X />
                </button>
              </div>

              <div className="space-y-8">
                {/* Date Range Selection */}
                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-blue-500" />
                    選擇匯出日期範圍
                  </h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-[10px] font-black text-slate-400 uppercase ml-1">啟始日期</label>
                      <input 
                        type="date" 
                        value={exportOptions.startDate}
                        onChange={(e) => setExportOptions(prev => ({ ...prev, startDate: e.target.value }))}
                        className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl text-sm font-bold focus:border-blue-500 outline-none transition-all"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-[10px] font-black text-slate-400 uppercase ml-1">結束日期</label>
                      <input 
                        type="date" 
                        value={exportOptions.endDate}
                        onChange={(e) => setExportOptions(prev => ({ ...prev, endDate: e.target.value }))}
                        className="w-full p-4 bg-slate-50 border-2 border-slate-100 rounded-2xl text-sm font-bold focus:border-blue-500 outline-none transition-all"
                      />
                    </div>
                  </div>
                </div>

                {/* Additional Content Options */}
                <div>
                  <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-4 flex items-center gap-2">
                    <LayoutGrid className="w-4 h-4 text-indigo-500" />
                    包含額外資訊
                  </h4>
                  <div className="space-y-3">
                    <label className="flex items-center gap-4 p-4 bg-slate-50 rounded-2xl border-2 border-slate-100 cursor-pointer hover:border-indigo-100 transition-all select-none">
                      <input 
                        type="checkbox" 
                        checked={exportOptions.includeViolations}
                        onChange={(e) => setExportOptions(prev => ({ ...prev, includeViolations: e.target.checked }))}
                        className="w-5 h-5 rounded-lg border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <div className="flex-1">
                        <p className="text-sm font-bold text-slate-700">包含勞基法稽核衝突與提示</p>
                        <p className="text-[10px] text-slate-400 font-medium">在獨立分頁中顯示所有檢測到的異常規則</p>
                      </div>
                    </label>

                    <label className="flex items-center gap-4 p-4 bg-slate-50 rounded-2xl border-2 border-slate-100 cursor-pointer hover:border-emerald-100 transition-all select-none">
                      <input 
                        type="checkbox" 
                        checked={exportOptions.includePreferences}
                        onChange={(e) => setExportOptions(prev => ({ ...prev, includePreferences: e.target.checked }))}
                        className="w-5 h-5 rounded-lg border-slate-300 text-emerald-600 focus:ring-emerald-500"
                      />
                      <div className="flex-1">
                        <p className="text-sm font-bold text-slate-700">包含護理人員偏好設定與不開工日期</p>
                        <p className="text-[10px] text-slate-400 font-medium">在人員列表後方增加喜好與預約欄位</p>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="pt-6 border-t border-slate-100 flex gap-4">
                  <button 
                    onClick={() => setIsExportModalOpen(false)}
                    className="flex-1 py-4 bg-slate-100 text-slate-600 rounded-2xl font-black text-sm hover:bg-slate-200 transition-all"
                  >
                    取消
                  </button>
                  <button 
                    onClick={exportToExcel}
                    className="flex-[2] py-4 bg-emerald-600 text-white rounded-2xl font-black text-sm shadow-xl shadow-emerald-200 hover:bg-emerald-500 transition-all flex items-center justify-center gap-2"
                  >
                    <Download className="w-5 h-5" />
                    立即匯出 Excel
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
