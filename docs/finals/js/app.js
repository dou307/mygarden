(function () {
  "use strict";

  const State = window.SprintState;
  const Sync = window.SprintSync;
  const ICS = window.SprintICS;
  const Companion = window.SprintCompanion;

  const STORAGE_KEY = "final-sprint-state-v1";
  const THEME_KEY = "final-sprint-theme";
  const TOKEN_KEY = "final-sprint-github-token";
  const REPO_KEY = "final-sprint-github-repo";
  const SYNC_STATUS_KEY = "final-sprint-sync-status";
  const DEFAULT_TITLE = "期末冲刺总控台 · 2026–2027 秋冬";
  const RANGE_START = "2026-12-27";
  const RANGE_END = "2027-01-15";
  const SLOT_NAMES = {
    morning: "上午",
    afternoon: "下午",
    evening: "晚间",
    flex: "机动池",
  };
  const SLOT_ORDER = ["morning", "afternoon", "evening"];

  const app = {
    schedule: null,
    state: State.blankState(),
    date: RANGE_START,
    subject: "",
    milestoneFilter: "all",
    overviewSubject: "",
    privateExams: {},
    companion: null,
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
  const subjectById = (id) => app.schedule.subjects.find((s) => s.id === id) || { id, short: id, name: id, color: "#64748b" };
  const dayByDate = (date) => app.schedule.days.find((d) => d.date === date);
  const formatDate = (date) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;
  const formatSeat = (seat) => {
    const s = String(seat || "").trim();
    if (!s) return "";
    return /^\d+$/.test(s) ? `座 ${s}` : s;
  };
  const currentShanghaiDate = () => State.isoToday();
  const clampDate = (date) => (date < RANGE_START ? RANGE_START : date > RANGE_END ? RANGE_END : date);
  const days = () => app.schedule.days;
  const examDateSet = () => new Set(
    app.schedule.milestones.filter((m) => m.type === "exam").map((m) => m.date),
  );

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

    const inlineFmt = (s) => esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\[([^\]]+)\]\((?:file:\/\/\/|\.\.?\/|[^)\s]+\.md(?:#[^)\s]*)?)[^)\s]*\)/gi, '<span class="md-local-ref">$1</span>');

    const closeList = () => {
      if (inList) { out.push("</ul>"); inList = false; }
    };

    const splitRow = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const isTableSep = (row) => /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(row.trim());

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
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
      if (trimmed.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        closeList();
        const headers = splitRow(trimmed);
        i += 1;
        const rows = [];
        while (i + 1 < lines.length && lines[i + 1].trim().includes("|")) {
          i += 1;
          rows.push(splitRow(lines[i]));
        }
        out.push(`<div class="md-table-wrap"><table><thead><tr>${headers.map((h) => `<th>${inlineFmt(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inlineFmt(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
        continue;
      }
      if (/^---+$/.test(trimmed)) {
        closeList();
        out.push("<hr>");
        continue;
      }
      const h = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        closeList();
        const lvl = Math.min(4, h[1].length);
        out.push(`<h${lvl}>${inlineFmt(h[2])}</h${lvl}>`);
        continue;
      }
      if (trimmed.startsWith(">")) {
        closeList();
        out.push(`<blockquote>${inlineFmt(trimmed.replace(/^>\s?/, ""))}</blockquote>`);
        continue;
      }
      if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
        if (!inList) { out.push("<ul>"); inList = true; }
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
    pill.innerHTML = `<i class="status-dot ${info.online ? "online" : ""}"></i><span>${info.online ? `本机已连 · ${count}` : "离线"}</span>`;
    const showPlanBtns = Boolean(info.online);
    for (const btnId of ["#previewDailyPlan", "#openDailyPlan", "#previewMasterPlan", "#openMasterPlan"]) {
      const btn = $(btnId);
      if (btn) btn.hidden = !showPlanBtns;
    }
  }

  function renderTask(task, date, isBacklog) {
    const subject = subjectById(task.subject);
    const completed = Boolean(task.completed);
    const actionButtons = (task.actions || []).map((action) => {
      const label = esc(action.label || action.kind);
      if (action.kind === "local") {
        return `<button class="chip" type="button" data-action="open-local" data-resource="${esc(action.resourceId)}">${label}</button>${action.previewable ? `<button class="chip chip-preview" type="button" data-action="preview" data-resource="${esc(action.resourceId)}">速览</button>` : ""}`;
      }
      const cls = action.kind === "exercise" ? "chip chip-exercise" : action.kind === "zhiyun" ? "chip chip-zhiyun" : "chip";
      const showTs = action.ts && !String(action.label || "").includes(action.ts) ? ` · ${esc(action.ts)}` : "";
      return `<a class="${cls}" href="${esc(safeHref(action.url))}" target="_blank" rel="noopener">${label}${showTs}</a>`;
    }).join("");

    const tagClass = task.tag === "正式考试" ? "tag tag-exam" : task.tag === "DDL 核验" || task.tag === "刚需到课" ? "tag tag-ddl" : "tag";
    const opsHtml = task.custom
      ? `<button type="button" data-action="focus">专注</button><button type="button" data-action="delete-custom">删除</button>`
      : isBacklog
        ? `<button type="button" data-action="restore-today">排回今日</button><button type="button" data-action="restore-origin">回原日期</button>`
        : `<button type="button" data-action="focus">专注</button>${task.postponed ? `<button type="button" data-action="undo-postpone">回原日</button>` : ""}<button type="button" data-action="postpone" ${date === RANGE_END ? "disabled" : ""}>顺延明日</button><button type="button" data-action="backlog">机动池</button>`;

    return `<article class="task-card ${completed ? "done" : ""}" data-task-id="${esc(task.id)}">
      <input type="checkbox" data-action="toggle" ${completed ? "checked" : ""} aria-label="完成 ${esc(task.title)}">
      <div>
        <div class="task-meta">
          <span class="subject-badge" style="--subject-color:${esc(subject.color)}">${esc(subject.short)}</span>
          ${task.tag ? `<span class="${tagClass}">${esc(task.tag)}</span>` : ""}
          ${task.postponed ? `<span class="tag">由 ${esc(formatDate(task.postponedFrom))} 顺延</span>` : ""}
        </div>
        <div class="task-title">${esc(task.title)}</div>
        ${task.detail ? `<div class="task-detail">${esc(task.detail)}</div>` : ""}
        ${actionButtons ? `<div class="task-links">${actionButtons}</div>` : ""}
      </div>
      <div class="task-side">
        <div class="task-hours">${esc(task.time || "机动")} · ${Number(task.hours || 0).toFixed(1)}h</div>
        <div class="task-ops">${opsHtml}</div>
      </div>
    </article>`;
  }

  function formatClock(sec) {
    const mins = Math.floor(sec / 60).toString().padStart(2, "0");
    const rem = (sec % 60).toString().padStart(2, "0");
    return `${mins}:${rem}`;
  }

  function renderTimer() {
    return `<div class="timer-card">
      <div class="timer-info">
        <div class="timer-clock">${formatClock(app.timer.seconds)}</div>
        <div class="timer-meta">${app.timer.taskTitle ? esc(app.timer.taskTitle) : "未绑定任务"}</div>
      </div>
      <div class="timer-actions">
        ${[25, 45, 50].map((v) => `<button type="button" data-timer-preset="${v}" class="${app.timer.preset === v ? "active" : ""}">${v}m</button>`).join("")}
        <button type="button" data-timer="start" class="${app.timer.running ? "active" : ""}">${app.timer.running ? "暂停" : "开始"}</button>
        <button type="button" data-timer="reset">重置</button>
      </div>
    </div>`;
  }

  function renderToday() {
    const day = dayByDate(app.date);
    const progress = State.progressForDay(app.schedule, app.state, app.date);
    const examDates = examDateSet();
    $("#selectedDateLabel").textContent = `${formatDate(app.date)} · ${day.weekday}`;
    $("#selectedWeekday").textContent = day.phase || "";
    $("#todaySubtitle").textContent = day.theme;

    $("#dayPills").innerHTML = days().map((item) => {
      const dp = State.progressForDay(app.schedule, app.state, item.date);
      const ratio = dp.totalCount ? Math.round((dp.doneCount / dp.totalCount) * 100) : 0;
      const hasExam = examDates.has(item.date);
      return `<button type="button" class="day-pill ${item.date === app.date ? "active" : ""}" data-date="${item.date}"><strong>${formatDate(item.date)}${hasExam ? '<i class="dot" title="统考日"></i>' : ""}</strong><small>${dp.doneCount}/${dp.totalCount} · ${ratio}%</small></button>`;
    }).join("");

    const slots = SLOT_ORDER.map((slot) => {
      const tasks = progress.tasks.filter((t) => t.slot === slot);
      if (!tasks.length) return "";
      const slotHours = tasks.reduce((sum, t) => sum + Number(t.hours || 0), 0).toFixed(1);
      return `<section class="slot">
        <div class="slot-head"><h2>${SLOT_NAMES[slot]}</h2><span class="muted">${tasks.length} 项 · ${slotHours}h</span></div>
        <div class="task-list">${tasks.map((t) => renderTask(t, app.date, false)).join("")}</div>
      </section>`;
    }).join("") || '<section class="slot"><div class="slot-empty">今日无任务</div></section>';

    const backlog = State.getBacklog(app.schedule, app.state);
    const flexHtml = backlog.length
      ? `<details class="slot" open><summary>机动池（${backlog.length}）</summary><div class="task-list">${backlog.map((t) => renderTask({ ...t, slot: "flex" }, app.date, true)).join("")}</div></details>`
      : "";

    const addForm = `<details class="card add-task"><summary>+ 新增任务</summary><form id="addTaskForm">
      <select name="subject" aria-label="科目">${app.schedule.subjects.map((s) => `<option value="${s.id}">${esc(s.short)}</option>`).join("")}</select>
      <select name="slot" aria-label="时段"><option value="morning">上午</option><option value="afternoon">下午</option><option value="evening">晚间</option></select>
      <input name="hours" type="number" min="0.1" max="12" step="0.1" value="1.0" aria-label="预计小时">
      <input name="title" placeholder="任务标题" required>
      <input name="detail" placeholder="验收要点（选填）">
      <button class="primary" type="submit">加入 ${formatDate(app.date)}</button>
    </form></details>`;

    const reflection = app.state.reflections[app.date]?.text || "";
    const dayFocus = Object.values(app.state.focusMinutesByDay[app.date] || {}).reduce((a, b) => a + Number(b || 0), 0);
    const pct = progress.totalHours ? Math.min(100, (progress.doneHours / progress.totalHours) * 100) : 0;

    $("#todayContent").innerHTML = `
      <div class="today-top-grid">
        <div class="progress-strip">
          <div class="progress-numbers">
            <div><strong>${progress.doneCount}/${progress.totalCount}</strong><span>完成</span></div>
            <div><strong>${progress.doneHours.toFixed(1)}/${progress.totalHours.toFixed(1)}h</strong><span>工时</span></div>
            <div><strong>${dayFocus}m</strong><span>专注</span></div>
          </div>
          <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        </div>
        ${renderTimer()}
      </div>
      ${day.alert ? `<div class="alert">${esc(day.alert)}</div>` : ""}
      <div class="slots">${slots}${flexHtml}</div>
      ${addForm}
      <details class="card reflection"><summary>今日复盘${reflection ? "（已存）" : ""}</summary><textarea id="reflectionText" placeholder="卡点 / 明日第一步"></textarea><div class="action-row"><button class="primary" id="saveReflection" type="button">保存</button></div></details>`;
    const refInput = $("#reflectionText");
    if (refInput) refInput.value = reflection;
  }

  function countdown(date, time) {
    const start = String(time).split("-")[0];
    const target = new Date(`${date}T${start}:00+08:00`).getTime();
    const delta = target - Date.now();
    if (delta <= 0) return "已开考";
    const d = Math.floor(delta / 86400000);
    const h = Math.floor((delta % 86400000) / 3600000);
    return `${d} 天 ${h} 小时`;
  }

  function renderOverview() {
    const examSubjectIds = new Set(app.schedule.milestones.filter((m) => m.type === "exam").map((m) => m.subject));
    $("#examGrid").innerHTML = app.schedule.subjects.filter((s) => examSubjectIds.has(s.id)).map((s) => {
      const priv = app.privateExams[s.id] || {};
      return `<article class="exam-card" style="--subject-color:${esc(s.color)}">
        <div><span class="subject-badge" style="--subject-color:${esc(s.color)}">${esc(s.short)} · ${s.credits} 学分</span></div>
        <div class="exam-count">${countdown(s.examDate, s.examTime)}</div>
        <strong>${esc(s.name)}</strong>
        <small>${esc(s.examDate)} · ${esc(s.examTime)} · ${esc(s.campus)}</small>
        ${priv.location ? `<small class="private-badge">${esc(priv.location)}${priv.seat ? ` · ${esc(formatSeat(priv.seat))}` : ""}</small>` : ""}
      </article>`;
    }).join("");

    const filters = [["all", "全部"], ["exam", "统考"], ["ddl", "硬DDL"], ["class", "刚需课"], ["update", "复习课追更"]];
    $("#milestoneFilters").innerHTML = filters.map(([v, label]) => `<button type="button" class="${app.milestoneFilter === v ? "active" : ""}" data-milestone-filter="${v}">${label}</button>`).join("");

    const milestones = app.schedule.milestones.filter((m) => app.milestoneFilter === "all" || m.type === app.milestoneFilter);
    $("#milestoneList").innerHTML = milestones.map((m) => {
      const checked = Boolean(app.state.completed[`milestone:${m.id}`]);
      return `<label class="milestone ${checked ? "done" : ""}"><input type="checkbox" data-milestone="${esc(m.id)}" ${checked ? "checked" : ""}><span><strong>${esc(m.title)}</strong><br><small>${esc(m.date)} ${esc(m.time || "")} · ${esc(m.detail || "")}</small></span></label>`;
    }).join("");

    const subjectButtons = [["", "全部"], ...app.schedule.subjects.map((s) => [s.id, s.short])];
    $("#overviewSubjectFilter").innerHTML = subjectButtons.map(([v, label]) => `<button type="button" class="${app.overviewSubject === v ? "active" : ""}" data-overview-subject="${v}">${esc(label)}</button>`).join("");

    const rows = days().map((day) => {
      const tasks = State.progressForDay(app.schedule, app.state, day.date).tasks.filter((t) => !app.overviewSubject || t.subject === app.overviewSubject);
      const done = tasks.filter((t) => t.completed).length;
      const hrs = tasks.reduce((sum, t) => sum + Number(t.hours || 0), 0).toFixed(1);
      return `<tr data-jump-date="${day.date}">
        <td><strong>${day.date.slice(5)}</strong> <span class="muted">${esc(day.weekday)}</span></td>
        <td><strong>${esc(day.phase)}</strong><br><span class="muted">${esc(day.theme)}</span></td>
        <td>${done}/${tasks.length} 项</td>
        <td>${hrs}h</td>
      </tr>`;
    }).join("");
    $("#scheduleTable").innerHTML = `<table><thead><tr><th>日期</th><th>阶段与主题</th><th>进度</th><th>工时</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function renderSubjects() {
    if (!app.subject) app.subject = app.schedule.subjects[0].id;
    $("#subjectTabs").innerHTML = app.schedule.subjects.map((s) => `<button type="button" class="${s.id === app.subject ? "active" : ""}" data-subject="${s.id}">${esc(s.short)}</button>`).join("");
    const subject = subjectById(app.subject);
    const tasks = days().flatMap((d) => State.progressForDay(app.schedule, app.state, d.date).tasks).filter((t) => t.subject === app.subject);
    const done = tasks.filter((t) => t.completed).length;
    const plannedHours = tasks.reduce((sum, t) => sum + Number(t.hours || 0), 0);
    const doneHours = tasks.filter((t) => t.completed).reduce((sum, t) => sum + Number(t.hours || 0), 0);
    const focused = app.state.focusMinutes[app.subject] || 0;
    const priv = app.privateExams[subject.id] || {};

    const weapons = (subject.weapons || []).map((w) => `
      <div class="weapon-row">
        <span>${esc(w.label)}</span>
        <div class="action-row">
          ${w.kind === "local"
            ? `<button class="chip" type="button" data-action="open-local" data-resource="${esc(w.resourceId)}">打开</button>${w.previewable ? `<button class="chip chip-preview" type="button" data-action="preview" data-resource="${esc(w.resourceId)}">速览</button>` : ""}<button class="chip chip-preview" type="button" data-action="reveal-local" data-resource="${esc(w.resourceId)}">目录</button>`
            : `<a class="chip chip-exercise" href="${esc(safeHref(w.url))}" target="_blank" rel="noopener">直达</a>`}
        </div>
      </div>`).join("");

    const videos = (subject.videos || []).map((v) => `
      <div class="video-row">
        <span><span class="mini-tag">${esc(v.tier)}</span> ${esc(v.title)}<br><small class="muted">${esc(v.ts)}</small></span>
        <a class="chip chip-zhiyun" href="${esc(safeHref(v.url))}" target="_blank" rel="noopener">智云回放</a>
      </div>`).join("");

    const checklist = tasks.map((t) => `
      <label class="video-row" style="cursor:pointer">
        <span><strong>${esc(formatDate(t.date))}</strong> · ${esc(t.title)} <small class="muted">(${Number(t.hours || 0).toFixed(1)}h)</small></span>
        <input type="checkbox" data-task-id="${esc(t.id)}" data-action="toggle" ${t.completed ? "checked" : ""}>
      </label>`).join("");

    $("#subjectContent").innerHTML = `
      <div class="subject-hero" style="border-top:3px solid ${esc(subject.color)}">
        <div>
          <h2>${esc(subject.name)} <span class="muted">· ${subject.credits} 学分 · ${esc(subject.examDate)} ${esc(subject.examTime)}</span></h2>
          <p class="muted">${esc(subject.format)}${priv.location ? ` ｜ ${esc(priv.location)}${priv.seat ? `（${esc(formatSeat(priv.seat))}）` : ""}` : ""}</p>
          <details><summary>考场红线（${(subject.redlines || []).length}）</summary><ul>${(subject.redlines || []).map((line) => `<li>${esc(line)}</li>`).join("")}</ul></details>
        </div>
        <div class="subject-stats">
          <div class="subject-stat"><strong>${done}/${tasks.length}</strong><span>任务</span></div>
          <div class="subject-stat"><strong>${doneHours.toFixed(1)}/${plannedHours.toFixed(1)}h</strong><span>工时</span></div>
          <div class="subject-stat"><strong>${focused}m</strong><span>专注</span></div>
        </div>
      </div>
      <div class="weapons-grid">
        <section class="card"><h3>资料与题库</h3><div class="weapon-list">${weapons || '<span class="muted">无</span>'}</div></section>
        <section class="card"><h3>智云视频</h3><div class="video-list">${videos || '<span class="muted">无</span>'}</div></section>
      </div>
      <section class="card subject-task-list"><h3>任务清单</h3><div class="video-list">${checklist || '<span class="muted">无</span>'}</div></section>`;
  }

  function renderSync() {
    const info = app.companion.info;
    const savedRepo = localStorage.getItem(REPO_KEY) || app.schedule.companion?.syncRepo || "dou307/final-sprint-progress";
    const hasToken = Boolean(localStorage.getItem(TOKEN_KEY));
    const syncStatus = localStorage.getItem(SYNC_STATUS_KEY) || "未同步";
    $("#syncContent").innerHTML = `<div class="sync-grid">
      <section class="sync-card">
        <h2>日历导出 (.ics)</h2>
        <div class="action-row">
          <button class="primary" id="downloadDynamicIcs" type="button">导出动态日历</button>
          ${info.online ? '<button class="secondary" id="downloadPrivateIcs" type="button">导出含座位完整版</button>' : ""}
        </div>
        <details><summary>导入方式</summary><p class="muted" style="margin-top:8px">Windows 双击 <code>.ics</code> 导入；iPhone 隔空投送或邮件打开后点「添加全部」。</p></details>
      </section>
      <section class="sync-card">
        <h2>本机服务</h2>
        <div class="status-line">
          <i class="status-dot ${info.online ? "online" : ""}"></i>
          <strong>${info.online ? `已连接 · ${info.health?.resourceCount || 0} 份资料` : "未连接"}</strong>
        </div>
        <div class="field-stack">
          <input id="companionUrl" value="${esc(app.companion.baseUrl)}" aria-label="本机服务地址">
        </div>
        <div class="action-row"><button class="primary" id="probeCompanion" type="button">重检</button></div>
        <details><summary>启动命令</summary><p class="muted" style="margin-top:8px">常驻自启：<code>.\\scripts\\install-autostart.ps1</code>；临时运行：<code>.\\scripts\\start.ps1</code></p></details>
      </section>
      <section class="sync-card">
        <h2>GitHub 私有库同步</h2>
        <div class="field-stack">
          <input id="syncRepo" value="${esc(savedRepo)}" aria-label="同步私有仓库">
          <input id="syncToken" type="password" placeholder="${hasToken ? "已存令牌（留空沿用）" : "粘贴 GitHub PAT (repo 权限)"}" aria-label="GitHub 令牌">
        </div>
        <div class="action-row">
          <button class="primary" id="syncNow" type="button">立即同步</button>
          <button class="secondary" id="clearToken" type="button">清除令牌</button>
        </div>
        <p id="syncStatus" class="muted">${esc(syncStatus)}</p>
      </section>
      <section class="sync-card">
        <h2>备份与重置</h2>
        <p class="muted">导入将覆盖本机进度，重置不可撤销。</p>
        <div class="action-row">
          <button class="secondary" id="exportJson" type="button">导出 JSON</button>
          <button class="secondary" id="importJson" type="button">导入 JSON</button>
          <button class="secondary danger-btn" id="resetState" type="button">重置进度</button>
        </div>
        <input id="importFile" type="file" accept="application/json" hidden>
      </section>
    </div>`;
  }

  function renderAll() {
    updateCompanionPill();
    renderToday();
    renderOverview();
    renderSubjects();
    renderSync();
    updateActiveView();
  }

  function updateActiveView(shouldScroll) {
    const hash = location.hash.replace("#", "") || "today";
    const view = ["today", "overview", "subjects", "sync"].includes(hash) ? hash : "today";
    $$(".view").forEach((el) => { el.hidden = el.dataset.view !== view; });
    $$("[data-view-link]").forEach((link) => link.classList.toggle("active", link.dataset.viewLink === view));
    if (shouldScroll) window.scrollTo(0, 0);
  }

  function handleTaskAction(element, action) {
    const taskCard = element.closest("[data-task-id]");
    const taskId = element.dataset.taskId || taskCard?.dataset.taskId;
    const tasks = State.getTasksForDate(app.schedule, app.state, app.date);
    const task = tasks.find((t) => t.id === taskId) || State.getBacklog(app.schedule, app.state).find((t) => t.id === taskId);

    if (action === "toggle") {
      app.state = State.toggleCompletion(app.state, taskId, element.checked);
      save();
      renderAll();
    } else if (action === "postpone" && task) {
      const fromDate = task.date || app.date;
      if (fromDate >= RANGE_END) return;
      app.state = State.postponeTask(app.state, taskId, fromDate);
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
      document.title = DEFAULT_TITLE;
      renderToday();
      show(`已绑定专注：${task.title}`);
    } else if (action === "open-local") {
      app.companion.open(element.dataset.resource)
        .then(() => show("已在本机打开文件"))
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
    drawer.innerHTML = `<div class="drawer-panel">
      <div class="drawer-head">
        <strong style="font-size:15px">${esc(title)}</strong>
        <button class="drawer-close" type="button" data-close-drawer aria-label="关闭速览">×</button>
      </div>
      <div class="markdown-preview">${renderSafeMarkdown(content)}</div>
    </div>`;
  }

  function startTimer() {
    if (!app.timer.taskId) {
      const first = State.getTasksForDate(app.schedule, app.state, app.date).find((t) => !t.completed)
        || State.getTasksForDate(app.schedule, app.state, app.date)[0];
      if (first) {
        app.timer.taskId = first.id;
        app.timer.taskTitle = first.title;
        app.timer.subject = first.subject;
      }
    }
    if (!app.timer.taskId) return show("请先在下方选择一个任务");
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
    if (app.timer.seconds === 0) {
      pauseTimer(true);
    } else {
      const clockStr = formatClock(app.timer.seconds);
      document.title = `[${clockStr}] ${DEFAULT_TITLE}`;
      const clock = $(".timer-clock");
      if (clock) clock.textContent = clockStr;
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

  function bindEvents() {
    addEventListener("hashchange", () => updateActiveView(true));
    addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !$("#drawer").hidden) $("#drawer").hidden = true;
    });

    document.addEventListener("click", async (event) => {
      const target = event.target.closest("button, a, [data-date], [data-jump-date], #drawer");
      if (!target) return;
      if (target.id === "drawer" && event.target === target) { $("#drawer").hidden = true; return; }
      if (target.dataset.closeDrawer != null) { $("#drawer").hidden = true; return; }
      if (target.dataset.date) { app.date = target.dataset.date; renderToday(); return; }
      if (target.dataset.jumpDate) { app.date = target.dataset.jumpDate; location.hash = "#today"; renderAll(); return; }
      if (target.dataset.action && target.dataset.action !== "toggle") { handleTaskAction(target, target.dataset.action); return; }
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
      if (target.dataset.viewLink) { setTimeout(() => updateActiveView(true), 0); return; }
      if (target.dataset.milestoneFilter) { app.milestoneFilter = target.dataset.milestoneFilter; renderOverview(); return; }
      if (target.dataset.overviewSubject != null) { app.overviewSubject = target.dataset.overviewSubject; renderOverview(); return; }
      if (target.dataset.subject) { app.subject = target.dataset.subject; renderSubjects(); return; }

      const id = target.id;
      if (id === "previewDailyPlan") {
        app.companion.preview(`plan-day-${app.date}`)
          .then((payload) => openDrawer(payload.name, payload.content))
          .catch(() => show("未找到当日详规或本机未连接"));
        return;
      }
      if (id === "openDailyPlan") {
        app.companion.open(`plan-day-${app.date}`)
          .then(() => show("已打开当日详规 MD"))
          .catch(() => show("本机服务未连接"));
        return;
      }
      if (id === "previewMasterPlan") {
        app.companion.preview("plan-master")
          .then((payload) => openDrawer(payload.name, payload.content))
          .catch(() => show("未找到总规划或本机未连接"));
        return;
      }
      if (id === "openMasterPlan") {
        app.companion.open("plan-master")
          .then(() => show("已打开总规划 MD"))
          .catch(() => show("本机服务未连接"));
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
          const payload = await app.companion.getPrivateExams();
          app.privateExams = payload.exams || {};
        } else {
          app.privateExams = {};
        }
        renderAll();
        show(app.companion.info.online ? "本机伴随服务已连接" : "本机服务未响应，保持离线模式");
        return;
      }
      if (id === "downloadDynamicIcs") {
        const text = ICS.generate(app.schedule, app.state, { privateExams: app.privateExams, tasksForDate: State.getTasksForDate });
        downloadText(text, "ZJU-2026-Finals-Dynamic.ics", "text/calendar;charset=utf-8");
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
        } catch (err) {
          show(`下载失败：${err.message}`);
        }
        return;
      }
      if (id === "exportJson") {
        downloadText(State.exportState(app.state), "final-sprint-backup.json", "application/json");
        show("已导出 JSON 备份");
        return;
      }
      if (id === "importJson") {
        const input = $("#importFile");
        if (input) input.click();
        return;
      }
      if (id === "resetState") {
        if (confirm("确认清空全部进度与排程修改吗？该操作不可撤销，建议先导出 JSON 备份。")) {
          app.state = State.blankState();
          save();
          renderAll();
          show("已恢复默认排程");
        }
        return;
      }
      if (id === "clearToken") {
        localStorage.removeItem(TOKEN_KEY);
        renderSync();
        show("已清除本机令牌");
        return;
      }
      if (id === "syncNow") {
        const repoVal = $("#syncRepo").value.trim();
        if (repoVal) localStorage.setItem(REPO_KEY, repoVal);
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
            const el = $("#syncStatus");
            if (el) el.textContent = value;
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
      if (target.dataset.milestone) {
        app.state = State.toggleCompletion(app.state, `milestone:${target.dataset.milestone}`, target.checked);
        save();
        renderOverview();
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
        } catch (err) {
          show(`导入失败：${err.message}`);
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

    $("#prevDay").addEventListener("click", () => { app.date = clampDate(State.addDays(app.date, -1)); renderToday(); });
    $("#nextDay").addEventListener("click", () => { app.date = clampDate(State.addDays(app.date, 1)); renderToday(); });
    $("#jumpToday").addEventListener("click", () => { app.date = clampDate(currentShanghaiDate()); renderToday(); });

    const toggleTheme = () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      localStorage.setItem(THEME_KEY, next);
    };
    $("#themeToggle").addEventListener("click", toggleTheme);
    $("#mobileThemeToggle").addEventListener("click", toggleTheme);
  }

  async function init() {
    const savedTheme = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = savedTheme || (prefersDark ? "dark" : "light");

    await loadSchedule();
    app.companion = Companion.create({ onStatus: updateCompanionPill });
    await app.companion.probe();
    if (app.companion.info.online) {
      const payload = await app.companion.getPrivateExams();
      app.privateExams = payload.exams || {};
    }
    renderAll();
    bindEvents();
    setInterval(timerTick, 1000);
  }

  init().catch((err) => {
    document.body.innerHTML = `<main style="padding:32px"><h1>启动失败</h1><p>${esc(err.message)}</p></main>`;
  });
})();
