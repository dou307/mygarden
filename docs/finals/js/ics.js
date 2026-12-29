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
      const location = priv.location
        ? `${priv.location}${priv.seat ? `（座${priv.seat}）` : ""}`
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
    }

    // 2. Mandatory Classes, Hard DDL Advance Checks, Cross-Campus Transfer & Print Reminder
    // Strictly aligned with static public ICS UIDs, times, and alarm offsets.
    const hasPrivate = Object.keys(privateExams).length > 0;
    pushEvent("cls-mg-1227", "2026-12-27", "13:25", "15:50", "【必到调课】毛概平时分结算 + 期末复习课", "赵永帅班调课，要求必到；现场记录本学期主观题最终范围与教务名单原序号。", "", 30);
    pushEvent("cls-ldsdt-1231", "2026-12-31", "10:00", "12:25", "【必到点名课】大模型 LDSDT + 确认队友进度", "4次必点名刚需课；课上确认 A/B 队友交付进度，在总控台增减 6h 占位。", "", 20);
    pushEvent("transfer-0112", "2027-01-12", "10:15", "12:30", "【跨校区转移】玉泉 → 紫金港 + 午餐与 40min 强制午休", "10:00 考完计算理论立刻转场紫金港，午休回血迎战 15:30 Python 机考。", hasPrivate ? "玉泉 → 紫金港" : "", 15);
    pushEvent("print-os-a4", "2027-01-14", "12:30", "13:45", "【必做】打印 OS 最终 3 张双面 A4 纸 + 纸面检索压测", "双面打印 6 面 A4（字号≥7.5pt），荧光笔划区后用纸质版跑第二套模考。", hasPrivate ? "打印店" : "", 15);

    const ddlEvents = [
      ["ddl-py-hw10", "2026-12-27", "22:15", "22:45", "【DDL提前复查】Python PTA 练习 10 (23:00 截止)", "编程 2 题已 AC，最后确认 9 道客观题无遗漏。"],
      ["ddl-cn-lab6", "2026-12-27", "22:45", "23:15", "【DDL提前复查】计网 Lab 6 提交确认 (23:59 截止)", "登录学在浙大确认 Lab 6 已上传。"],
      ["ddl-py-notice", "2026-12-31", "21:30", "21:45", "【硬DDL提前复查】Python 学在《考试须知》作业 (23:59 截止)", "计平时作业分！本人登录学在浙大回复「我已阅读考试须知，知晓考试时间，并会遵守考试纪律」。"],
      ["ddl-bs-perf", "2026-12-31", "22:00", "22:30", "【DDL提前复查】B/S 性能实验提交确认 (23:59 截止)", "确认本地归档包已上传学在浙大。"],
      ["ddl-ldsdt-cn", "2027-01-03", "21:30", "22:15", "【硬DDL提前复查】大模型期末技术报告 & 计网 hw6 (23:59 截止)", "确保两项均在学在浙大显示「已交」。"],
      ["ddl-toc-hw2", "2027-01-09", "16:45", "17:15", "【DDL提前复查】计算理论 HW2 上传确认 (23:59 截止)", "考完毛概后检查本地 12 页 PDF 并上传学在浙大。"],
      ["ddl-cn-proj", "2027-01-17", "20:00", "21:00", "【DDL提前复查】计网期末 Project 提交确认 (23:59 截止)", "确认报告（1000字+）、视频 demo 与源码包全部上传学在浙大。"],
    ];
    for (const [uid, date, start, end, title, desc] of ddlEvents) {
      pushEvent(uid, date, start, end, title, desc, "", 15);
    }

    // 3. Dynamic Daily 3-Block Rhythm Kickoffs (core tier only, reflects postponed & custom tasks)
    for (const day of schedule.days || []) {
      const effective = tasksForDate
        ? tasksForDate(schedule, state, day.date)
        : (day.tasks || []).map((t) => ({ ...t, date: day.date }));
      for (const [slotKey, meta] of Object.entries(SLOT_KICKOFF)) {
        const slotTasks = effective.filter((t) => t.slot === slotKey && t.tag !== "正式考试" && t.tier !== "extra");
        if (!slotTasks.length) continue;
        const totalH = slotTasks.reduce((s, t) => s + Number(t.hours || 0), 0);
        const lead = Array.from(String(slotTasks[0].title || "")).slice(0, 28).join("");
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
