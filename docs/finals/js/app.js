(function () {
  "use strict";

  const State = window.SprintState;
  const Sync = window.SprintSync;
  const ICS = window.SprintICS;
  const Companion = window.SprintCompanion;

  const STORAGE_KEY = "final-sprint-state-v1";
  const TIMER_STORAGE_KEY = "final-sprint-timer-v1";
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
    companion: null,
    expandedTasks: new Set(),
    calendarOpen: true,
    dragTaskId: "",
    timer: {
      mode: "task", // task | preset | custom | break
      preset: 25,
      totalSeconds: 25 * 60,
      seconds: 25 * 60,
      running: false,
      taskId: "",
      taskTitle: "",
      taskMinutes: 25,
      subject: "",
      logDate: RANGE_START,
      accumulatedSeconds: 0,
      committedMinutes: 0,
      segmentStartMs: 0,
      endAtMs: 0,
      soundEnabled: true,
      customOpen: false,
    },
  };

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
    const doneCount = tasks.filter((task) => task.completed).length;
    const totalHours = tasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const doneHours = tasks.filter((task) => task.completed).reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    return { tasks, doneCount, totalCount: tasks.length, doneHours, totalHours };
  }

  function renderSidebar() {
    const todayProgress = State.progressForDay(app.schedule, app.state, app.date);
    const global = totalProgress();
    $("#todayNavCount").textContent = `${todayProgress.doneCount}/${todayProgress.totalCount}`;
    $("#rangeNavCount").textContent = `${global.doneCount}/${global.totalCount}`;
    $("#globalTaskProgress").textContent = `${global.doneCount}/${global.totalCount}`;
    $("#globalHourProgress").textContent = `${global.doneHours.toFixed(1)}/${global.totalHours.toFixed(1)}h`;
    $("#globalTaskBar").style.width = `${global.totalCount ? (global.doneCount / global.totalCount) * 100 : 0}%`;
    $("#globalHourBar").style.width = `${global.totalHours ? (global.doneHours / global.totalHours) * 100 : 0}%`;
    const backlog = getBacklog();
    $("#backlogCount").textContent = String(backlog.length);
    $("#backlogShortcut").classList.toggle("is-hot", backlog.length > 0);

    const exams = app.schedule.milestones
      .filter((milestone) => milestone.type === "exam" && milestone.date >= currentShanghaiDate())
      .sort((left, right) => left.date.localeCompare(right.date))
      .slice(0, 3);
    $("#examNavList").innerHTML = exams.length ? exams.map((exam) => {
      const subject = subjectById(exam.subject);
      const diff = dateDiff(exam.date, currentShanghaiDate());
      const count = diff >= 0 ? `D-${diff}` : `D+${Math.abs(diff)}`;
      const privateExam = app.privateExams[exam.subject] || {};
      const seatText = formatSeat(privateExam.seat);
      const place = privateExam.location ? `${privateExam.location}${seatText ? ` · ${seatText}` : ""}` : exam.date.slice(5);
      return `<a class="exam-nav-item" href="#overview" data-view-link="overview"><i class="subject-dot" style="--subject-color:${esc(subject.color)}"></i><span class="exam-nav-meta"><b>${esc(subject.short || subject.name)}</b><small>${esc(place)}</small></span><strong class="exam-count">${count}</strong></a>`;
    }).join("") : '<span class="muted" style="padding:0 8px">暂无近期统考</span>';

    $("#subjectNavList").innerHTML = app.schedule.subjects.map((subject) => {
      const subjectTasks = global.tasks.filter((task) => task.subject === subject.id);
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
      const complete = progress.totalCount > 0 && progress.doneCount === progress.totalCount;
      const badges = calendarBadgesForDay(day.date);
      const hasExam = app.schedule.milestones.some((item) => item.date === day.date && item.type === "exam");
      cells.push(`<button class="calendar-cell ${app.date === day.date ? "is-selected" : ""} ${complete ? "is-complete" : ""} ${hasExam ? "has-exam" : ""}" type="button" data-date="${day.date}" aria-label="${day.date} ${day.phase}">
        <span class="calendar-top"><span class="calendar-date">${formatDate(day.date)}</span>${badges ? `<span class="calendar-labels">${badges}</span>` : ""}</span>
        <span class="calendar-progress"><span>${progress.doneCount}/${progress.totalCount}</span><span class="cal-hours">${progress.totalHours.toFixed(1)}h</span></span>
        <span class="calendar-bar"><i style="width:${progress.totalCount ? (progress.doneCount / progress.totalCount) * 100 : 0}%"></i></span>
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
    const isBound = app.timer.taskId === task.id && app.timer.mode !== "break";
    const running = app.timer.running && isBound;
    const paused = !app.timer.running && isBound && currentElapsedSeconds() > 0;
    const mins = taskMinutes(task);
    const focusLabel = running
      ? `● ${formatClock(app.timer.seconds)}`
      : paused
        ? `⏸ ${formatClock(app.timer.seconds)}`
        : `▶ 专注 ${mins}m`;
    let ops = "";
    if (isBacklog) {
      ops = `<button class="op-restore" type="button" data-action="restore-today" data-task-id="${esc(task.id)}">↑ 排回今日</button><button class="op-restore" type="button" data-action="restore-origin" data-task-id="${esc(task.id)}">↩ 回原日</button>${task.custom ? '<button class="op-delete" type="button" data-action="delete-custom" data-task-id="' + esc(task.id) + '">✕ 删除</button>' : ""}`;
    } else if (task.custom) {
      ops = `<button class="op-focus ${running ? "is-running" : ""}" type="button" data-action="focus" data-task-id="${esc(task.id)}">${focusLabel}</button><button class="op-delete" type="button" data-action="delete-custom" data-task-id="${esc(task.id)}">✕ 删除</button>`;
    } else {
      ops = `<button class="op-focus ${running ? "is-running" : ""}" type="button" data-action="focus" data-task-id="${esc(task.id)}">${focusLabel}</button>${task.postponed ? '<button class="op-restore" type="button" data-action="undo-postpone">↩ 回原日</button>' : ""}<button class="op-postpone" type="button" data-action="postpone" data-task-id="${esc(task.id)}" ${date === RANGE_END ? "disabled" : ""}>→ 顺延</button><button class="op-backlog" type="button" data-action="backlog" data-task-id="${esc(task.id)}">⇄ 机动</button>`;
    }
    return `<article class="task-card ${completed ? "done" : ""}" draggable="${isBacklog ? "false" : "true"}" data-task-id="${esc(task.id)}" data-task-date="${esc(date)}">
      <span class="drag-handle" aria-hidden="true" title="拖拽排序">⋮⋮</span>
      <input type="checkbox" data-action="toggle" data-task-id="${esc(task.id)}" ${completed ? "checked" : ""} aria-label="完成 ${esc(task.title)}">
      <div class="task-main">
        <div class="task-meta"><span class="subject-badge" style="--subject-color:${esc(subject.color)}">${esc(subject.short || subject.name)}</span>${task.tag ? `<span class="tag ${task.tag.includes("考试") ? "tag-exam" : task.tag.includes("DDL") ? "tag-ddl" : ""}">${esc(task.tag)}</span>` : ""}${task.postponedFrom ? `<span class="mini-tag">顺延自 ${formatDate(task.postponedFrom)}</span>` : ""}</div>
        <div class="task-title">${esc(task.title)}</div>
        <p class="task-detail">${esc(task.detail || "")}</p>
        ${actionButtons ? `<div class="task-links">${actionButtons}</div>` : ""}
        ${renderSubtasks(task)}
      </div>
      <div class="task-side"><span class="time-badge">${esc(task.time || "机动")}</span><span class="hours-badge">${(Number(task.hours) || 0).toFixed(1)}h</span><div class="task-ops">${ops}</div></div>
    </article>`;
  }

  function renderTimer(tasks) {
    const total = Math.max(60, app.timer.totalSeconds || app.timer.preset * 60);
    const progress = Math.min(1, Math.max(0, (total - app.timer.seconds) / total));
    const circumference = 2 * Math.PI * 40;
    const offset = circumference * (1 - progress);
    const isBreak = app.timer.mode === "break";
    const elapsed = currentElapsedSeconds();
    const status = isBreak
      ? (app.timer.running ? "短休中" : elapsed > 0 ? "短休暂停" : "短休待机")
      : (app.timer.running ? "专注中" : elapsed > 0 ? "已暂停" : "待机");
    const statusClass = isBreak ? "break" : app.timer.running ? "running" : elapsed > 0 ? "paused" : "";
    const clockText = formatClock(app.timer.seconds);
    const totalMins = Math.max(1, Math.round(total / 60));
    const modeLabel = isBreak
      ? `短休 ${totalMins}m`
      : app.timer.mode === "task"
        ? `本项 ${totalMins}m`
        : app.timer.mode === "custom"
          ? `自定 ${totalMins}m`
          : `${totalMins}m 模式`;
    const optionTasks = [...tasks];
    if (app.timer.taskId && !optionTasks.some((task) => task.id === app.timer.taskId)) {
      optionTasks.unshift({
        id: app.timer.taskId,
        time: formatDate(app.timer.logDate || app.date),
        title: app.timer.taskTitle || app.timer.taskId,
        hours: (app.timer.taskMinutes || 25) / 60,
      });
    }
    const taskOptions = optionTasks.length
      ? optionTasks.map((task) => `<option value="${esc(task.id)}" ${task.id === app.timer.taskId ? "selected" : ""}>${esc(task.time || "机动")} · ${esc(task.title)} (${taskMinutes(task)}m)</option>`).join("")
      : '<option value="">今天没有任务</option>';
    const boundMinutes = app.timer.taskMinutes || (tasks[0] ? taskMinutes(tasks[0]) : 25);
    const todayFocus = Math.round(
      app.state.focusMinutesByDay[app.date]
        ? Object.values(app.state.focusMinutesByDay[app.date]).reduce((sum, item) => sum + Number(item || 0), 0)
        : 0,
    );
    const mainBtnText = app.timer.running
      ? (isBreak ? "⏸ 暂停休息" : "⏸ 暂停记时")
      : (elapsed > 0 ? (isBreak ? "▶ 继续休息" : "▶ 继续专注") : (isBreak ? "▶ 开始短休" : "▶ 开始专注"));
    const showFinish = !isBreak && app.timer.taskId && (app.timer.running || elapsed > 0);
    return `<section class="timer-card">
      <div class="timer-head">
        <div class="timer-title"><span>专注计时</span><span class="timer-status ${statusClass}">${status}</span></div>
        <div class="timer-head-right"><span class="timer-today">今日 ${todayFocus}m</span><button class="timer-sound ${app.timer.soundEnabled ? "" : "is-muted"}" type="button" data-timer="toggle-sound" aria-label="${app.timer.soundEnabled ? "关闭结束提示音" : "开启结束提示音"}" title="${app.timer.soundEnabled ? "结束提示音：开" : "结束提示音：关"}">${app.timer.soundEnabled ? "🔔" : "🔕"}</button></div>
      </div>
      <div class="timer-ring ${app.timer.running ? "running" : ""} ${isBreak ? "is-break" : ""}"><svg viewBox="0 0 96 96" aria-label="专注进度"><circle class="timer-ring-track" cx="48" cy="48" r="40"></circle><circle class="timer-ring-fill" cx="48" cy="48" r="40" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"></circle></svg><div class="timer-ring-center"><span class="timer-clock ${clockText.length > 5 ? "is-long" : ""}">${clockText}</span><span class="timer-mode">${esc(modeLabel)}</span></div></div>
      <div class="timer-controls">
        <select id="timerTaskSelect" class="timer-task-select" aria-label="选择今日专注任务">${taskOptions}</select>
        <div class="timer-presets"><button type="button" class="timer-task-dur ${app.timer.mode === "task" ? "active" : ""}" data-timer="use-task" title="使用当前任务计划时长">本项 ${boundMinutes}m</button>${[25, 45, 50].map((value) => `<button type="button" data-timer-preset="${value}" class="${app.timer.mode === "preset" && app.timer.preset === value ? "active" : ""}">${value}m</button>`).join("")}</div>
        <div class="timer-tools"><button type="button" class="is-break ${isBreak ? "active" : ""}" data-timer="break" title="5 分钟短休，不计入科目工时">短休 5m</button><button type="button" data-timer="adjust" data-delta="-5" title="减少 5 分钟">−5m</button><button type="button" data-timer="adjust" data-delta="5" title="延长 5 分钟">+5m</button><button type="button" class="${app.timer.mode === "custom" || app.timer.customOpen ? "active" : ""}" data-timer="toggle-custom" title="自定义分钟数">自定</button></div>
        ${app.timer.customOpen ? `<div class="timer-custom-row"><input id="timerCustomInput" type="number" min="1" max="480" value="${totalMins}" aria-label="自定义专注分钟数" placeholder="1-480 分钟"><button type="button" data-timer="apply-custom">设定</button></div>` : ""}
        <div class="timer-actions"><button class="timer-main ${app.timer.running ? "running" : ""}" type="button" data-timer="start">${mainBtnText}</button>${showFinish ? '<button class="timer-finish" type="button" data-timer="finish" title="记录已专注时长并标记任务完成">✓ 完成</button>' : ""}<button class="timer-reset" type="button" data-timer="reset">重置</button></div>
      </div>
    </section>`;
  }

  function renderToday() {
    const day = dayByDate(app.date);
    const tasks = getDayTasks();
    const progress = State.progressForDay(app.schedule, app.state, app.date);
    const backlog = getBacklog();
    $("#selectedDateLabel")?.remove();
    $("#todaySubtitle").textContent = `${formatDate(app.date)} · ${day?.weekday || ""} · ${day?.phase || ""}${day?.theme ? ` · ${day.theme}` : ""}`;
    const slots = SLOT_ORDER.map((slot) => {
      const slotTasks = tasks.filter((task) => task.slot === slot);
      const hours = slotTasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
      return `<section class="slot" data-slot="${slot}"><div class="slot-head"><h2>${SLOT_NAMES[slot]}</h2><span class="slot-hours">${slotTasks.length} 项 · ${hours.toFixed(1)}h</span></div><div class="task-list">${slotTasks.length ? slotTasks.map((task) => renderTask(task, app.date, false)).join("") : '<div class="slot-empty" data-slot-empty="true">拖拽任务到这里安排时段</div>'}</div></section>`;
    }).join("");
    $("#todayContent").innerHTML = `<div class="today-top-grid"><section class="progress-strip"><h2>${esc(day?.phase || "今日进度")}</h2><div class="progress-numbers"><div class="progress-stat is-ok"><strong>${progress.doneCount}/${progress.totalCount}</strong><span>任务完成</span></div><div class="progress-stat"><strong>${progress.doneHours.toFixed(1)}h</strong><span>已完成工时</span></div><div class="progress-stat is-purple"><strong>${progress.totalHours.toFixed(1)}h</strong><span>今日净工时</span></div></div><div class="bar"><i style="width:${progress.totalCount ? (progress.doneCount / progress.totalCount) * 100 : 0}%"></i></div>${day?.alert ? `<p class="progress-note is-alert">${esc(day.alert)}</p>` : ""}</section>${renderTimer(tasks)}</div><div class="slots">${slots}</div>${backlog.length ? `<details class="slot backlog-card" id="backlogPanel"><summary>机动池（${backlog.length}）</summary><div class="task-list">${backlog.map((task) => renderTask({ ...task, slot: "flex" }, app.date, true)).join("")}</div></details>` : ""}<details class="card reflection"><summary>今日复盘${app.state.reflections[app.date]?.text ? "（已存）" : ""}</summary><textarea id="reflectionText" placeholder="卡点 / 明日第一步">${esc(app.state.reflections[app.date]?.text || "")}</textarea><div class="action-row"><button class="primary" id="saveReflection" type="button">保存</button></div></details><section class="card add-task"><details><summary>新增自定义任务</summary><form id="addTaskForm"><select name="subject" aria-label="科目">${app.schedule.subjects.map((subject) => `<option value="${esc(subject.id)}">${esc(subject.short || subject.name)}</option>`).join("")}</select><select name="slot" aria-label="时段"><option value="morning">上午</option><option value="afternoon">下午</option><option value="evening">晚间</option></select><input name="hours" type="number" min="0.1" step="0.1" value="0.5" aria-label="工时"><input name="title" required placeholder="任务标题" aria-label="任务标题"><input name="detail" placeholder="任务细节" aria-label="任务细节"><button class="primary" type="submit">添加任务</button></form></details></section>`;
  }

  function renderOverview() {
    const exams = app.schedule.milestones.filter((item) => item.type === "exam");
    $("#examGrid").innerHTML = exams.map((exam) => {
      const subject = subjectById(exam.subject);
      const privateExam = app.privateExams[exam.subject] || {};
      const diff = dateDiff(exam.date, currentShanghaiDate());
      const count = diff >= 0 ? `D-${diff}` : `D+${Math.abs(diff)}`;
      const location = privateExam.location || subject.campus || "";
      const seatText = formatSeat(privateExam.seat);
      return `<article class="exam-card" style="--subject-color:${esc(subject.color)}"><strong>${esc(subject.name || subject.short)}</strong><span class="exam-count">${count}</span><small>${esc(exam.date)} · ${esc(exam.time || subject.examTime || "")}</small><small>${esc(location)}${seatText ? ` · <span class="private-badge">${esc(seatText)}</span>` : ""}</small></article>`;
    }).join("");
    const filters = ["all", "exam", "ddl", "class", "update"];
    $("#milestoneFilters").innerHTML = filters.map((filter) => `<button type="button" data-milestone-filter="${filter}" class="${app.milestoneFilter === filter ? "active" : ""}">${filter === "all" ? "全部" : filter === "exam" ? "考试" : filter === "ddl" ? "DDL" : filter === "class" ? "课程" : "更新"}</button>`).join("");
    const milestones = app.schedule.milestones.filter((item) => app.milestoneFilter === "all" || item.type === app.milestoneFilter);
    $("#milestoneList").innerHTML = milestones.map((item) => `<label class="milestone ${app.state.completed[`milestone:${item.id}`] ? "done" : ""}"><input type="checkbox" data-milestone="${esc(item.id)}" ${app.state.completed[`milestone:${item.id}`] ? "checked" : ""}><span><strong>${esc(item.date)} · ${esc(item.title)}</strong><small>${esc(item.detail || "")}</small></span></label>`).join("");
    const subjects = ["", ...app.schedule.subjects.map((subject) => subject.id)];
    $("#overviewSubjectFilter").innerHTML = subjects.map((subjectId) => `<button type="button" data-overview-subject="${esc(subjectId)}" class="${app.overviewSubject === subjectId ? "active" : ""}">${subjectId ? esc(subjectById(subjectId).short || subjectId) : "全部科目"}</button>`).join("");
    const rows = days().map((day) => {
      const tasks = getDayTasks(day.date).filter((task) => !app.overviewSubject || task.subject === app.overviewSubject);
      return `<tr><td><button class="chip" type="button" data-jump-date="${day.date}">${esc(day.date)}</button></td><td>${esc(day.phase)}</td><td>${tasks.length} 项</td><td>${tasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0).toFixed(1)}h</td><td>${tasks.filter((task) => task.completed).length}/${tasks.length}</td></tr>`;
    }).join("");
    $("#scheduleTable").innerHTML = `<table><thead><tr><th>日期</th><th>阶段</th><th>任务</th><th>工时</th><th>完成</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function renderSubjects() {
    if (!app.subject) app.subject = app.schedule.subjects[0]?.id || "";
    $("#subjectTabs").innerHTML = app.schedule.subjects.map((subject) => `<button type="button" data-subject="${esc(subject.id)}" class="${subject.id === app.subject ? "active" : ""}">${esc(subject.short || subject.name)}</button>`).join("");
    const subject = subjectById(app.subject);
    const tasks = totalProgress().tasks.filter((task) => task.subject === subject.id);
    const done = tasks.filter((task) => task.completed);
    const priv = app.privateExams[subject.id] || {};
    const seatText = formatSeat(priv.seat);
    const privInfo = priv.location ? ` ｜ ${priv.location}${seatText ? `（${seatText}）` : ""}` : "";
    const weapons = (subject.weapons || []).map((weapon) => `<div class="weapon-row"><span>${esc(weapon.label || weapon.title)}</span><div class="action-row">${renderResourceAction(weapon, { compact: true })}${weapon.kind === "local" ? `<button class="chip" type="button" data-action="reveal-local" data-resource="${esc(weapon.resourceId)}">目录</button>` : ""}</div></div>`).join("");
    const videos = (subject.videos || []).map((video) => `<div class="video-row"><span>${video.tier ? `<span class="mini-tag">${esc(video.tier)}</span> ` : ""}${esc(video.title)}${video.ts ? ` · ${esc(video.ts)}` : ""}</span><div class="action-row"><a class="chip chip-zhiyun" href="${esc(safeHref(video.url))}" target="_blank" rel="noopener">智云 ↗</a></div></div>`).join("");
    const checklist = tasks.map((task) => `<label class="video-row"><span><strong>${esc(formatDate(task.date))}</strong> · ${esc(task.title)} <small class="muted">${(Number(task.hours) || 0).toFixed(1)}h</small></span><input type="checkbox" data-action="toggle" data-task-id="${esc(task.id)}" ${task.completed ? "checked" : ""}></label>`).join("");
    $("#subjectContent").innerHTML = `<section class="subject-hero" style="--subject-color:${esc(subject.color)}"><div><h2>${esc(subject.name || subject.short)}</h2><p>${esc(subject.examDate || "")} · ${esc(subject.examTime || "")} · ${esc(subject.format || "")}${esc(privInfo)}</p>${subject.redlines?.length ? `<details class="redlines-box"><summary>考场红线（${subject.redlines.length}）</summary><ul>${subject.redlines.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></details>` : ""}</div><div class="subject-stats"><div class="subject-stat"><strong>${done.length}/${tasks.length}</strong><span>任务完成</span></div><div class="subject-stat"><strong>${done.reduce((sum, task) => sum + (Number(task.hours) || 0), 0).toFixed(1)}h</strong><span>已完成工时</span></div></div></section><div class="weapons-grid"><section class="card"><h3>资料与题库</h3><div class="weapon-list">${weapons || '<span class="muted">暂无资料</span>'}</div></section><section class="card"><h3>智云视频</h3><div class="video-list">${videos || '<span class="muted">暂无视频</span>'}</div></section></div><section class="card subject-task-list"><h3>任务清单</h3><div class="video-list">${checklist || '<span class="muted">暂无任务</span>'}</div></section>`;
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

  function currentElapsedSeconds(now = Date.now()) {
    const runningExtra = app.timer.running && app.timer.segmentStartMs
      ? Math.max(0, Math.floor((now - app.timer.segmentStartMs) / 1000))
      : 0;
    return Math.max(0, (app.timer.accumulatedSeconds || 0) + runningExtra);
  }

  function saveTimerSnapshot() {
    try {
      localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify({
        mode: app.timer.mode,
        preset: app.timer.preset,
        totalSeconds: app.timer.totalSeconds,
        seconds: app.timer.seconds,
        running: app.timer.running,
        taskId: app.timer.taskId,
        taskTitle: app.timer.taskTitle,
        taskMinutes: app.timer.taskMinutes,
        subject: app.timer.subject,
        logDate: app.timer.logDate,
        accumulatedSeconds: app.timer.accumulatedSeconds,
        committedMinutes: app.timer.committedMinutes,
        segmentStartMs: app.timer.segmentStartMs,
        endAtMs: app.timer.endAtMs,
        soundEnabled: app.timer.soundEnabled,
      }));
    } catch {}
  }

  function playChime() {
    if (!app.timer.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [523.25, 659.25].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        const start = ctx.currentTime + idx * 0.16;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.11, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.34);
      });
      setTimeout(() => ctx.close().catch(() => {}), 800);
    } catch {}
  }

  function commitUnloggedFocus(roundUpShort = false, now = Date.now()) {
    if (app.timer.mode === "break" || !app.timer.subject) return 0;
    const elapsed = currentElapsedSeconds(now);
    const targetMins = roundUpShort
      ? (elapsed >= 30 ? Math.max(1, Math.round(elapsed / 60)) : 0)
      : Math.floor(elapsed / 60);
    const delta = Math.max(0, targetMins - (app.timer.committedMinutes || 0));
    if (delta > 0) {
      app.state = State.logFocus(app.state, app.timer.subject, delta, app.timer.logDate || app.date);
      app.timer.committedMinutes = (app.timer.committedMinutes || 0) + delta;
      save();
    }
    return delta;
  }

  function bindTaskToTimer(task, { resetDuration = true } = {}) {
    if (!task) return;
    const mins = taskMinutes(task);
    app.timer.taskId = task.id;
    app.timer.taskTitle = task.title;
    app.timer.taskMinutes = mins;
    app.timer.subject = task.subject;
    app.timer.logDate = app.date;
    if (resetDuration) {
      app.timer.mode = "task";
      app.timer.totalSeconds = mins * 60;
      app.timer.seconds = mins * 60;
      app.timer.accumulatedSeconds = 0;
      app.timer.committedMinutes = 0;
      app.timer.segmentStartMs = 0;
      app.timer.endAtMs = 0;
      app.timer.running = false;
      app.timer.customOpen = false;
    }
  }

  function syncIdleTimerForDate() {
    if (app.timer.running || app.timer.accumulatedSeconds > 0 || app.timer.mode === "break") return;
    const tasks = getDayTasks(app.date);
    const existing = tasks.find((task) => task.id === app.timer.taskId);
    const pick = existing || tasks.find((task) => !task.completed) || tasks[0];
    if (pick) {
      const keepCustom = existing && (app.timer.mode === "preset" || app.timer.mode === "custom");
      bindTaskToTimer(pick, { resetDuration: !keepCustom });
      saveTimerSnapshot();
    }
  }

  function updateDocumentTitle() {
    if (!app.timer.running) {
      document.title = DEFAULT_TITLE;
      return;
    }
    const prefix = app.timer.mode === "break" ? `休 ${formatClock(app.timer.seconds)}` : formatClock(app.timer.seconds);
    document.title = `[${prefix}] ${DEFAULT_TITLE}`;
  }

  function focusOnTask(task) {
    if (app.timer.taskId === task.id && app.timer.mode !== "break") {
      if (app.timer.running) {
        pauseTimer(false);
        return;
      }
      if (currentElapsedSeconds() > 0 && app.timer.seconds > 0) {
        startTimer();
        show(`继续专注：${task.title}`);
        return;
      }
    }
    if (app.timer.running || currentElapsedSeconds() > 0) {
      const prevLogged = commitUnloggedFocus(false);
      if (prevLogged > 0) show(`已为上一项记入 ${prevLogged} 分钟专注`);
    }
    bindTaskToTimer(task, { resetDuration: true });
    startTimer();
    show(`已按本项时长（${app.timer.taskMinutes}m）开始专注：${task.title}`);
  }

  function startTimer() {
    if (app.timer.mode !== "break" && !app.timer.taskId) {
      const first = getDayTasks().find((task) => !task.completed) || getDayTasks()[0];
      if (first) bindTaskToTimer(first, { resetDuration: true });
    }
    if (app.timer.mode !== "break" && !app.timer.taskId) {
      show("请先选择一个任务");
      return;
    }
    if (app.timer.seconds <= 0) {
      app.timer.seconds = Math.max(60, app.timer.totalSeconds || app.timer.preset * 60);
      app.timer.accumulatedSeconds = 0;
      app.timer.committedMinutes = 0;
    }
    const now = Date.now();
    app.timer.running = true;
    app.timer.customOpen = false;
    app.timer.segmentStartMs = now;
    app.timer.endAtMs = now + app.timer.seconds * 1000;
    updateDocumentTitle();
    saveTimerSnapshot();
    renderToday();
  }

  function pauseTimer(completedFull, now = Date.now()) {
    const elapsed = currentElapsedSeconds(now);
    const wasBreak = app.timer.mode === "break";
    const boundTaskId = app.timer.taskId;
    const boundSubject = app.timer.subject;
    app.timer.accumulatedSeconds = elapsed;
    app.timer.running = false;
    app.timer.segmentStartMs = 0;
    app.timer.endAtMs = 0;
    const delta = commitUnloggedFocus(Boolean(completedFull), now);
    const totalLogged = app.timer.committedMinutes || 0;
    if (completedFull) {
      app.timer.seconds = 0;
      app.timer.accumulatedSeconds = 0;
      app.timer.committedMinutes = 0;
      playChime();
    }
    updateDocumentTitle();
    saveTimerSnapshot();
    renderAll();
    if (completedFull) {
      if (wasBreak) {
        show("短休结束，准备回到任务！", "继续本项", () => {
          const bound = taskById(boundTaskId) || getDayTasks()[0];
          if (bound) focusOnTask(bound);
        });
      } else {
        const msg = totalLogged > 0
          ? `本轮专注完成（已记 ${totalLogged}m · ${subjectById(boundSubject).short}）`
          : "本轮专注完成";
        if (boundTaskId && !app.state.completed[boundTaskId]) {
          show(msg, "标记完成", () => {
            app.state = State.toggleCompletion(app.state, boundTaskId, true);
            save();
            renderAll();
            show("已标记任务完成");
          });
        } else {
          show(msg, "短休 5m", () => {
            app.timer.mode = "break";
            app.timer.totalSeconds = 5 * 60;
            app.timer.seconds = 5 * 60;
            app.timer.accumulatedSeconds = 0;
            app.timer.committedMinutes = 0;
            startTimer();
          });
        }
      }
    } else if (delta > 0 && !wasBreak) {
      show(`已暂停并记入 ${delta} 分钟专注 · ${subjectById(boundSubject).short}`);
    }
  }

  function finishTimerAndComplete() {
    if (app.timer.mode === "break" || !app.timer.taskId) return;
    const now = Date.now();
    const taskId = app.timer.taskId;
    const subject = app.timer.subject;
    const wasDone = Boolean(app.state.completed[taskId]);
    app.timer.accumulatedSeconds = currentElapsedSeconds(now);
    app.timer.running = false;
    app.timer.segmentStartMs = 0;
    app.timer.endAtMs = 0;
    const delta = commitUnloggedFocus(true, now);
    const totalLogged = app.timer.committedMinutes || 0;
    app.timer.accumulatedSeconds = 0;
    app.timer.committedMinutes = 0;
    app.timer.seconds = app.timer.totalSeconds;
    app.state = State.toggleCompletion(app.state, taskId, true);
    save();
    updateDocumentTitle();
    saveTimerSnapshot();
    renderAll();
    const note = totalLogged > 0 ? `已完成并记入 ${totalLogged}m · ${subjectById(subject).short}` : "已标记本项完成";
    show(note, wasDone ? "" : "撤销完成", wasDone ? null : () => {
      app.state = State.toggleCompletion(app.state, taskId, false);
      save();
      renderAll();
    });
    if (delta > 0) playChime();
  }

  function adjustTimerMinutes(deltaMins) {
    const deltaSec = Number(deltaMins) * 60;
    if (!Number.isFinite(deltaSec) || deltaSec === 0) return;
    const now = Date.now();
    if (app.timer.running) {
      const currentRem = Math.max(0, Math.ceil((app.timer.endAtMs - now) / 1000));
      const nextRem = Math.max(60, Math.min(480 * 60, currentRem + deltaSec));
      const applied = nextRem - currentRem;
      app.timer.seconds = nextRem;
      app.timer.totalSeconds = Math.max(nextRem, Math.min(480 * 60, app.timer.totalSeconds + applied));
      app.timer.endAtMs = now + nextRem * 1000;
    } else {
      const nextTotal = Math.max(60, Math.min(480 * 60, app.timer.totalSeconds + deltaSec));
      const nextRem = Math.max(60, Math.min(nextTotal, app.timer.seconds + deltaSec));
      app.timer.totalSeconds = nextTotal;
      app.timer.seconds = nextRem;
      if (app.timer.mode === "preset" || app.timer.mode === "task") app.timer.mode = "custom";
    }
    updateDocumentTitle();
    saveTimerSnapshot();
    renderToday();
  }

  function restoreTimerSnapshot() {
    try {
      const raw = localStorage.getItem(TIMER_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;
      app.timer.soundEnabled = saved.soundEnabled !== false;
      app.timer.preset = [25, 45, 50].includes(Number(saved.preset)) ? Number(saved.preset) : 25;
      app.timer.mode = ["task", "preset", "custom", "break"].includes(saved.mode) ? saved.mode : "task";
      app.timer.totalSeconds = Math.max(60, Math.min(480 * 60, Number(saved.totalSeconds) || 25 * 60));
      app.timer.seconds = Math.max(0, Math.min(app.timer.totalSeconds, Number(saved.seconds) || app.timer.totalSeconds));
      app.timer.taskId = String(saved.taskId || "");
      app.timer.taskTitle = String(saved.taskTitle || "");
      app.timer.taskMinutes = Math.max(1, Math.min(480, Number(saved.taskMinutes) || 25));
      app.timer.subject = String(saved.subject || "");
      app.timer.logDate = String(saved.logDate || app.date);
      app.timer.accumulatedSeconds = Math.max(0, Number(saved.accumulatedSeconds) || 0);
      app.timer.committedMinutes = Math.max(0, Number(saved.committedMinutes) || 0);
      if (saved.running && Number(saved.endAtMs) > 0) {
        const now = Date.now();
        app.timer.segmentStartMs = Number(saved.segmentStartMs) || now;
        app.timer.endAtMs = Number(saved.endAtMs);
        const remaining = Math.max(0, Math.ceil((app.timer.endAtMs - now) / 1000));
        if (remaining === 0) {
          app.timer.accumulatedSeconds += Math.max(0, Math.floor((app.timer.endAtMs - app.timer.segmentStartMs) / 1000));
          app.timer.running = false;
          app.timer.segmentStartMs = 0;
          app.timer.endAtMs = 0;
          app.timer.seconds = app.timer.totalSeconds;
          const delta = commitUnloggedFocus(true, app.timer.endAtMs || now);
          app.timer.accumulatedSeconds = 0;
          app.timer.committedMinutes = 0;
          saveTimerSnapshot();
          if (delta > 0) show(`上一段专注已完成，已自动补记 ${delta} 分钟`);
        } else {
          app.timer.running = true;
          app.timer.seconds = remaining;
          updateDocumentTitle();
        }
      }
    } catch {}
  }

  function timerTick() {
    if (!app.timer.running) return;
    const now = Date.now();
    const remaining = Math.max(0, Math.ceil((app.timer.endAtMs - now) / 1000));
    app.timer.seconds = remaining;
    if (remaining === 0) {
      pauseTimer(true, now);
      return;
    }
    updateDocumentTitle();
    const clockText = formatClock(remaining);
    const clock = $(".timer-clock");
    if (clock) {
      clock.textContent = clockText;
      clock.classList.toggle("is-long", clockText.length > 5);
    }
    const fill = $(".timer-ring-fill");
    if (fill) {
      const total = Math.max(60, app.timer.totalSeconds || app.timer.preset * 60);
      const progress = Math.min(1, Math.max(0, (total - remaining) / total));
      const circumference = 2 * Math.PI * 40;
      fill.setAttribute("stroke-dashoffset", String(circumference * (1 - progress)));
    }
    if (app.timer.mode !== "break" && app.timer.taskId) {
      const activeBtn = $(`.op-focus.is-running[data-task-id="${CSS.escape(app.timer.taskId)}"]`);
      if (activeBtn) activeBtn.textContent = `● ${clockText}`;
    }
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
      if (event.key === "Enter" && event.target?.id === "timerCustomInput") {
        event.preventDefault();
        $("[data-timer='apply-custom']")?.click();
      }
    });
    document.addEventListener("click", async (event) => {
      const target = event.target.closest("button, a, input, [data-date], [data-jump-date], #drawer");
      if (!target) return;
      if (target.id === "drawer" && event.target === target) { $("#drawer").hidden = true; return; }
      if (target.dataset.closeDrawer != null) { $("#drawer").hidden = true; return; }
      if (target.dataset.date) { app.date = target.dataset.date; syncIdleTimerForDate(); renderAll(); return; }
      if (target.dataset.jumpDate) { app.date = clampDate(target.dataset.jumpDate); syncIdleTimerForDate(); location.hash = "#today"; renderAll(); return; }
      if (target.dataset.action && !["toggle", "toggle-subtask"].includes(target.dataset.action)) { handleTaskAction(target, target.dataset.action); return; }
      if (target.dataset.timerPreset) {
        if (app.timer.running) pauseTimer(false);
        const mins = Number(target.dataset.timerPreset);
        app.timer.mode = "preset";
        app.timer.preset = mins;
        app.timer.totalSeconds = mins * 60;
        app.timer.seconds = mins * 60;
        app.timer.accumulatedSeconds = 0;
        app.timer.committedMinutes = 0;
        app.timer.customOpen = false;
        updateDocumentTitle();
        saveTimerSnapshot();
        renderToday();
        return;
      }
      if (target.dataset.timer === "use-task") {
        if (app.timer.running) pauseTimer(false);
        const bound = taskById(app.timer.taskId) || getDayTasks().find((t) => !t.completed) || getDayTasks()[0];
        if (bound) bindTaskToTimer(bound, { resetDuration: true });
        else {
          app.timer.mode = "task";
          app.timer.totalSeconds = app.timer.taskMinutes * 60;
          app.timer.seconds = app.timer.totalSeconds;
          app.timer.accumulatedSeconds = 0;
          app.timer.committedMinutes = 0;
        }
        updateDocumentTitle();
        saveTimerSnapshot();
        renderToday();
        return;
      }
      if (target.dataset.timer === "break") {
        if (app.timer.running) pauseTimer(false);
        app.timer.mode = "break";
        app.timer.totalSeconds = 5 * 60;
        app.timer.seconds = 5 * 60;
        app.timer.accumulatedSeconds = 0;
        app.timer.committedMinutes = 0;
        app.timer.customOpen = false;
        updateDocumentTitle();
        saveTimerSnapshot();
        renderToday();
        return;
      }
      if (target.dataset.timer === "adjust") {
        adjustTimerMinutes(Number(target.dataset.delta || 0));
        return;
      }
      if (target.dataset.timer === "toggle-custom") {
        app.timer.customOpen = !app.timer.customOpen;
        renderToday();
        if (app.timer.customOpen) $("#timerCustomInput")?.focus();
        return;
      }
      if (target.dataset.timer === "apply-custom") {
        const raw = Number($("#timerCustomInput")?.value);
        if (!Number.isFinite(raw) || raw < 1 || raw > 480) {
          show("请输入 1–480 之间的分钟数");
          return;
        }
        if (app.timer.running) pauseTimer(false);
        const mins = Math.round(raw);
        app.timer.mode = "custom";
        app.timer.totalSeconds = mins * 60;
        app.timer.seconds = mins * 60;
        app.timer.accumulatedSeconds = 0;
        app.timer.committedMinutes = 0;
        app.timer.customOpen = false;
        updateDocumentTitle();
        saveTimerSnapshot();
        renderToday();
        return;
      }
      if (target.dataset.timer === "toggle-sound") {
        app.timer.soundEnabled = !app.timer.soundEnabled;
        saveTimerSnapshot();
        if (app.timer.soundEnabled) playChime();
        renderToday();
        return;
      }
      if (target.dataset.timer === "finish") { finishTimerAndComplete(); return; }
      if (target.dataset.timer === "start") { app.timer.running ? pauseTimer(false) : startTimer(); return; }
      if (target.dataset.timer === "reset") {
        if (app.timer.running || currentElapsedSeconds() > 0) {
          const logged = commitUnloggedFocus(false);
          if (logged > 0) show(`重置前已记入 ${logged} 分钟专注`);
        }
        app.timer.running = false;
        app.timer.segmentStartMs = 0;
        app.timer.endAtMs = 0;
        app.timer.accumulatedSeconds = 0;
        app.timer.committedMinutes = 0;
        app.timer.seconds = app.timer.totalSeconds;
        updateDocumentTitle();
        saveTimerSnapshot();
        renderAll();
        return;
      }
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
        if (app.companion.info.online) app.privateExams = (await app.companion.getPrivateExams()).exams || {};
        else app.privateExams = {};
        renderAll();
        show(app.companion.info.online ? "本机伴随服务已连接" : "本机服务未响应，保持离线模式");
        return;
      }
      if (id === "downloadDynamicIcs") {
        downloadText(ICS.generate(app.schedule, app.state, { privateExams: app.privateExams, tasksForDate: State.getTasksForDate }), "ZJU-2026-Finals-Dynamic.ics", "text/calendar;charset=utf-8");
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
          app.state = State.blankState();
          app.expandedTasks.clear();
          app.timer.running = false;
          app.timer.accumulatedSeconds = 0;
          app.timer.committedMinutes = 0;
          app.timer.segmentStartMs = 0;
          app.timer.endAtMs = 0;
          app.timer.mode = "task";
          app.timer.taskId = "";
          localStorage.removeItem(TIMER_STORAGE_KEY);
          syncIdleTimerForDate();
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
      if (target.id === "timerTaskSelect") {
        const task = taskById(target.value);
        if (task) {
          if (app.timer.running || currentElapsedSeconds() > 0) {
            const logged = commitUnloggedFocus(false);
            if (logged > 0) show(`已为上一项记入 ${logged} 分钟专注`);
          }
          bindTaskToTimer(task, { resetDuration: true });
          updateDocumentTitle();
          saveTimerSnapshot();
          renderToday();
        }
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
    $("#prevDay").addEventListener("click", () => { app.date = clampDate(State.addDays(app.date, -1)); syncIdleTimerForDate(); renderAll(); });
    $("#nextDay").addEventListener("click", () => { app.date = clampDate(State.addDays(app.date, 1)); syncIdleTimerForDate(); renderAll(); });
    $("#jumpToday").addEventListener("click", () => { app.date = clampDate(currentShanghaiDate()); syncIdleTimerForDate(); renderAll(); });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && app.timer.running) timerTick();
    });
  }

  async function init() {
    const savedTheme = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = savedTheme || (prefersDark ? "dark" : "light");
    document.documentElement.dataset.sidebarCollapsed = localStorage.getItem(SIDEBAR_KEY) === "1" ? "1" : "0";
    await loadSchedule();
    restoreTimerSnapshot();
    syncIdleTimerForDate();
    app.companion = Companion.create({ onStatus: updateCompanionPill });
    await app.companion.probe();
    if (app.companion.info.online) app.privateExams = (await app.companion.getPrivateExams()).exams || {};
    renderAll();
    bindEvents();
    setInterval(timerTick, 1000);
  }

  init().catch((error) => {
    document.body.innerHTML = `<main style="padding:32px"><h1>启动失败</h1><p>${esc(error.message)}</p></main>`;
  });
})();
