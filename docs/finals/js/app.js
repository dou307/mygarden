(function () {
  "use strict";

  const State = window.SprintState;
  const Sync = window.SprintSync;
  const ICS = window.SprintICS;
  const Companion = window.SprintCompanion;
  const FloatingTimer = window.SprintFloatingTimer;

  const STORAGE_KEY = "final-sprint-state-v1";
  const THEME_KEY = "final-sprint-theme";
  const SIDEBAR_KEY = "final-sprint-sidebar-collapsed";
  const TOKEN_KEY = "final-sprint-github-token";
  const REPO_KEY = "final-sprint-github-repo";
  const SYNC_STATUS_KEY = "final-sprint-sync-status";
  const DEFAULT_TITLE = "期末冲刺总控台 · 2026–2027 秋冬";
  const RANGE_START = "2026-12-27";
  const RANGE_END = "2027-01-15";
  const SLOT_NAMES = { morning: "上午", afternoon: "下午", evening: "晚间" };
  const SLOT_ORDER = ["morning", "afternoon", "evening"];
  const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

  const app = {
    schedule: null,
    state: State.blankState(),
    date: RANGE_START,
    subject: "",
    milestoneFilter: "all",
    overviewSubject: "",
    privateExams: {},
    privateClasses: {},
    companion: null,
    expandedTasks: new Set(),
    calendarOpen: true,
    dragTaskId: "",
  };
  let timerController = null;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
  const safeHref = (url) => (/^https?:\/\//i.test(String(url || "").trim()) ? String(url).trim() : "#");
  const subjectById = (id) => app.schedule.subjects.find((item) => item.id === id)
    || { id, short: id, name: id, color: "#64748b", examDate: "" };
  const dayByDate = (date) => app.schedule.days.find((day) => day.date === date);
  const formatDate = (date) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;
  const formatSeat = (seat) => {
    const value = String(seat || "").trim();
    if (!value) return "";
    return /^\d+$/.test(value) ? `座 ${value}` : value;
  };
  const ICON_DOC = '<svg class="chip-ico" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h5.5L13 6v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z"/><path d="M9.5 2.5V6H13"/></svg>';
  const ICON_FOLDER = '<svg class="chip-ico" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4.5a1 1 0 0 1 1-1h3.2l1.3 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7.5z"/></svg>';
  const formatClock = (seconds) => State.formatClock(seconds);
  const taskMinutes = (task) => State.taskDurationMinutes(task, 25);
  const currentShanghaiDate = () => State.isoToday();
  const clampDate = (date) => (date < RANGE_START ? RANGE_START : date > RANGE_END ? RANGE_END : date);
  const days = () => app.schedule.days;
  const getDayTasks = (date = app.date) => State.getTasksForDate(app.schedule, app.state, date);
  const getBacklog = () => State.getBacklog(app.schedule, app.state);
  const dateDiff = (left, right) => Math.round((new Date(`${left}T12:00:00+08:00`) - new Date(`${right}T12:00:00+08:00`)) / 86400000);

  function show(message, actionLabel, action) {
    const item = document.createElement("div");
    item.className = "toast";
    const span = document.createElement("span");
    span.textContent = message;
    item.append(span);
    if (actionLabel && action) {
      const button = document.createElement("button");
      button.className = "chip";
      button.type = "button";
      button.textContent = actionLabel;
      button.addEventListener("click", () => {
        action();
        item.remove();
      });
      item.append(button);
    }
    $("#notice").append(item);
    setTimeout(() => item.remove(), 3600);
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, State.exportState(app.state));
  }

  function renderSafeMarkdown(rawText) {
    const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
    const out = [];
    let inCode = false;
    let codeBuf = [];
    let inList = false;

    const inlineFmt = (value) => esc(value)
      .replace(/`([^`]+)`/gi, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/gi, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\[([^\]]+)\]\((?:(?:file:\/\/\/)|(?:\.{1,2}\/)|(?:[^)\s]+\.md(?:#[^)\s]*)?))[^)\s]*\)/gi, '<span class="md-local-ref">$1</span>');

    const closeList = () => {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
    };
    const splitRow = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
    const isTableSep = (row) => /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(row.trim());

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (line.trim().startsWith("```")) {
        closeList();
        if (inCode) {
          out.push(`<pre><code>${esc(codeBuf.join("\n"))}</code></pre>`);
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }
      if (trimmed.includes("|") && index + 1 < lines.length && isTableSep(lines[index + 1])) {
        closeList();
        const headers = splitRow(trimmed);
        index += 1;
        const rows = [];
        while (index + 1 < lines.length && lines[index + 1].trim().includes("|")) {
          index += 1;
          rows.push(splitRow(lines[index]));
        }
        out.push(`<div class="md-table-wrap"><table><thead><tr>${headers.map((header) => `<th>${inlineFmt(header)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineFmt(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
        continue;
      }
      if (/^---+$/.test(trimmed)) {
        closeList();
        out.push("<hr>");
        continue;
      }
      const heading = trimmed.match(/^(#{1,6})\s+(.*)$/i);
      if (heading) {
        closeList();
        const level = Math.min(6, heading[1].length);
        out.push(`<h${level}>${inlineFmt(heading[2])}</h${level}>`);
        continue;
      }
      if (trimmed.startsWith(">")) {
        closeList();
        out.push(`<blockquote>${inlineFmt(trimmed.replace(/^>\s?/, ""))}</blockquote>`);
        continue;
      }
      if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
        if (!inList) {
          out.push("<ul>");
          inList = true;
        }
        let body = trimmed.replace(/^(?:[-*+]|\d+\.)\s+/, "");
        const isCheck = /^\[[ xX]\]\s+/.test(body);
        body = body.replace(/^\[ \]\s+/, "☐ ").replace(/^\[[xX]\]\s+/, "☑ ");
        out.push(`<li${isCheck ? ' class="md-check"' : ""}>${inlineFmt(body)}</li>`);
        continue;
      }
      closeList();
      out.push(`<p>${inlineFmt(trimmed)}</p>`);
    }
    closeList();
    if (inCode && codeBuf.length) out.push(`<pre><code>${esc(codeBuf.join("\n"))}</code></pre>`);
    return out.join("\n");
  }

  function updateCompanionPill() {
    const pill = $("#companionPill");
    if (!pill || !app.companion) return;
    const info = app.companion.info;
    const count = info.health?.resourceCount || 0;
    pill.classList.toggle("is-online", Boolean(info.online));
    pill.innerHTML = `<i class="status-dot ${info.online ? "online" : ""}"></i><span>${info.online ? `本机已连 · ${count}` : "离线"}</span>`;
    for (const id of ["previewDailyPlan", "openDailyPlan", "previewMasterPlan", "openMasterPlan"]) {
      const button = $(`#${id}`);
      if (button) button.hidden = !info.online;
    }
  }

  function totalProgress() {
    const tasks = days().flatMap((day) => getDayTasks(day.date));
    const coreTasks = tasks.filter((task) => task.tier !== "extra");
    const extraTasks = tasks.filter((task) => task.tier === "extra");
    const sumHours = (list) => list.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const doneCount = coreTasks.filter((task) => task.completed).length;
    const totalHours = sumHours(coreTasks);
    const doneHours = sumHours(coreTasks.filter((task) => task.completed));
    return {
      tasks,
      coreTasks,
      extraTasks,
      doneCount,
      totalCount: coreTasks.length,
      doneHours,
      totalHours,
      extraDoneCount: extraTasks.filter((task) => task.completed).length,
      extraTotalCount: extraTasks.length,
    };
  }

  function renderSidebar() {
    const todayProgress = State.progressForDay(app.schedule, app.state, app.date);
    const global = totalProgress();
    $("#todayNavCount").textContent = `${todayProgress.coreDoneCount}/${todayProgress.coreTotalCount}`;
    $("#rangeNavCount").textContent = `${global.doneCount}/${global.totalCount}`;
    $("#globalTaskProgress").textContent = `${global.doneCount}/${global.totalCount}`;
    $("#globalHourProgress").textContent = `${global.doneHours.toFixed(1)}/${global.totalHours.toFixed(1)}h`;
    $("#globalTaskBar").style.width = `${global.totalCount ? (global.doneCount / global.totalCount) * 100 : 0}%`;
    $("#globalHourBar").style.width = `${global.totalHours ? (global.doneHours / global.totalHours) * 100 : 0}%`;
    const backlog = getBacklog();
    $("#backlogCount").textContent = String(backlog.length);
    $("#backlogShortcut").classList.toggle("is-hot", backlog.length > 0);

    const now = new Date();
    const exams = app.schedule.milestones
      .filter((milestone) => milestone.type === "exam")
      .map((exam) => {
        const subject = subjectById(exam.subject);
        const fullTime = subject.examTime || exam.time || "";
        const status = State.getExamStatus(exam.date, fullTime, now);
        return { exam, subject, fullTime, status };
      })
      .filter((item) => !item.status.finished)
      .sort((left, right) => left.status.sortKey.localeCompare(right.status.sortKey))
      .slice(0, 6);
    $("#examNavList").innerHTML = exams.length ? exams.map(({ exam, subject, fullTime, status }) => {
      const privateExam = app.privateExams[exam.subject] || {};
      const seatText = formatSeat(privateExam.seat);
      const timeLine = `${exam.date.slice(5)} ${fullTime}`.trim();
      const placeLine = privateExam.location ? `${privateExam.location}${seatText ? ` · ${seatText}` : ""}` : "";
      const stateCls = status.state === "live" ? " is-live" : status.state === "today" ? " is-today" : "";
      return `<a class="exam-nav-item" href="#overview" data-view-link="overview"><i class="subject-dot" style="--subject-color:${esc(subject.color)}"></i><span class="exam-nav-meta"><b>${esc(subject.short || subject.name)}</b><small class="exam-nav-time">${esc(timeLine)}</small>${placeLine ? `<small>${esc(placeLine)}</small>` : ""}</span><strong class="exam-count${stateCls}">${esc(status.label)}</strong></a>`;
    }).join("") : '<span class="muted" style="padding:0 8px">全部统考已结束</span>';

    $("#subjectNavList").innerHTML = app.schedule.subjects.map((subject) => {
      const subjectTasks = global.coreTasks.filter((task) => task.subject === subject.id);
      const hours = subjectTasks.filter((task) => task.completed).reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
      const total = subjectTasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
      return `<a class="subject-nav-item ${app.subject === subject.id ? "is-selected" : ""}" href="#subjects" data-view-link="subjects" data-subject="${esc(subject.id)}"><i class="subject-dot" style="--subject-color:${esc(subject.color)}"></i><span class="subject-name">${esc(subject.short || subject.name)}</span><span class="subject-hours">${hours.toFixed(1)}/${total.toFixed(1)}h</span><span class="nav-mini-bar"><i style="width:${total ? (hours / total) * 100 : 0}%;background:${esc(subject.color)}"></i></span></a>`;
    }).join("");
  }

  function calendarBadgesForDay(date) {
    const items = app.schedule.milestones.filter((item) => item.date === date && item.type !== "update");
    const badges = [];
    const seen = new Set();
    for (const item of items) {
      let text = "";
      let cls = "milestone";
      if (item.type === "exam") {
        const s = subjectById(item.subject);
        text = s.short === "Python" ? "Py考" : s.short === "毛概" ? "毛概考" : `${s.short}考`;
        cls = "exam";
      } else if (item.type === "class") {
        text = "必到";
        cls = "cls";
      } else if (item.type === "ddl") {
        text = "DDL";
        cls = "ddl";
      }
      if (!text || seen.has(text)) continue;
      seen.add(text);
      badges.push(`<span class="calendar-label is-${cls}">${esc(text)}</span>`);
      if (badges.length >= 2) break;
    }
    return badges.join("");
  }

  function renderCalendar() {
    const grid = $("#calendarGrid");
    const cells = WEEKDAYS.map((day) => `<div class="calendar-weekday">${day}</div>`);
    const firstWeekday = (new Date(`${RANGE_START}T12:00:00+08:00`).getDay() + 6) % 7;
    for (let index = 0; index < firstWeekday; index += 1) cells.push('<div class="calendar-cell placeholder" aria-hidden="true"></div>');
    for (const day of days()) {
      const progress = State.progressForDay(app.schedule, app.state, day.date);
      const complete = progress.coreTotalCount > 0 && progress.coreDoneCount === progress.coreTotalCount;
      const badges = calendarBadgesForDay(day.date);
      const hasExam = app.schedule.milestones.some((item) => item.date === day.date && item.type === "exam");
      cells.push(`<button class="calendar-cell ${app.date === day.date ? "is-selected" : ""} ${complete ? "is-complete" : ""} ${hasExam ? "has-exam" : ""}" type="button" data-date="${day.date}" aria-label="${day.date} ${day.phase}">
        <span class="calendar-top"><span class="calendar-date">${formatDate(day.date)}</span>${badges ? `<span class="calendar-labels">${badges}</span>` : ""}</span>
        <span class="calendar-progress"><span>${progress.coreDoneCount}/${progress.coreTotalCount}</span><span class="cal-hours">${progress.coreTotalHours.toFixed(1)}h</span></span>
        <span class="calendar-bar"><i style="width:${progress.coreTotalCount ? (progress.coreDoneCount / progress.coreTotalCount) * 100 : 0}%"></i></span>
      </button>`);
    }
    while ((cells.length - WEEKDAYS.length) % 7 !== 0) cells.push('<div class="calendar-cell placeholder" aria-hidden="true"></div>');
    grid.innerHTML = cells.join("");
    grid.classList.toggle("is-collapsed", !app.calendarOpen);
    $("#calendarToggle").textContent = app.calendarOpen ? "收起日历" : "展开日历";
    $("#calendarToggle").setAttribute("aria-expanded", String(app.calendarOpen));
    $("#calendarTitle").textContent = `${formatDate(RANGE_START)} – ${formatDate(RANGE_END)} 冲刺日历`;
  }

  function renderResourceAction(action, options = {}) {
    const label = esc(action.label || action.kind || "资料");
    const compact = Boolean(options.compact);
    if (action.kind === "local") {
      if (action.previewable) {
        const openText = compact ? "Obsidian 打开" : label;
        return `<span class="resource-group"><button class="chip resource-open" type="button" data-action="open-local" data-resource="${esc(action.resourceId)}" title="在 Obsidian 中打开">${ICON_DOC}<span>${openText}</span></button><button class="chip resource-preview" type="button" data-action="preview" data-resource="${esc(action.resourceId)}" title="页内速览">速览</button></span>`;
      }
      const isDir = /目录|文件夹|folder/i.test(action.label || "");
      const openText = compact ? "打开" : label;
      return `<button class="chip chip-file" type="button" data-action="open-local" data-resource="${esc(action.resourceId)}">${isDir ? ICON_FOLDER : ICON_DOC}<span>${openText}</span></button>`;
    }
    const className = action.kind === "exercise" ? "chip chip-exercise" : action.kind === "zhiyun" ? "chip chip-zhiyun" : "chip";
    const showTs = action.ts && !String(action.label || "").includes(action.ts) ? ` · ${esc(action.ts)}` : "";
    const text = compact ? "直达" : `${label}${showTs}`;
    return `<a class="${className}" href="${esc(safeHref(action.url))}" target="_blank" rel="noopener">${text} ↗</a>`;
  }

  function renderSubtasks(task) {
    if (!Array.isArray(task.subtasks) || !task.subtasks.length) return "";
    const done = task.subtasks.filter((subtask) => app.state.completed[`sub:${subtask.id}`]).length;
    const isOpen = app.expandedTasks.has(task.id);
    const rows = task.subtasks.map((subtask) => {
      const checked = Boolean(app.state.completed[`sub:${subtask.id}`]);
      return `<label class="subtask-row ${checked ? "is-done" : ""}"><input type="checkbox" data-action="toggle-subtask" data-task-id="${esc(task.id)}" data-subtask-id="${esc(subtask.id)}" ${checked ? "checked" : ""}><span class="subtask-time">${esc(subtask.time || "机动")}</span><span class="subtask-text">${esc(subtask.text)}</span></label>`;
    }).join("");
    return `<button class="subtask-toggle" type="button" data-action="toggle-subtasks" data-task-id="${esc(task.id)}"><span>${isOpen ? "▾" : "▸"} 子步骤 ${done}/${task.subtasks.length}</span><span class="subtask-mini-bar"><i style="width:${(done / task.subtasks.length) * 100}%"></i></span></button>${isOpen ? `<div class="subtask-panel">${rows}<div class="subtask-foot"><p><strong>验收：</strong>${esc(task.check || "完成本任务的关键动作")}</p>${task.trap ? `<p><strong>避坑：</strong>${esc(task.trap)}</p>` : ""}</div></div>` : ""}`;
  }

  function renderTask(task, date, isBacklog) {
    const subject = subjectById(task.subject);
    const completed = Boolean(task.completed);
    const actionButtons = (task.actions || []).map((a) => renderResourceAction(a)).join("");
    const timer = timerController?.getSnapshot?.() || {};
    const isBound = timer.taskId === task.id && timer.mode !== "break";
    const running = Boolean(timer.running && isBound);
    const paused = Boolean(!timer.running && isBound && (timer.accumulatedSeconds > 0 || timer.seconds < timer.totalSeconds));
    const mins = taskMinutes(task);
    const focusLabel = running
      ? `● ${formatClock(timer.seconds)}`
      : paused
        ? `⏸ ${formatClock(timer.seconds)}`
        : `▶ 专注 ${mins}m`;
    let ops = "";
    if (isBacklog) {
      ops = `<button class="op-restore" type="button" data-action="restore-today" data-task-id="${esc(task.id)}">↑ 排回今日</button><button class="op-restore" type="button" data-action="restore-origin" data-task-id="${esc(task.id)}">↩ 回原日</button>${task.custom ? '<button class="op-delete" type="button" data-action="delete-custom" data-task-id="' + esc(task.id) + '">✕ 删除</button>' : ""}`;
    } else if (task.custom) {
      ops = `<button class="op-focus ${running ? "is-running" : ""}" type="button" data-action="focus" data-task-id="${esc(task.id)}">${focusLabel}</button><button class="op-delete" type="button" data-action="delete-custom" data-task-id="${esc(task.id)}">✕ 删除</button>`;
    } else {
      ops = `<button class="op-focus ${running ? "is-running" : ""}" type="button" data-action="focus" data-task-id="${esc(task.id)}">${focusLabel}</button>${task.postponed ? '<button class="op-restore" type="button" data-action="undo-postpone">↩ 回原日</button>' : ""}<button class="op-postpone" type="button" data-action="postpone" data-task-id="${esc(task.id)}" ${date === RANGE_END ? "disabled" : ""}>→ 顺延</button><button class="op-backlog" type="button" data-action="backlog" data-task-id="${esc(task.id)}">⇄ 机动</button>`;
    }
    const canDrag = !isBacklog && task.tier !== "extra";
    return `<article class="task-card ${completed ? "done" : ""} ${task.tier === "extra" ? "is-extra-task" : ""}" draggable="${canDrag ? "true" : "false"}" data-task-id="${esc(task.id)}" data-task-date="${esc(date)}" data-tier="${esc(task.tier || "core")}">
      <span class="drag-handle" aria-hidden="true" title="${canDrag ? "拖拽排序" : ""}"${canDrag ? "" : ' style="visibility:hidden;cursor:default"'}>⋮⋮</span>
      <input type="checkbox" data-action="toggle" data-task-id="${esc(task.id)}" ${completed ? "checked" : ""} aria-label="完成 ${esc(task.title)}">
      <div class="task-main">
        <div class="task-meta"><span class="subject-badge" style="--subject-color:${esc(subject.color)}">${esc(subject.short || subject.name)}</span>${task.tag ? `<span class="tag ${task.tag.includes("考试") ? "tag-exam" : task.tag.includes("DDL") ? "tag-ddl" : ""}">${esc(task.tag)}</span>` : ""}${task.postponedFrom ? `<span class="mini-tag">${task.postponedFrom > date ? "调自" : "顺延自"} ${formatDate(task.postponedFrom)}</span>` : ""}</div>
        <div class="task-title">${esc(task.title)}</div>
        <p class="task-detail">${esc(task.detail || "")}</p>
        ${actionButtons ? `<div class="task-links">${actionButtons}</div>` : ""}
        ${renderSubtasks(task)}
      </div>
      <div class="task-side"><span class="time-badge">${esc(task.time || "机动")}</span>${task.buffer ? `<span class="buffer-badge">${esc(task.buffer)}</span>` : ""}<span class="hours-badge">${(Number(task.hours) || 0).toFixed(1)}h</span><div class="task-ops">${ops}</div></div>
    </article>`;
  }

  function renderToday() {
    const day = dayByDate(app.date);
    const tasks = getDayTasks();
    const coreTasks = tasks.filter((task) => task.tier !== "extra");
    const extraTasks = tasks.filter((task) => task.tier === "extra");
    const progress = State.progressForDay(app.schedule, app.state, app.date);
    const backlog = getBacklog();
    $("#selectedDateLabel")?.remove();
    $("#todaySubtitle").textContent = `${formatDate(app.date)} · ${day?.weekday || ""} · ${day?.phase || ""}${day?.theme ? ` · ${day.theme}` : ""}`;
    const slots = SLOT_ORDER.map((slot) => {
      const slotTasks = coreTasks.filter((task) => task.slot === slot);
      const hours = slotTasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
      return `<section class="slot" data-slot="${slot}"><div class="slot-head"><h3>${SLOT_NAMES[slot]}</h3><span class="slot-hours">${slotTasks.length} 项 · ${hours.toFixed(1)}h</span></div><div class="task-list">${slotTasks.length ? slotTasks.map((task) => renderTask(task, app.date, false)).join("") : '<div class="slot-empty" data-slot-empty="true">拖拽任务到这里安排时段</div>'}</div></section>`;
    }).join("");
    const extraSection = extraTasks.length
      ? `<section class="tier-zone tier-extra" data-tier="extra"><div class="tier-head"><div class="tier-head-main"><span class="tier-badge is-extra">第二梯队</span><h2>选刷任务</h2></div><span class="tier-meta">${progress.extraDoneCount}/${progress.extraTotalCount} 项 · ${progress.extraDoneHours.toFixed(1)}/${progress.extraTotalHours.toFixed(1)}h</span></div><div class="tier-extra-body"><div class="task-list">${extraTasks.map((task) => renderTask(task, app.date, false)).join("")}</div></div></section>`
      : "";
    const todayFocusMinutes = Math.round(Object.values(app.state.focusMinutesByDay[app.date] || {}).reduce((sum, item) => sum + Number(item || 0), 0));
    $("#todayContent").innerHTML = `<section class="progress-strip"><h2>${esc(day?.phase || "今日进度")}</h2><div class="progress-numbers"><div class="progress-stat is-ok"><strong>${progress.coreDoneCount}/${progress.coreTotalCount}</strong><span>第一梯队必做</span></div><div class="progress-stat"><strong>${progress.coreDoneHours.toFixed(1)}/${progress.coreTotalHours.toFixed(1)}h</strong><span>核心工时</span></div><div class="progress-stat is-extra"><strong>${progress.extraDoneCount}/${progress.extraTotalCount}</strong><span>第二梯队选刷</span></div><div class="progress-stat is-purple"><strong>${todayFocusMinutes}m</strong><span>今日专注</span></div></div><div class="bar"><i style="width:${progress.coreTotalCount ? (progress.coreDoneCount / progress.coreTotalCount) * 100 : 0}%"></i></div>${day?.alert ? `<p class="progress-note is-alert">${esc(day.alert)}</p>` : ""}</section><section class="tier-zone tier-core" data-tier="core"><div class="tier-head"><div class="tier-head-main"><span class="tier-badge is-core">第一梯队</span><h2>今日核心必做主线</h2></div><span class="tier-meta">${progress.coreDoneCount}/${progress.coreTotalCount} 项 · ${progress.coreTotalHours.toFixed(1)}h</span></div><div class="slots">${slots}</div></section>${extraSection}${backlog.length ? `<details class="slot backlog-card" id="backlogPanel"><summary>机动池（${backlog.length}）</summary><div class="task-list">${backlog.map((task) => renderTask({ ...task, slot: "flex" }, app.date, true)).join("")}</div></details>` : ""}<details class="card reflection"><summary>今日复盘${app.state.reflections[app.date]?.text ? "（已存）" : ""}</summary><textarea id="reflectionText" placeholder="卡点 / 明日第一步">${esc(app.state.reflections[app.date]?.text || "")}</textarea><div class="action-row"><button class="primary" id="saveReflection" type="button">保存</button></div></details><section class="card add-task"><details><summary>新增自定义任务</summary><form id="addTaskForm"><select name="subject" aria-label="科目">${app.schedule.subjects.map((subject) => `<option value="${esc(subject.id)}">${esc(subject.short || subject.name)}</option>`).join("")}</select><select name="slot" aria-label="时段"><option value="morning">上午</option><option value="afternoon">下午</option><option value="evening">晚间</option></select><select name="tier" aria-label="梯队"><option value="core">第一梯队 · 必做</option><option value="extra">第二梯队 · 选刷</option></select><input name="hours" type="number" min="0.1" step="0.1" value="0.5" aria-label="工时"><input name="title" required placeholder="任务标题" aria-label="任务标题"><input name="detail" placeholder="任务细节" aria-label="任务细节"><button class="primary" type="submit">添加任务</button></form></details></section>`;
  }

  function renderOverview() {
    const now = new Date();
    const exams = app.schedule.milestones
      .filter((item) => item.type === "exam")
      .map((exam) => {
        const subject = subjectById(exam.subject);
        const fullTime = subject.examTime || exam.time || "";
        const status = State.getExamStatus(exam.date, fullTime, now);
        return { exam, subject, fullTime, status };
      })
      .sort((left, right) => left.status.sortKey.localeCompare(right.status.sortKey));
    $("#examGrid").innerHTML = exams.map(({ exam, subject, fullTime, status }) => {
      const privateExam = app.privateExams[exam.subject] || {};
      const location = privateExam.location || subject.campus || "";
      const seatText = formatSeat(privateExam.seat);
      const stateCls = status.state === "done" ? " is-done" : status.state === "live" ? " is-live" : status.state === "today" ? " is-today" : "";
      return `<article class="exam-card${stateCls}" style="--subject-color:${esc(subject.color)}"><strong>${esc(subject.name || subject.short)}</strong><span class="exam-count${stateCls}">${esc(status.label)}</span><small>${esc(exam.date)} · ${esc(fullTime)}</small><small>${esc(location)}${seatText ? ` · <span class="private-badge">${esc(seatText)}</span>` : ""}</small></article>`;
    }).join("");
    const filters = ["all", "exam", "ddl", "class", "update"];
    $("#milestoneFilters").innerHTML = filters.map((filter) => `<button type="button" data-milestone-filter="${filter}" class="${app.milestoneFilter === filter ? "active" : ""}">${filter === "all" ? "全部" : filter === "exam" ? "考试" : filter === "ddl" ? "DDL" : filter === "class" ? "课程" : "更新"}</button>`).join("");
    const milestones = app.schedule.milestones.filter((item) => app.milestoneFilter === "all" || item.type === app.milestoneFilter);
    $("#milestoneList").innerHTML = milestones.map((item) => `<label class="milestone ${app.state.completed[`milestone:${item.id}`] ? "done" : ""}"><input type="checkbox" data-milestone="${esc(item.id)}" ${app.state.completed[`milestone:${item.id}`] ? "checked" : ""}><span><strong>${esc(item.date)} · ${esc(item.title)}</strong><small>${esc(item.detail || "")}</small></span></label>`).join("");
    const subjects = ["", ...app.schedule.subjects.map((subject) => subject.id)];
    $("#overviewSubjectFilter").innerHTML = subjects.map((subjectId) => `<button type="button" data-overview-subject="${esc(subjectId)}" class="${app.overviewSubject === subjectId ? "active" : ""}">${subjectId ? esc(subjectById(subjectId).short || subjectId) : "全部科目"}</button>`).join("");
    const rows = days().map((day) => {
      const allTasks = getDayTasks(day.date).filter((task) => !app.overviewSubject || task.subject === app.overviewSubject);
      const coreTasks = allTasks.filter((task) => task.tier !== "extra");
      const extraTasks = allTasks.filter((task) => task.tier === "extra");
      return `<tr><td><button class="chip" type="button" data-jump-date="${day.date}">${esc(day.date)}</button></td><td>${esc(day.phase)}</td><td>${coreTasks.length} 项</td><td>${coreTasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0).toFixed(1)}h</td><td>${extraTasks.length ? `${extraTasks.filter((t) => t.completed).length}/${extraTasks.length} 项` : "—"}</td><td>${coreTasks.filter((task) => task.completed).length}/${coreTasks.length}</td></tr>`;
    }).join("");
    $("#scheduleTable").innerHTML = `<table><thead><tr><th>日期</th><th>阶段</th><th>核心必做</th><th>核心工时</th><th>拓展选刷</th><th>核心完成</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function renderSubjects() {
    if (!app.subject) app.subject = app.schedule.subjects[0]?.id || "";
    $("#subjectTabs").innerHTML = app.schedule.subjects.map((subject) => `<button type="button" data-subject="${esc(subject.id)}" class="${subject.id === app.subject ? "active" : ""}">${esc(subject.short || subject.name)}</button>`).join("");
    const subject = subjectById(app.subject);
    const tasks = totalProgress().tasks.filter((task) => task.subject === subject.id);
    const coreTasks = tasks.filter((task) => task.tier !== "extra");
    const extraTasks = tasks.filter((task) => task.tier === "extra");
    const coreDone = coreTasks.filter((task) => task.completed);
    const extraDone = extraTasks.filter((task) => task.completed);
    const coreTotalH = coreTasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const coreDoneH = coreDone.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const extraTotalH = extraTasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const priv = app.privateExams[subject.id] || {};
    const seatText = formatSeat(priv.seat);
    const privInfo = priv.location ? ` ｜ ${priv.location}${seatText ? `（${seatText}）` : ""}` : "";
    const weapons = (subject.weapons || []).map((weapon) => `<div class="weapon-row"><span>${esc(weapon.label || weapon.title)}</span><div class="action-row">${renderResourceAction(weapon, { compact: true })}${weapon.kind === "local" ? `<button class="chip" type="button" data-action="reveal-local" data-resource="${esc(weapon.resourceId)}">目录</button>` : ""}</div></div>`).join("");
    const videos = (subject.videos || []).map((video) => `<div class="video-row"><span>${video.tier ? `<span class="mini-tag">${esc(video.tier)}</span> ` : ""}${esc(video.title)}${video.ts ? ` · ${esc(video.ts)}` : ""}</span><div class="action-row"><a class="chip chip-zhiyun" href="${esc(safeHref(video.url))}" target="_blank" rel="noopener">智云 ↗</a></div></div>`).join("");
    const renderRow = (task) => `<label class="video-row"><span><strong>${esc(formatDate(task.date))}</strong> · ${esc(task.title)} <small class="muted">${(Number(task.hours) || 0).toFixed(1)}h</small></span><input type="checkbox" data-action="toggle" data-task-id="${esc(task.id)}" ${task.completed ? "checked" : ""}></label>`;
    const coreList = coreTasks.map(renderRow).join("");
    const extraList = extraTasks.map(renderRow).join("");
    const tierTaskPanels = `<div class="tier-split-grid ${extraTasks.length ? "has-two" : ""}">
      <section class="card tier-card tier-core" data-tier="core"><div class="tier-head"><div class="tier-head-main"><span class="tier-badge is-core">第一梯队</span><h3>核心必做主线</h3></div><span class="tier-meta">${coreDone.length}/${coreTasks.length} · ${coreTotalH.toFixed(1)}h</span></div><div class="video-list">${coreList || '<span class="muted">暂无任务</span>'}</div></section>
      ${extraTasks.length ? `<section class="card tier-card tier-extra" data-tier="extra"><div class="tier-head"><div class="tier-head-main"><span class="tier-badge is-extra">第二梯队</span><h3>拓展加练池（选刷）</h3></div><span class="tier-meta">${extraDone.length}/${extraTasks.length} · ${extraTotalH.toFixed(1)}h</span></div><div class="video-list">${extraList}</div></section>` : ""}
    </div>`;
    $("#subjectContent").innerHTML = `<section class="subject-hero" style="--subject-color:${esc(subject.color)}"><div><h2>${esc(subject.name || subject.short)}</h2><p>${esc(subject.examDate || "")} · ${esc(subject.examTime || "")} · ${esc(subject.format || "")}${esc(privInfo)}</p>${subject.redlines?.length ? `<details class="redlines-box"><summary>考场红线（${subject.redlines.length}）</summary><ul>${subject.redlines.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></details>` : ""}</div><div class="subject-stats"><div class="subject-stat"><strong>${coreDone.length}/${coreTasks.length}</strong><span>核心必做</span></div><div class="subject-stat"><strong>${coreDoneH.toFixed(1)}/${coreTotalH.toFixed(1)}h</strong><span>核心工时</span></div>${extraTasks.length ? `<div class="subject-stat"><strong>${extraDone.length}/${extraTasks.length}</strong><span>拓展选刷</span></div>` : ""}</div></section><div class="weapons-grid"><section class="card"><h3>资料与题库</h3><div class="weapon-list">${weapons || '<span class="muted">暂无资料</span>'}</div></section><section class="card"><h3>智云视频</h3><div class="video-list">${videos || '<span class="muted">暂无视频</span>'}</div></section></div>${tierTaskPanels}`;
  }

  function renderSync() {
    const info = app.companion.info;
    const savedRepo = localStorage.getItem(REPO_KEY) || app.schedule.companion?.syncRepo || "dou307/final-sprint-progress";
    const hasToken = Boolean(localStorage.getItem(TOKEN_KEY));
    const syncStatus = localStorage.getItem(SYNC_STATUS_KEY) || "未同步";
    $("#syncContent").innerHTML = `<div class="sync-grid"><section class="sync-card"><h2>日历导出 (.ics)</h2><div class="action-row"><button class="primary" id="downloadDynamicIcs" type="button">导出动态日历</button>${info.online ? '<button class="secondary" id="downloadPrivateIcs" type="button">导出含座位完整版</button>' : ""}</div><details><summary>导入方式</summary><p>Windows 双击 .ics 导入，iPhone 隔空投送或邮件打开后点「添加全部」。</p></details></section><section class="sync-card"><h2>本机服务</h2><div class="status-line"><i class="status-dot ${info.online ? "online" : ""}"></i><strong>${info.online ? `已连接 · ${info.health?.resourceCount || 0} 份资料` : "未连接"}</strong></div><div class="field-stack"><input id="companionUrl" value="${esc(app.companion.baseUrl)}" aria-label="本机服务地址"></div><div class="action-row"><button class="primary" id="probeCompanion" type="button">重检</button></div><details><summary>启动命令</summary><p>常驻自启：<code>.\\scripts\\install-autostart.ps1</code>，临时运行：<code>.\\scripts\\start.ps1</code></p></details></section><section class="sync-card"><h2>GitHub 私有库同步</h2><div class="field-stack"><input id="syncRepo" value="${esc(savedRepo)}" aria-label="同步私有仓库"><input id="syncToken" type="password" placeholder="${hasToken ? "已存令牌（留空沿用）" : "粘贴 GitHub PAT (repo 权限)"}" aria-label="GitHub 令牌"></div><div class="action-row"><button class="primary" id="syncNow" type="button">立即同步</button><button class="secondary" id="clearToken" type="button">清除令牌</button></div><p id="syncStatus" class="muted">${esc(syncStatus)}</p></section><section class="sync-card"><h2>备份与重置</h2><p class="muted">导入将覆盖本机进度，重置不可撤销。</p><div class="action-row"><button class="secondary" id="exportJson" type="button">导出 JSON</button><button class="secondary" id="importJson" type="button">导入 JSON</button><button class="secondary danger-btn" id="resetState" type="button">重置进度</button></div><input id="importFile" type="file" accept="application/json" hidden></section></div>`;
  }

  function renderAll() {
    updateCompanionPill();
    renderSidebar();
    renderCalendar();
    syncTimerData();
    renderToday();
    renderOverview();
    renderSubjects();
    renderSync();
    updateActiveView();
  }

  function updateActiveView(shouldScroll) {
    const hash = location.hash.replace("#", "") || "today";
    const view = ["today", "overview", "subjects", "sync"].includes(hash) ? hash : "today";
    $$(".view").forEach((element) => { element.hidden = element.dataset.view !== view; });
    $$("[data-view-link]").forEach((link) => link.classList.toggle("active", link.dataset.viewLink === view));
    if (shouldScroll) window.scrollTo(0, 0);
  }

  function taskById(taskId) {
    return getDayTasks().find((task) => task.id === taskId) || getBacklog().find((task) => task.id === taskId);
  }

  function handleTaskAction(element, action) {
    const taskId = element.dataset.taskId || element.closest("[data-task-id]")?.dataset.taskId;
    const task = taskById(taskId);
    if (action === "toggle" && taskId) {
      app.state = State.toggleCompletion(app.state, taskId, element.checked);
      save();
      renderAll();
    } else if (action === "toggle-subtask") {
      const subtaskId = element.dataset.subtaskId;
      app.state = State.toggleCompletion(app.state, `sub:${subtaskId}`, element.checked);
      save();
      renderToday();
    } else if (action === "toggle-subtasks" && task) {
      if (app.expandedTasks.has(task.id)) app.expandedTasks.delete(task.id);
      else app.expandedTasks.add(task.id);
      renderToday();
    } else if (action === "postpone" && task) {
      if (app.date >= RANGE_END) return;
      app.state = State.postponeTask(app.state, taskId, task.date || app.date);
      save();
      show("已顺延至明日", "撤销", () => {
        app.state = State.undoPostpone(app.state, taskId);
        save();
        renderAll();
      });
      renderAll();
    } else if (action === "undo-postpone" && task) {
      app.state = State.undoPostpone(app.state, taskId);
      save();
      show("已恢复至原计划日期");
      renderAll();
    } else if (action === "backlog" && task) {
      app.state = State.moveToBacklog(app.state, task, app.date);
      save();
      show("已移入机动池");
      renderAll();
    } else if (action === "restore-today" && task) {
      app.state = State.restoreBacklog(app.state, taskId, app.date);
      save();
      show(`已排入 ${formatDate(app.date)}`);
      renderAll();
    } else if (action === "restore-origin" && task) {
      app.state = State.restoreBacklog(app.state, taskId);
      save();
      show("已放回原计划日期");
      renderAll();
    } else if (action === "delete-custom") {
      app.state = State.deleteCustomTask(app.state, taskId);
      save();
      show("已删除自定义任务");
      renderAll();
    } else if (action === "focus" && task) {
      focusOnTask(task);
    } else if (action === "open-local") {
      app.companion.open(element.dataset.resource)
        .then((payload) => show(payload?.openedWith === "obsidian" ? "已在 Obsidian 中打开" : "已在本机打开文件"))
        .catch(() => show("本机服务未连接：运行 install-autostart.ps1 或 start.ps1 后可一键直开"));
    } else if (action === "reveal-local") {
      app.companion.reveal(element.dataset.resource)
        .then(() => show("已打开所在目录"))
        .catch(() => show("本机服务未连接，无法定位目录"));
    } else if (action === "preview") {
      app.companion.preview(element.dataset.resource)
        .then((payload) => openDrawer(payload.name, payload.content))
        .catch(() => show("本机服务未连接，无法内联速览文档"));
    }
  }

  function openDrawer(title, content) {
    const drawer = $("#drawer");
    drawer.hidden = false;
    drawer.innerHTML = `<div class="drawer-panel"><div class="drawer-head"><strong>${esc(title)}</strong><button class="drawer-close" type="button" data-close-drawer aria-label="关闭速览">×</button></div><div class="markdown-preview">${renderSafeMarkdown(content)}</div></div>`;
  }

  function timerTaskTitle(task) {
    const raw = String(task?.title || "").trim();
    if (task?.tier !== "extra") return raw;
    const match = raw.match(/^【选刷(?:·([^】]+))?】\s*(.*)$/);
    if (match) {
      const body = match[2].trim();
      const sub = match[1] && !body.includes(match[1]) ? `${match[1]} ` : "";
      return `[选刷] ${sub}${body}`.trim();
    }
    return raw.startsWith("[选刷]") ? raw : `[选刷] ${raw}`;
  }

  function timerTasks() {
    const all = getDayTasks();
    const sorted = [...all.filter((t) => t.tier !== "extra"), ...all.filter((t) => t.tier === "extra")];
    return sorted.map((task) => {
      const subject = subjectById(task.subject);
      return {
        id: task.id,
        time: task.tier === "extra" ? "选刷" : (task.time || "机动"),
        title: timerTaskTitle(task),
        subject: task.subject,
        subjectShort: subject.short || subject.name || task.subject,
        subjectColor: subject.color,
        minutes: taskMinutes(task),
        completed: Boolean(task.completed),
      };
    });
  }

  function todayFocusMinutes() {
    return Math.round(Object.values(app.state.focusMinutesByDay[app.date] || {}).reduce((sum, item) => sum + Number(item || 0), 0));
  }

  function syncTimerData() {
    if (!timerController) return;
    timerController.setData({
      dayTasks: timerTasks(),
      todayFocusMinutes: todayFocusMinutes(),
      companionUrl: app.companion?.baseUrl,
    });
  }

  function updateDocumentTitle(snapshot = timerController?.getSnapshot?.()) {
    if (snapshot?.running) {
      document.title = `[${formatClock(snapshot.seconds)}] 期末冲刺总控台…`;
    } else {
      document.title = DEFAULT_TITLE;
    }
  }

  function appliedTimerEventIds() {
    try {
      const value = JSON.parse(localStorage.getItem("final-sprint-timer-applied-v1") || "[]");
      return new Set(Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
    } catch {
      return new Set();
    }
  }

  function saveAppliedTimerEventIds(ids) {
    localStorage.setItem("final-sprint-timer-applied-v1", JSON.stringify([...ids].slice(-256)));
  }

  function consumeTimerEvents(payload) {
    const ids = appliedTimerEventIds();
    let changed = false;
    for (const event of payload?.focusEvents || []) {
      if (!event?.id || ids.has(event.id)) continue;
      const minutes = Math.max(0, Number(event.minutes) || 0);
      if (minutes > 0 && event.subject) {
        app.state = State.logFocus(app.state, event.subject, minutes, event.date || app.date);
        changed = true;
      }
      ids.add(event.id);
    }
    for (const event of payload?.taskCompletions || []) {
      if (!event?.id || ids.has(event.id)) continue;
      if (event.taskId) {
        app.state = State.toggleCompletion(app.state, event.taskId, event.completed !== false);
        changed = true;
      }
      ids.add(event.id);
    }
    saveAppliedTimerEventIds(ids);
    if (changed) {
      save();
      syncTimerData();
      renderAll();
    }
  }

  function focusOnTask(task) {
    if (!timerController) return;
    const displayTitle = timerTaskTitle(task);
    timerController.focusTask({
      id: task.id,
      title: displayTitle,
      subject: task.subject,
      subjectShort: subjectById(task.subject).short || task.subject,
      subjectColor: subjectById(task.subject).color,
      minutes: taskMinutes(task),
      logDate: app.date,
    }, { toggle: true });
    show(`已按本项时长（${taskMinutes(task)}m）开始专注：${displayTitle}`);
  }

  function downloadText(text, filename, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async function loadSchedule() {
    const response = await fetch("data/schedule.json", { cache: "no-store" });
    if (!response.ok) throw new Error("无法读取排程数据");
    app.schedule = await response.json();
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try { app.state = State.importState(saved); } catch { app.state = State.blankState(); }
    }
    app.date = clampDate(currentShanghaiDate());
  }

  function setSidebarOpen(open) {
    $("#sidebar").classList.toggle("is-open", open);
    $("#sidebarBackdrop").hidden = !open;
  }

  function clearDropStyles() {
    $$(".task-card.drop-before, .task-card.drop-after, .slot.is-drop-target, .slot-empty.is-drop-target").forEach((element) => {
      element.classList.remove("drop-before", "drop-after", "is-drop-target");
    });
  }

  function bindEvents() {
    addEventListener("hashchange", () => updateActiveView(true));
    addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !$("#drawer").hidden) $("#drawer").hidden = true;
      if (event.key === "Escape") setSidebarOpen(false);
    });
    document.addEventListener("click", async (event) => {
      const target = event.target.closest("button, a, input, [data-date], [data-jump-date], #drawer");
      if (!target) return;
      if (target.id === "drawer" && event.target === target) { $("#drawer").hidden = true; return; }
      if (target.dataset.closeDrawer != null) { $("#drawer").hidden = true; return; }
      if (target.dataset.date) { app.date = target.dataset.date; renderAll(); return; }
      if (target.dataset.jumpDate) { app.date = clampDate(target.dataset.jumpDate); location.hash = "#today"; renderAll(); return; }
      if (target.dataset.action && !["toggle", "toggle-subtask"].includes(target.dataset.action)) { handleTaskAction(target, target.dataset.action); return; }
      if (target.dataset.viewLink) {
        if (target.dataset.subject) {
          app.subject = target.dataset.subject;
          renderSubjects();
          renderSidebar();
        }
        setSidebarOpen(false);
        const nextHash = `#${target.dataset.viewLink}`;
        if (location.hash !== nextHash) location.hash = nextHash;
        updateActiveView(true);
        return;
      }
      if (target.dataset.milestoneFilter) { app.milestoneFilter = target.dataset.milestoneFilter; renderOverview(); return; }
      if (target.dataset.overviewSubject != null) { app.overviewSubject = target.dataset.overviewSubject; renderOverview(); return; }
      if (target.dataset.subject) { app.subject = target.dataset.subject; renderSubjects(); return; }

      const id = target.id;
      if (id === "sidebarToggle") {
        const collapsed = document.documentElement.dataset.sidebarCollapsed === "1";
        document.documentElement.dataset.sidebarCollapsed = collapsed ? "0" : "1";
        localStorage.setItem(SIDEBAR_KEY, collapsed ? "0" : "1");
        target.setAttribute("aria-expanded", String(collapsed));
        return;
      }
      if (id === "mobileMenuToggle") { setSidebarOpen(true); return; }
      if (id === "closeMobileMenu" || id === "sidebarBackdrop") { setSidebarOpen(false); return; }
      if (id === "calendarToggle") { app.calendarOpen = !app.calendarOpen; renderCalendar(); return; }
      if (id === "backlogShortcut") {
        app.date = clampDate(currentShanghaiDate());
        location.hash = "#today";
        renderAll();
        setTimeout(() => $("#backlogPanel")?.setAttribute("open", ""), 0);
        return;
      }
      if (id === "previewDailyPlan") {
        app.companion.preview(`plan-day-${app.date}`).then((payload) => openDrawer(payload.name, payload.content)).catch(() => show("未找到当日详规或本机未连接"));
        return;
      }
      if (id === "openDailyPlan") {
        app.companion.open(`plan-day-${app.date}`).then((payload) => show(payload?.openedWith === "obsidian" ? "已在 Obsidian 中打开" : "已在本机打开文件")).catch(() => show("本机服务未连接"));
        return;
      }
      if (id === "previewMasterPlan") {
        app.companion.preview("plan-master").then((payload) => openDrawer(payload.name, payload.content)).catch(() => show("未找到总规划或本机未连接"));
        return;
      }
      if (id === "openMasterPlan") {
        app.companion.open("plan-master").then((payload) => show(payload?.openedWith === "obsidian" ? "已在 Obsidian 中打开" : "已在本机打开文件")).catch(() => show("本机服务未连接"));
        return;
      }
      if (id === "saveReflection") {
        app.state = State.saveReflection(app.state, app.date, $("#reflectionText").value);
        save();
        renderToday();
        show("复盘已保存");
        return;
      }
      if (id === "probeCompanion") {
        await app.companion.setUrl($("#companionUrl").value);
        if (app.companion.info.online) {
          const privPayload = await app.companion.getPrivateExams();
          app.privateExams = privPayload.exams || {};
          app.privateClasses = privPayload.classes || {};
        } else {
          app.privateExams = {};
          app.privateClasses = {};
        }
        renderAll();
        show(app.companion.info.online ? "本机伴随服务已连接" : "本机服务未响应，保持离线模式");
        return;
      }
      if (id === "downloadDynamicIcs") {
        downloadText(ICS.generate(app.schedule, app.state, { privateExams: app.privateExams, privateClasses: app.privateClasses, tasksForDate: State.getTasksForDate }), "ZJU-2026-Finals-Dynamic.ics", "text/calendar;charset=utf-8");
        show("已导出动态日历 (.ics)");
        return;
      }
      if (id === "downloadPrivateIcs") {
        try {
          const blob = await app.companion.privateIcs();
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = "ZJU-2026-Finals-Private.ics";
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 0);
          show("已下载含考场座位完整日历");
        } catch (error) {
          show(`下载失败：${error.message}`);
        }
        return;
      }
      if (id === "exportJson") { downloadText(State.exportState(app.state), "final-sprint-backup.json", "application/json"); show("已导出 JSON 备份"); return; }
      if (id === "importJson") { $("#importFile")?.click(); return; }
      if (id === "resetState") {
        if (confirm("确认清空全部进度与排程修改吗？该操作不可撤销，建议先导出 JSON 备份。")) {
          const snap = timerController?.getSnapshot?.();
          const appliedIds = appliedTimerEventIds();
          for (const event of snap?.focusEvents || []) {
            if (event?.id) appliedIds.add(event.id);
          }
          for (const event of snap?.taskCompletions || []) {
            if (event?.id) appliedIds.add(event.id);
          }
          saveAppliedTimerEventIds(appliedIds);
          app.state = State.blankState();
          app.expandedTasks.clear();
          timerController?.reset();
          syncTimerData();
          updateDocumentTitle();
          save();
          renderAll();
          show("已恢复默认排程");
        }
        return;
      }
      if (id === "clearToken") { localStorage.removeItem(TOKEN_KEY); renderSync(); show("已清除本机令牌"); return; }
      if (id === "syncNow") {
        const repoValue = $("#syncRepo").value.trim();
        if (repoValue) localStorage.setItem(REPO_KEY, repoValue);
        const tokenInput = $("#syncToken").value.trim();
        if (tokenInput) localStorage.setItem(TOKEN_KEY, tokenInput);
        const engine = Sync.create({
          token: () => localStorage.getItem(TOKEN_KEY),
          repository: () => localStorage.getItem(REPO_KEY) || "dou307/final-sprint-progress",
          file: app.schedule.companion?.syncFile || "final-sprint-v1.json",
          read: () => app.state,
          apply: (value) => { app.state = value; save(); renderAll(); },
          validate: State.validateState,
          merge: State.mergeStates,
          status: (value) => {
            localStorage.setItem(SYNC_STATUS_KEY, value);
            const status = $("#syncStatus");
            if (status) status.textContent = value;
          },
        });
        engine.sync().then(() => renderSync()).catch(() => {});
      }
    });

    document.addEventListener("change", async (event) => {
      const target = event.target;
      if (target.dataset.action === "toggle") {
        handleTaskAction(target, "toggle");
        return;
      }
      if (target.dataset.action === "toggle-subtask") {
        handleTaskAction(target, "toggle-subtask");
        return;
      }
      if (target.dataset.milestone) {
        app.state = State.toggleCompletion(app.state, `milestone:${target.dataset.milestone}`, target.checked);
        save();
        renderAll();
        return;
      }
      if (target.id === "importFile") {
        const file = target.files && target.files[0];
        if (!file) return;
        if (!confirm("导入 JSON 将覆盖当前本机全部勾选与排程，是否继续？建议先点击「导出 JSON 备份」。")) {
          target.value = "";
          return;
        }
        try {
          app.state = State.importState(await file.text());
          save();
          renderAll();
          show("已导入备份并恢复进度");
        } catch (error) {
          show(`导入失败：${error.message}`);
        }
        target.value = "";
      }
    });

    document.addEventListener("submit", (event) => {
      if (event.target.id !== "addTaskForm") return;
      event.preventDefault();
      const form = new FormData(event.target);
      app.state = State.addCustomTask(app.state, {
        date: app.date,
        subject: form.get("subject"),
        slot: form.get("slot"),
        tier: form.get("tier") || "core",
        hours: form.get("hours"),
        title: form.get("title"),
        detail: form.get("detail"),
      });
      save();
      show("已新增自定义任务");
      renderAll();
    });

    document.addEventListener("dragstart", (event) => {
      const card = event.target.closest(".task-card[draggable='true']");
      if (!card) return;
      app.dragTaskId = card.dataset.taskId;
      card.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", app.dragTaskId);
    });
    document.addEventListener("dragover", (event) => {
      if (!app.dragTaskId) return;
      const targetCard = event.target.closest(".task-card");
      const slot = event.target.closest(".slot[data-slot]");
      if (!slot) return;
      event.preventDefault();
      clearDropStyles();
      if (targetCard && targetCard.dataset.taskId !== app.dragTaskId) {
        const box = targetCard.getBoundingClientRect();
        targetCard.classList.add(event.clientY < box.top + box.height / 2 ? "drop-before" : "drop-after");
      } else {
        slot.classList.add("is-drop-target");
        slot.querySelector(".slot-empty")?.classList.add("is-drop-target");
      }
    });
    document.addEventListener("drop", (event) => {
      if (!app.dragTaskId) return;
      const slot = event.target.closest(".slot[data-slot]");
      if (!slot) return;
      event.preventDefault();
      const targetCard = event.target.closest(".task-card");
      if (targetCard && targetCard.dataset.taskId === app.dragTaskId) {
        app.dragTaskId = "";
        clearDropStyles();
        return;
      }
      let position = "end";
      if (targetCard) {
        const box = targetCard.getBoundingClientRect();
        position = event.clientY < box.top + box.height / 2 ? "before" : "after";
      }
      try {
        app.state = State.reorderTask(app.state, app.schedule, app.date, app.dragTaskId, slot.dataset.slot, targetCard?.dataset.taskId || null, position);
        save();
        renderAll();
      } catch (error) {
        show(`排序失败：${error.message}`);
      }
      app.dragTaskId = "";
      clearDropStyles();
    });
    document.addEventListener("dragend", () => {
      app.dragTaskId = "";
      clearDropStyles();
      $$(".task-card.dragging").forEach((card) => card.classList.remove("dragging"));
    });

    $("#themeToggle").addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      localStorage.setItem(THEME_KEY, next);
    });
    $("#prevDay").addEventListener("click", () => { app.date = clampDate(State.addDays(app.date, -1)); renderAll(); });
    $("#nextDay").addEventListener("click", () => { app.date = clampDate(State.addDays(app.date, 1)); renderAll(); });
    $("#jumpToday").addEventListener("click", () => { app.date = clampDate(currentShanghaiDate()); renderAll(); });
  }

  async function init() {
    const savedTheme = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = savedTheme || (prefersDark ? "dark" : "light");
    document.documentElement.dataset.sidebarCollapsed = localStorage.getItem(SIDEBAR_KEY) === "1" ? "1" : "0";
    await loadSchedule();
    app.companion = Companion.create({ onStatus: updateCompanionPill });
    await app.companion.probe();
    if (app.companion.info.online) {
      const privPayload = await app.companion.getPrivateExams();
      app.privateExams = privPayload.exams || {};
      app.privateClasses = privPayload.classes || {};
    }
    timerController = FloatingTimer.mount({
      role: "hub",
      subject: "",
      source: "hub",
      dayTasks: timerTasks(),
      todayFocusMinutes: todayFocusMinutes(),
      companionUrl: app.companion.baseUrl,
      onConsumeEvents: consumeTimerEvents,
      onStateChange: (snapshot) => {
        updateDocumentTitle(snapshot);
        renderToday();
      },
    });
    renderAll();
    bindEvents();
  }

  init().catch((error) => {
    document.body.innerHTML = `<main style="padding:32px"><h1>启动失败</h1><p>${esc(error.message)}</p></main>`;
  });
})();
