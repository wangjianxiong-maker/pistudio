"use client";

import "./office-home.css";
import { useState } from "react";

const preference = "pistudio:hide-office-suggestions";
const tasks = [
  ["帮我整理会议纪要，列出需要跟进的事项", "请根据会议记录整理会议纪要，提炼关键决定、分歧和待办事项。用表格列出负责人、截止时间和下一步，未明确的信息标为待确认。", "M8 4H5v17h14V4h-3 M8 3h8v4H8z M8 12h8 M8 16h5"],
  ["分析这份表格，找出趋势和异常数据", "请分析我提供的表格，先核对字段、单位和缺失值，再总结关键指标的变化趋势，标出异常数据和对应行号，最后给出一页分析摘要。", "M3 20h18 M5 16v-5h3v5z M11 16V4h3v12z M17 16V8h3v8z"],
  ["把现有材料做成一份工作汇报 PPT", "请根据现有材料制作一份工作汇报 PPT，按工作目标、关键成果、问题与风险、下一步计划组织。每页突出一个结论，保留数据来源，缺少的信息请先向我确认。", "M3 4h18v13H3z M12 17v4 M8 21l4-4 4 4 M6 13l4-4 3 2 4-4"],
  ["帮我整理本周的工作，写一份周报", "请根据本周的工作记录写一份简洁的周报，分为已完成事项、进展与风险、下周计划。突出能核实的成果和需要协调的资源。", "M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 15l3 3 5-5"],
  ["对比两版文档，标出重要变化", "请对比我提供的两版文档，按章节列出新增、删除和修改的内容，标明原文位置，优先说明影响时间、费用和交付范围的变化。", "M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h6"],
  ["起草一封跟进项目进度的邮件", "请根据项目资料，起草一封发给合作方的进度跟进邮件。说明目前进展、待确认事项和期望反馈时间，语气自然礼貌，并提供邮件主题。只生成草稿。", "M3 5h18v14H3z M3 6l9 7 9-7"],
  ["梳理今天的待办事项，安排工作顺序", "请将今天的待办事项按紧急程度、影响和依赖关系排序，给出上午和下午的时间安排，并标明可推迟或可委派的事项。", "M9 6h12 M9 12h12 M9 18h12 M3 5l1 1 2-2 M3 11l1 1 2-2 M3 17l1 1 2-2"],
  ["从长文档中提炼一页摘要", "请阅读我提供的文档，提炼一页摘要，包括核心结论、关键数字、证据和下一步行动。为每条重要结论标出对应章节或页码。", "M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h4"],
  ["整理费用明细，检查重复和漏填项", "请按日期和类别整理费用明细，汇总各类金额，标出疑似重复、金额异常和信息缺失的记录。保留原始文件，另存一份核对表。", "M4 4h16v16H4z M4 9h16 M4 14h16 M10 9v11"],
] as const;

export function OfficeSuggestions({ mobile, onPick }: { mobile: boolean; onPick: (prompt: string) => void }) {
  const [batch, setBatch] = useState(0);
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(preference) === "1"; } catch { return false; }
  });
  function toggle() {
    if (!hidden && !window.confirm("关闭任务推荐？之后可以在输入框下方重新开启。")) return;
    try { localStorage.setItem(preference, hidden ? "0" : "1"); } catch { /* Storage may be unavailable. */ }
    setHidden(!hidden);
  }
  return <section className="office-suggestions" aria-label="试试这些任务" style={{ marginInline: mobile ? 16 : 48 }}>
    <div>
      <header>
        {hidden ? <button onClick={toggle}>显示任务推荐</button> : <>
          <span>试试这些任务</span>
          <button onClick={() => setBatch((batch + 3) % tasks.length)}>换一批</button>
          <button aria-label="关闭任务推荐" onClick={toggle}><svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg></button>
        </>}
      </header>
      {!hidden && tasks.slice(batch, batch + 3).map(([label, prompt, path]) => (
        <button key={label} type="button" onClick={() => onPick(prompt)}>
          <svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true"><path d={path} /></svg>
          {label}
        </button>
      ))}
    </div>
  </section>;
}
