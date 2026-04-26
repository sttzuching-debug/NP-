import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

export async function getSchedulingAdvice(scheduleData: string) {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: `
      你是一個醫院護理排班專家。
      以下是當前的排班數據（JSON 格式）：
      ${scheduleData}

      規則如下：
      1. 每日休假人數上限 3 人。
      2. 班別轉換限制：大夜班後不得連白班/小夜（須休一天）；小夜班後不得連白班（須休一天）。
      3. 連續工作不得超過 6 天。
      4. 考量勞基法一例一休。

      請分析此排班表，並提供具體建議：
      - 哪些天休假人數過多（超過 3 人）？建議如何調整？
      - 哪些地方違反了班別接續規則？
      - 如果當天有 4 個人要休假，請給出明確的調班策略。
      - 請務必尊重人員設定的「不開工日期（unavailableDates）」，除非極度必要否則不應排班。
      - 優先安排人員的「喜好班別（preferredShifts）」。
      - 考慮人員的「當前工時」，如果離 168 小時目標太遠，建議增減班次。
      
      請用繁體中文回答，語氣要專業且友善。
      `
    });

    return response.text;
  } catch (error) {
    console.error("AI Advice Error:", error);
    return "無法取得 AI 建議，請稍後再試。";
  }
}
