(function () {
  "use strict";

  const State = window.SprintState;
  const Sync = window.SprintSync;
  const ICS = window.SprintICS;
  const Companion = window.SprintCompanion;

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
    companion: null,
    expandedTasks: new Set(),
    calendarOpen: true,
    dragTaskId: "",
    timer: {
      seconds: 25 * 60,
      running: false,
      taskId: "",
      taskTitle: "",
      subject: "",
      preset: 25,
      elapsedSeconds: 0,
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
  const formatClock = (seconds) => `${String(Math.floor(Math.max(0, seconds) / 60)).padStart(2, "0")}:${String(Math.max(0, seconds) % 60).padStart(2, "0")}`;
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
    const running = app.timer.running && app.timer.taskId === task.id;
    let ops = "";
    if (isBacklog) {
      ops = `<button class="op-restore" type="button" data-action="restore-today" data-task-id="${esc(task.id)}">↑ 排回今日</button><button class="op-restore" type="button" data-action="restore-origin" data-task-id="${esc(task.id)}">↩ 回原日</button>${task.custom ? '<button class="op-delete" type="button" data-action="delete-custom" data-task-id="' + esc(task.id) + '">✕ 删除</button>' : ""}`;
    } else if (task.custom) {
      ops = `<button class="op-focus ${running ? "is-running" : ""}" type="button" data-action="focus" data-task-id="${esc(task.id)}">${running ? "● 专注中" : "▶ 专注"}</button><button class="op-delete" type="button" data-action="delete-custom" data-task-id="${esc(task.id)}">✕ 删除</button>`;
    } else {
      ops = `<button class="op-focus ${running ? "is-running" : ""}" type="button" data-action="focus" data-task-id="${esc(task.id)}">${running ? "● 专注中" : "▶ 专注"}</button>${task.postponed ? '<button class="op-restore" type="button" data-action="undo-postpone">↩ 回原日</button>' : ""}<button class="op-postpone" type="button" data-action="postpone" data-task-id="${esc(task.id)}" ${date === RANGE_END ? "disabled" : ""}>→ 顺延</button><button class="op-backlog" type="button" data-action="backlog" data-task-id="${esc(task.id)}">⇄ 机动</button>`;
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
    const total = app.timer.preset * 60;
    const progress = total ? Math.min(1, Math.max(0, (total - app.timer.seconds) / total)) : 0;
    const circumference = 2 * Math.PI * 40;
    const offset = circumference * (1 - progress);
    const status = app.timer.running ? "专注中" : app.timer.elapsedSeconds > 0 ? "已暂停" : "待机";
    const taskOptions = tasks.length ? tasks.map((task) => `<option value="${esc(task.id)}" ${task.id === app.timer.taskId ? "selected" : ""}>${esc(task.time || "机动")} · ${esc(task.title)}</option>`).join("") : '<option value="">今天没有任务</option>';
    return `<section class="timer-card">
      <div class="timer-head"><div class="timer-title"><span>番茄专注</span><span class="timer-status ${app.timer.running ? "running" : app.timer.elapsedSeconds ? "paused" : ""}">${status}</span></div><span class="timer-today">今日专注 ${Math.round((app.state.focusMinutesByDay[app.date] ? Object.values(app.state.focusMinutesByDay[app.date]).reduce((sum, item) => sum + Number(item || 0), 0) : 0))}m</span></div>
      <div class="timer-ring ${app.timer.running ? "running" : ""}"><svg viewBox="0 0 96 96" aria-label="番茄进度"><circle class="timer-ring-track" cx="48" cy="48" r="40"></circle><circle class="timer-ring-fill" cx="48" cy="48" r="40" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"></circle></svg><div class="timer-ring-center"><span class="timer-clock">${formatClock(app.timer.seconds)}</span><span class="timer-mode">${app.timer.preset} 分钟模式</span></div></div>
      <div class="timer-controls"><select id="timerTaskSelect" class="timer-task-select" aria-label="选择今日专注任务">${taskOptions}</select><div class="timer-presets">${[25, 45, 50].map((value) => `<button type="button" data-timer-preset="${value}" class="${app.timer.preset === value ? "active" : ""}">${value}m</button>`).join("")}</div><div class="timer-actions"><button class="timer-main ${app.timer.running ? "running" : ""}" type="button" data-timer="start">${app.timer.running ? "⏸ 暂停并记时" : "▶ 开始专注"}</button><button class="timer-reset" type="button" data-timer="reset">重置</button></div></div>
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
      app.timer.taskId = task.id;
      app.timer.taskTitle = task.title;
      app.timer.subject = task.subject;
      app.timer.running = false;
      app.timer.elapsedSeconds = 0;
      app.timer.seconds = app.timer.preset * 60;
      startTimer();
      show(`已开始专注：${task.title}`);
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

  function startTimer() {
    if (!app.timer.taskId) {
      const first = getDayTasks().find((task) => !task.completed) || getDayTasks()[0];
      if (first) {
        app.timer.taskId = first.id;
        app.timer.taskTitle = first.title;
        app.timer.subject = first.subject;
      }
    }
    if (!app.timer.taskId) {
      show("请先选择一个任务");
      return;
    }
    if (app.timer.seconds <= 0) app.timer.seconds = app.timer.preset * 60;
    app.timer.running = true;
    document.title = `[${formatClock(app.timer.seconds)}] ${DEFAULT_TITLE}`;
    renderToday();
  }

  function pauseTimer(completedFull) {
    app.timer.running = false;
    document.title = DEFAULT_TITLE;
    const mins = completedFull ? Math.max(1, Math.round(app.timer.elapsedSeconds / 60)) : Math.floor(app.timer.elapsedSeconds / 60);
    if (mins > 0 && app.timer.subject) {
      app.state = State.logFocus(app.state, app.timer.subject, mins, app.date);
      app.timer.elapsedSeconds = 0;
      save();
      show(`已记录 ${mins} 分钟专注 · ${subjectById(app.timer.subject).short}`);
    }
    renderAll();
  }

  function timerTick() {
    if (!app.timer.running) return;
    app.timer.seconds = Math.max(0, app.timer.seconds - 1);
    app.timer.elapsedSeconds += 1;
    if (app.timer.seconds === 0) pauseTimer(true);
    else {
      document.title = `[${formatClock(app.timer.seconds)}] ${DEFAULT_TITLE}`;
      const clock = $(".timer-clock");
      if (clock) clock.textContent = formatClock(app.timer.seconds);
      const fill = $(".timer-ring-fill");
      if (fill) {
        const total = app.timer.preset * 60;
        const progress = total ? Math.min(1, Math.max(0, (total - app.timer.seconds) / total)) : 0;
        const circumference = 2 * Math.PI * 40;
        fill.setAttribute("stroke-dashoffset", String(circumference * (1 - progress)));
      }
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
    });
    document.addEventListener("click", async (event) => {
      const target = event.target.closest("button, a, input, [data-date], [data-jump-date], #drawer");
      if (!target) return;
      if (target.id === "drawer" && event.target === target) { $("#drawer").hidden = true; return; }
      if (target.dataset.closeDrawer != null) { $("#drawer").hidden = true; return; }
      if (target.dataset.date) { app.date = target.dataset.date; renderAll(); return; }
      if (target.dataset.jumpDate) { app.date = clampDate(target.dataset.jumpDate); location.hash = "#today"; renderAll(); return; }
      if (target.dataset.action && !["toggle", "toggle-subtask"].includes(target.dataset.action)) { handleTaskAction(target, target.dataset.action); return; }
      if (target.dataset.timerPreset) {
        app.timer.preset = Number(target.dataset.timerPreset);
        app.timer.running = false;
        app.timer.elapsedSeconds = 0;
        app.timer.seconds = app.timer.preset * 60;
        document.title = DEFAULT_TITLE;
        renderToday();
        return;
      }
      if (target.dataset.timer === "start") { app.timer.running ? pauseTimer(false) : startTimer(); return; }
      if (target.dataset.timer === "reset") {
        app.timer.running = false;
        app.timer.elapsedSeconds = 0;
        app.timer.seconds = app.timer.preset * 60;
        document.title = DEFAULT_TITLE;
        renderToday();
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
          app.timer.taskId = task.id;
          app.timer.taskTitle = task.title;
          app.timer.subject = task.subject;
          if (!app.timer.running) {
            app.timer.elapsedSeconds = 0;
            app.timer.seconds = app.timer.preset * 60;
          }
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
    if (app.companion.info.online) app.privateExams = (await app.companion.getPrivateExams()).exams || {};
    renderAll();
    bindEvents();
    setInterval(timerTick, 1000);
  }

  init().catch((error) => {
    document.body.innerHTML = `<main style="padding:32px"><h1>启动失败</h1><p>${esc(error.message)}</p></main>`;
  });
})();
