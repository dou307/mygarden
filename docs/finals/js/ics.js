(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SprintICS = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const SLOT_KICKOFF = {
    morning: { start: "08:00", end: "08:15", label: "上午攻坚开干" },
    afternoon: { start: "13:00", end: "13:15", label: "下午主线开干" },
    evening: { start: "19:00", end: "19:15", label: "晚间刷题保温开干" },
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
      if (enc.encode(current + char).length > 74) {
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

  function toUtc(date, time) {
    const match = String(time || "").match(/(\d{1,2}):(\d{2})/);
    if (!match) return null;
    const local = new Date(`${date}T00:00:00+08:00`);
    local.setUTCMinutes(local.getUTCMinutes() + Number(match[1]) * 60 + Number(match[2]));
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
    const stamp = utcStamp();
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
      const dtStart = toUtc(date, startHHMM);
      const dtEnd = toUtc(date, endHHMM) || (dtStart ? plusMinutes(dtStart, 30) : null);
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
      const location = priv.location
        ? `${priv.location}${priv.seat ? `（座${priv.seat}）` : ""}`
        : subject.campus;
      const desc = `考核形式：${subject.format}${priv.classNote ? `\n备注：${priv.classNote}` : ""}`;
      pushEvent(
        `exam-${subject.id}`,
        subject.examDate,
        parts[0],
        parts[1],
        `【期末考试】${subject.name}（${subject.credits}学分）`,
        desc,
        location,
        60,
      );
    }

    // 2. Mandatory Classes, Hard DDLs, Cross-Campus Transfer & Print Reminder
    for (const m of schedule.milestones || []) {
      if (m.type === "exam" || m.type === "update") continue;
      const start = m.time || "21:00";
      const end = m.type === "class"
        ? (m.id === "ms-mg-1227" ? "15:50" : "12:25")
        : (start === "23:59" ? "23:59" : start);
      const startAdj = m.type === "ddl" && start >= "23:00" ? "22:15" : start;
      const endAdj = m.type === "ddl" ? (start >= "23:00" ? "22:45" : end) : end;
      pushEvent(
        `ms-${m.id}`,
        m.date,
        startAdj,
        endAdj,
        m.title,
        m.detail || "",
        "",
        m.type === "class" ? 30 : 15,
      );
    }
    pushEvent("transfer-0112", "2027-01-12", "10:15", "12:30", "【跨校区转移】玉泉 → 紫金港 + 午餐与 40min 强制午休", "10:00 考完计算理论立刻转场紫金港，午休回血迎战 15:30 Python 机考。", "玉泉 → 紫金港", 15);
    pushEvent("print-os-a4", "2027-01-14", "12:30", "13:30", "【必做】打印 OS 最终 3 张双面 A4 纸 + 纸面检索压测", "双面打印 6 面 A4（字号≥7.5pt），荧光笔划区后用纸质版跑第二套模考。", "打印店", 15);

    // 3. Dynamic Daily 3-Block Rhythm Kickoffs (reflects postponed & custom tasks, non-spammy)
    for (const day of schedule.days || []) {
      const effective = tasksForDate
        ? tasksForDate(schedule, state, day.date)
        : (day.tasks || []).map((t) => ({ ...t, date: day.date }));
      for (const [slotKey, meta] of Object.entries(SLOT_KICKOFF)) {
        const slotTasks = effective.filter((t) => t.slot === slotKey && t.tag !== "正式考试");
        if (!slotTasks.length) continue;
        const totalH = slotTasks.reduce((s, t) => s + Number(t.hours || 0), 0);
        const lead = String(slotTasks[0].title || "").slice(0, 28);
        const detail = `本时段动态排程（约 ${totalH.toFixed(1)}h）：\n`
          + slotTasks.map((t) => `- [${t.time || "机动"}] ${t.title}${t.completed ? " ✓" : ""}`).join("\n");
        pushEvent(
          `rhythm-${day.date}-${slotKey}`,
          day.date,
          meta.start,
          meta.end,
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
