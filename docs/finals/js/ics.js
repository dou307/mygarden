(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SprintICS = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const SLOT_KICKOFF = {
    morning: { start: "08:00", end: "08:15", label: "上午" },
    afternoon: { start: "13:00", end: "13:15", label: "下午" },
    evening: { start: "19:00", end: "19:15", label: "晚间" },
  };

  function escapeText(value) {
    return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/\r\n/g, "\\n")
      .replace(/\n/g, "\\n")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,");
  }

  function fold(line) {
    const chunks = [];
    let current = "";
    const enc = new TextEncoder();
    for (const char of line) {
      if (enc.encode(current + char).length > 75) {
        chunks.push(current);
        current = ` ${char}`;
      } else {
        current += char;
      }
    }
    if (current) chunks.push(current);
    return chunks.join("\r\n");
  }

  function utcStamp(date = new Date()) {
    return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  }

  function addIsoDays(date, amount) {
    const match = String(date || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return date;
    const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + amount));
    return d.toISOString().slice(0, 10);
  }

  function parseClockMinutes(time) {
    const match = String(time || "").trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h === 24 && m === 0) return 1440;
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  function toUtc(date, time) {
    const mins = parseClockMinutes(time);
    if (mins == null) return null;
    const local = new Date(`${date}T00:00:00+08:00`);
    local.setUTCMinutes(local.getUTCMinutes() + mins);
    return utcStamp(local);
  }

  function plusMinutes(utc, minutes) {
    const match = String(utc).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) return utc;
    const d = new Date(Date.UTC(
      Number(match[1]), Number(match[2]) - 1, Number(match[3]),
      Number(match[4]), Number(match[5]), Number(match[6]),
    ));
    d.setUTCMinutes(d.getUTCMinutes() + minutes);
    return utcStamp(d);
  }

  function generate(schedule, state, options) {
    const opts = options || {};
    const tasksForDate = opts.tasksForDate || (typeof window !== "undefined" && window.SprintState
      ? window.SprintState.getTasksForDate
      : null);
    const privateExams = opts.privateExams || {};
    const privateClasses = opts.privateClasses || {};
    const stamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(schedule.generatedAt)
      ? utcStamp(new Date(`${schedule.generatedAt.replace(" ", "T")}:00+08:00`))
      : utcStamp();
    const occupiedByDate = new Map();
    const markOccupied = (date, startHHMM, endHHMM) => {
      const s = parseClockMinutes(startHHMM);
      const e = parseClockMinutes(endHHMM);
      if (s == null || e == null) return;
      const list = occupiedByDate.get(date) || [];
      list.push([s, e <= s ? 1440 : e]);
      occupiedByDate.set(date, list);
    };
    const overlapsOccupied = (date, startMin, endMin) => {
      const list = occupiedByDate.get(date) || [];
      return list.some(([os, oe]) => startMin < oe && endMin > os);
    };
    const fmtClock = (mins) => {
      const clamped = Math.max(0, Math.min(24 * 60, mins));
      return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
    };
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//FinalSprint//ZJU 2026-2027 Finals Planner//ZH",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:2026-2027秋冬期末冲刺日历",
      "X-WR-TIMEZONE:Asia/Shanghai",
    ];

    function pushEvent(uid, date, startHHMM, endHHMM, summary, description, location, alarmMinutes) {
      const startMins = parseClockMinutes(startHHMM);
      const endMins = parseClockMinutes(endHHMM);
      const dtStart = toUtc(date, startHHMM);
      let dtEnd = null;
      if (dtStart && endMins != null && startMins != null) {
        const endDate = endMins <= startMins ? addIsoDays(date, 1) : date;
        dtEnd = toUtc(endDate, endHHMM);
      } else if (dtStart) {
        dtEnd = plusMinutes(dtStart, 30);
      }
      if (!dtStart || !dtEnd) return;
      lines.push(
        "BEGIN:VEVENT",
        `UID:${escapeText(`${uid}@final-sprint`)}`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${dtStart}`,
        `DTEND:${dtEnd}`,
        `SUMMARY:${escapeText(summary)}`,
      );
      if (location) lines.push(`LOCATION:${escapeText(location)}`);
      if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
      if (alarmMinutes != null) {
        lines.push(
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          `TRIGGER:-PT${alarmMinutes}M`,
          `DESCRIPTION:${escapeText(summary)}`,
          "END:VALARM",
        );
      }
      lines.push("END:VEVENT");
    }

    // 1. Six Official Exams (strictly type === "exam" milestones, never non-exam courses)
    const examSubjectIds = new Set(
      (schedule.milestones || []).filter((m) => m.type === "exam").map((m) => m.subject),
    );
    for (const subject of schedule.subjects || []) {
      if (!examSubjectIds.has(subject.id)) continue;
      const parts = String(subject.examTime || "").split("-");
      const priv = privateExams[subject.id] || {};
      const seat = String(priv.seat ?? "").trim();
      const seatLabel = /^\d+$/.test(seat) ? `座${seat}` : seat;
      const location = priv.location
        ? `${priv.location}${seatLabel ? `（${seatLabel}）` : ""}`
        : "";
      const desc = `考核形式：${subject.format}${priv.classNote ? `\n备注：${priv.classNote}` : ""}`;
      pushEvent(
        `exam-${subject.id}`,
        subject.examDate,
        parts[0],
        parts[1],
        `【期末考试】${subject.name}（${Number(subject.credits).toFixed(1)}学分）`,
        desc,
        location,
        60,
      );
      markOccupied(subject.examDate, parts[0], parts[1]);
    }

    // 2. Mandatory Classes, Hard DDL Advance Checks, Cross-Campus Transfer & Print Reminder
    // Strictly aligned with static public ICS UIDs, times, and alarm offsets.
    const hasPrivate = Object.keys(privateExams).length > 0;
    const mgLoc = hasPrivate ? (privateClasses["cls-mg-1227"] || "") : "";
    const ldsdtLoc = hasPrivate ? (privateClasses["cls-ldsdt-0104"] || privateClasses["cls-ldsdt-1231"] || "") : "";
    const ldsdtLab4Loc = hasPrivate ? (privateClasses["cls-ldsdt-lab4-1231"] || ldsdtLoc) : "";
    pushEvent("cls-mg-1227", "2026-12-27", "13:25", "15:50", "【必到调课】毛概平时分结算 + 期末复习课", "赵永帅班调课，要求必到；现场记录本学期主观题最终范围与教务名单原序号。", mgLoc, 30);
    markOccupied("2026-12-27", "13:25", "15:50");
    pushEvent("cls-ldsdt-lab4-1231", "2026-12-31", "09:00", "12:00", "【必到验收】大模型 LDSDT Lab 4 现场验收", "携带电脑与演示脚本，完成现场演示并保存验收记录。", ldsdtLab4Loc, 30);
    markOccupied("2026-12-31", "09:00", "12:00");
    pushEvent("cls-ldsdt-0104", "2027-01-04", "10:00", "12:25", "【必到展示】大模型 LDSDT 期末现场展示与验收（补 12-31 周四课）", "09:40 到场调试，带齐 PPT、报告和演示环境。", ldsdtLoc, 30);
    markOccupied("2027-01-04", "10:00", "12:25");
    pushEvent("transfer-0112", "2027-01-12", "10:15", "12:30", "【跨校区转移】玉泉 → 紫金港 + 午餐与 50min 强制午休", "10:00 考完计算理论前往紫金港，午餐后 11:40-12:30 午休。", hasPrivate ? "玉泉 → 紫金港" : "", 15);
    markOccupied("2027-01-12", "10:15", "12:30");
    pushEvent("arrive-py-0112", "2027-01-12", "15:10", "15:25", "【入场提醒】Python 机考提前 20m 到达考场入口（15:30 开考）", "必带实体身份证/学生证/校园卡（电子卡无效），开考 20 分钟后禁入；理论 15:30-16:40 无缝切实验 16:40-17:30，全程勿退 OMS。", hasPrivate ? (privateExams.py?.location || "") : "", 15);
    markOccupied("2027-01-12", "15:10", "15:25");
    pushEvent("print-os-a4", "2027-01-14", "12:30", "13:45", "【必做】打印 OS 最终 3 张双面 A4 纸 + 纸面检索压测", "双面打印 6 面 A4（字号≥7.5pt），荧光笔划 6 区后用纸质版跑第二套模考。", hasPrivate ? "打印店" : "", 15);
    markOccupied("2027-01-14", "12:30", "13:45");

    const ddlEvents = [
      ["ddl-py-hw10", "2026-12-27", "22:15", "22:45", "【DDL提前复查】Python PTA 练习 10 (23:00 截止)", "编程 2 题已 AC，最后确认 9 道客观题无遗漏。"],
      ["ddl-cn-lab6", "2026-12-27", "22:45", "23:15", "【DDL提前复查】计网 Lab 6 提交确认 (23:59 截止)", "登录学在浙大确认 Lab 6 已上传。"],
      ["ddl-py-notice", "2026-12-31", "21:30", "21:45", "【已交复核】Python 学在《考试须知》作业 (23:59 截止)", "12-30 学在核验已显示「已交」；考前留存确认截图即可。"],
      ["ddl-bs-perf", "2026-12-31", "22:00", "22:30", "【已交复核】B/S 性能实验提交确认 (23:59 截止)", "12-30 学在核验性能对比与期末大程均显示「已交」；复核附件无误即可。"],
      ["ddl-ldsdt-cn", "2027-01-03", "22:20", "22:50", "【硬DDL提前复查】大模型期末技术报告 & A/B 会话记录6 & 计网 hw6 (23:59 截止)", "期末报告 PDF（01-01 已交）与计网 hw6（01-02 已交）均已显示「已交」，重点核对 A/B 队友会话记录 6 与明日 01-04 验收演示材料。"],
      ["ddl-toc-hw2", "2027-01-09", "16:40", "17:10", "【已交复核】计算理论 HW2 提交确认 (23:59 截止)", "01-02 12:46 学在已显示「已交」（截止前支持重交），按需复核留证即可。"],
      ["ddl-cn-proj", "2027-01-17", "20:00", "21:00", "【DDL提前复查】计网期末 Project 提交确认 (23:59 截止)", "确认报告（1000字+）、视频 demo 与源码包全部上传学在浙大。"],
    ];
    for (const [uid, date, start, end, title, desc] of ddlEvents) {
      pushEvent(uid, date, start, end, title, desc, "", 15);
      markOccupied(date, start, end);
    }

    // 3. Dynamic Daily 3-Block Rhythm Kickoffs (core tier only, reflects postponed & custom tasks)
    for (const day of schedule.days || []) {
      const effective = tasksForDate
        ? tasksForDate(schedule, state, day.date)
        : (day.tasks || []).map((t) => ({ ...t, date: day.date }));
      for (const [slotKey, meta] of Object.entries(SLOT_KICKOFF)) {
        const slotTasks = effective.filter((t) => t.slot === slotKey && t.tag !== "正式考试" && t.tier !== "extra");
        if (!slotTasks.length) continue;
        let startHHMM = meta.start;
        let endHHMM = meta.end;
        const firstClock = slotTasks.find((t) => /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(String(t.time || "").trim()));
        if (firstClock) {
          const sMin = parseClockMinutes(String(firstClock.time).split("-")[0]);
          if (sMin != null) {
            startHHMM = fmtClock(sMin);
            endHHMM = fmtClock(sMin + 15);
          }
        }
        const startMin = parseClockMinutes(startHHMM);
        const endMin = parseClockMinutes(endHHMM);
        if (startMin != null && endMin != null && overlapsOccupied(day.date, startMin, endMin)) {
          continue;
        }
        const totalH = slotTasks.reduce((s, t) => s + Number(t.hours || 0), 0);
        const lead = Array.from(String(slotTasks[0].title || "")).slice(0, 28).join("");
        const detail = slotTasks.map((t) => `- [${t.time || "机动"}] ${t.title}`).join("\n");
        pushEvent(
          `rhythm-${day.date}-${slotKey}`,
          day.date,
          startHHMM,
          endHHMM,
          `【${meta.label}·${totalH.toFixed(1)}h】${lead}`,
          detail,
          "",
          5,
        );
      }
    }

    lines.push("END:VCALENDAR");
    return lines.filter(Boolean).map(fold).join("\r\n") + "\r\n";
  }

  function download(content, filename = "ZJU-2026-Finals-Dynamic.ics") {
    const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  return { generate, download, escapeText };
});
