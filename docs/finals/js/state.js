(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SprintState = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const VERSION = 1;
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const SAFE_URL_RE = /^https?:\/\//i;

  function isSafeAction(action) {
    if (!action || typeof action !== "object") return false;
    if (action.kind === "local") return typeof action.resourceId === "string" && action.resourceId.length > 0;
    if (action.url != null) return typeof action.url === "string" && SAFE_URL_RE.test(action.url.trim());
    return true;
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function isoToday() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function addDays(date, amount) {
    const value = new Date(`${date}T12:00:00+08:00`);
    value.setDate(value.getDate() + amount);
    return value.toISOString().slice(0, 10);
  }

  function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
        .join(",")}}`;
    }
    return JSON.stringify(value);
  }

  function blankState() {
    return {
      version: VERSION,
      completed: {},
      postponed: {},
      backlog: [],
      customTasks: [],
      deletedCustom: {},
      focusMinutes: {},
      focusMinutesByDay: {},
      reflections: {},
      updatedAt: new Date().toISOString(),
    };
  }

  function normalizeState(input) {
    const base = blankState();
    const value = input && typeof input === "object" ? input : {};
    return {
      ...base,
      ...clone(value),
      version: VERSION,
      completed: { ...(value.completed || {}) },
      postponed: { ...(value.postponed || {}) },
      backlog: Array.isArray(value.backlog) ? clone(value.backlog) : [],
      customTasks: Array.isArray(value.customTasks) ? clone(value.customTasks) : [],
      deletedCustom: { ...(value.deletedCustom || {}) },
      focusMinutes: { ...(value.focusMinutes || {}) },
      focusMinutesByDay: { ...(value.focusMinutesByDay || {}) },
      reflections: { ...(value.reflections || {}) },
      updatedAt: value.updatedAt || base.updatedAt,
    };
  }

  function validateState(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("进度必须是 JSON 对象");
    }
    if (input.version != null && Number(input.version) !== VERSION) {
      throw new Error("进度版本不兼容");
    }
    for (const key of ["completed", "postponed", "focusMinutes", "focusMinutesByDay", "reflections"]) {
      if (input[key] != null && (typeof input[key] !== "object" || Array.isArray(input[key]))) {
        throw new Error(`${key} 字段格式无效`);
      }
    }
    if (input.backlog != null && !Array.isArray(input.backlog)) throw new Error("backlog 字段格式无效");
    if (input.customTasks != null && !Array.isArray(input.customTasks)) throw new Error("customTasks 字段格式无效");
    for (const task of input.customTasks || []) {
      if (!task || typeof task !== "object" || !task.id || !DAY_RE.test(task.date || "")) {
        throw new Error("自定义任务缺少有效 id 或 date");
      }
      if (!task.title || !["morning", "afternoon", "evening"].includes(task.slot)) {
        throw new Error("自定义任务缺少有效标题或时段");
      }
      if (task.actions != null) {
        if (!Array.isArray(task.actions)) throw new Error("自定义任务动作格式无效");
        for (const action of task.actions) {
          if (!isSafeAction(action)) throw new Error("检测到不安全的外部链接协议");
        }
      }
    }
    return normalizeState(input);
  }

  function indexSchedule(schedule) {
    const days = Array.isArray(schedule && schedule.days) ? schedule.days : [];
    const byId = {};
    const byDate = {};
    for (const day of days) {
      byDate[day.date] = day;
      for (const task of day.tasks || []) {
        byId[task.id] = { ...clone(task), date: day.date, custom: false };
      }
    }
    return { byId, byDate };
  }

  function allTaskRecords(schedule, state) {
    const index = indexSchedule(schedule);
    const records = { ...index.byId };
    for (const task of state.customTasks || []) {
      if (!state.deletedCustom[task.id]) records[task.id] = { ...clone(task), custom: true };
    }
    return records;
  }

  function getTasksForDate(schedule, stateInput, date) {
    const state = normalizeState(stateInput);
    const index = indexSchedule(schedule);
    const records = allTaskRecords(schedule, state);
    const result = [];
    for (const task of Object.values(index.byId)) {
      if (task.date === date && !state.postponed[task.id] && !state.backlog.some((item) => item.id === task.id)) {
        result.push({ ...clone(task), completed: Boolean(state.completed[task.id]) });
      }
    }
    for (const task of state.customTasks || []) {
      if (
        !state.deletedCustom[task.id] &&
        task.date === date &&
        !state.postponed[task.id] &&
        !state.backlog.some((item) => item.id === task.id)
      ) {
        result.push({ ...clone(task), custom: true, completed: Boolean(state.completed[task.id]) });
      }
    }
    for (const [taskId, targetDate] of Object.entries(state.postponed)) {
      if (targetDate === date && records[taskId] && !state.backlog.some((item) => item.id === taskId)) {
        const isActuallyPostponed = targetDate !== records[taskId].date;
        result.push({
          ...clone(records[taskId]),
          date,
          postponedFrom: isActuallyPostponed ? records[taskId].date : undefined,
          postponed: isActuallyPostponed,
          completed: Boolean(state.completed[taskId]),
        });
      }
    }
    return result.sort((a, b) => {
      const slotOrder = { morning: 1, afternoon: 2, evening: 3, flex: 4 };
      return (slotOrder[a.slot] || 9) - (slotOrder[b.slot] || 9) || String(a.time || "").localeCompare(String(b.time || ""));
    });
  }

  function getBacklog(schedule, stateInput) {
    const state = normalizeState(stateInput);
    const records = allTaskRecords(schedule, state);
    return state.backlog
      .map((item) => ({ ...clone(records[item.id] || item), ...clone(item), completed: Boolean(state.completed[item.id]) }))
      .filter((item) => item && item.id);
  }

  function mutate(stateInput, fn) {
    const state = normalizeState(stateInput);
    fn(state);
    state.updatedAt = new Date().toISOString();
    return state;
  }

  function toggleCompletion(state, taskId, value) {
    return mutate(state, (next) => {
      next.completed[taskId] = value == null ? !next.completed[taskId] : Boolean(value);
    });
  }

  function postponeTask(state, taskId, fromDate, toDate) {
    const target = toDate || addDays(fromDate, 1);
    return mutate(state, (next) => {
      if (!DAY_RE.test(target)) throw new Error("延期日期无效");
      next.postponed[taskId] = target;
      next.backlog = next.backlog.filter((item) => item.id !== taskId);
    });
  }

  function undoPostpone(state, taskId) {
    return mutate(state, (next) => {
      delete next.postponed[taskId];
    });
  }

  function moveToBacklog(state, task, date) {
    return mutate(state, (next) => {
      if (!task || !task.id) throw new Error("缺少任务");
      if (!next.backlog.some((item) => item.id === task.id)) {
        next.backlog.push({
          id: task.id,
          originalDate: date || task.date,
          title: task.title,
          subject: task.subject,
          hours: Number(task.hours) || 0,
          slot: task.slot || "flex",
        });
      }
      delete next.postponed[task.id];
    });
  }

  function restoreBacklog(state, taskId, date) {
    return mutate(state, (next) => {
      const existing = next.backlog.find((item) => item.id === taskId);
      next.backlog = next.backlog.filter((item) => item.id !== taskId);
      if (date && (!existing || existing.originalDate !== date)) {
        next.postponed[taskId] = date;
      } else {
        delete next.postponed[taskId];
      }
    });
  }

  function addCustomTask(state, task) {
    return mutate(state, (next) => {
      if (!task || !task.title || !DAY_RE.test(task.date || "")) throw new Error("自定义任务信息不完整");
      if (!["morning", "afternoon", "evening", "flex"].includes(task.slot)) throw new Error("自定义任务时段无效");
      const id = task.id || `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const safeActions = Array.isArray(task.actions) ? clone(task.actions) : [];
      for (const action of safeActions) {
        if (!isSafeAction(action)) throw new Error("检测到不安全的外部链接协议");
      }
      next.customTasks.push({
        id,
        custom: true,
        subject: task.subject || "cv",
        slot: task.slot,
        time: task.time || "",
        hours: Number(task.hours) || 0.5,
        title: String(task.title).trim(),
        detail: String(task.detail || "").trim(),
        tag: task.tag || "自定义",
        date: task.date,
        actions: safeActions,
      });
      delete next.deletedCustom[id];
    });
  }

  function deleteCustomTask(state, taskId) {
    return mutate(state, (next) => {
      next.customTasks = next.customTasks.filter((task) => task.id !== taskId);
      next.deletedCustom[taskId] = true;
      delete next.completed[taskId];
    });
  }

  function logFocus(state, subject, minutes, date) {
    return mutate(state, (next) => {
      const amount = Math.max(0, Number(minutes) || 0);
      next.focusMinutes[subject] = (Number(next.focusMinutes[subject]) || 0) + amount;
      next.focusMinutesByDay[date] = {
        ...(next.focusMinutesByDay[date] || {}),
        [subject]: (Number(next.focusMinutesByDay[date]?.[subject]) || 0) + amount,
      };
    });
  }

  function saveReflection(state, date, text) {
    return mutate(state, (next) => {
      next.reflections[date] = { text: String(text || ""), updatedAt: new Date().toISOString() };
    });
  }

  function mergeMap(left, right, preferRight = false) {
    return { ...(left || {}), ...(right || {}) };
  }

  function mergeStates(leftInput, rightInput) {
    const left = normalizeState(leftInput);
    const right = normalizeState(rightInput);
    const completed = { ...left.completed };
    for (const [key, value] of Object.entries(right.completed)) completed[key] = Boolean(completed[key] || value);
    const postponed = { ...left.postponed, ...right.postponed };
    const focusMinutes = { ...left.focusMinutes };
    for (const [key, value] of Object.entries(right.focusMinutes)) {
      focusMinutes[key] = Math.max(Number(focusMinutes[key]) || 0, Number(value) || 0);
    }
    const focusMinutesByDay = clone(left.focusMinutesByDay);
    for (const [date, subjects] of Object.entries(right.focusMinutesByDay)) {
      focusMinutesByDay[date] = { ...(focusMinutesByDay[date] || {}) };
      for (const [subject, value] of Object.entries(subjects || {})) {
        focusMinutesByDay[date][subject] = Math.max(
          Number(focusMinutesByDay[date][subject]) || 0,
          Number(value) || 0,
        );
      }
    }
    const customById = new Map();
    for (const task of [...left.customTasks, ...right.customTasks]) customById.set(task.id, task);
    const backlogById = new Map();
    for (const item of [...left.backlog, ...right.backlog]) backlogById.set(item.id, item);
    const reflections = { ...left.reflections };
    for (const [date, value] of Object.entries(right.reflections)) {
      const current = reflections[date];
      if (!current || String(value?.updatedAt || "") >= String(current?.updatedAt || "")) reflections[date] = value;
    }
    return {
      version: VERSION,
      completed,
      postponed,
      backlog: [...backlogById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))),
      customTasks: [...customById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))),
      deletedCustom: mergeMap(left.deletedCustom, right.deletedCustom),
      focusMinutes,
      focusMinutesByDay,
      reflections,
      updatedAt: [left.updatedAt, right.updatedAt].sort().at(-1) || new Date().toISOString(),
    };
  }

  function exportState(state) {
    return JSON.stringify(normalizeState(state), null, 2);
  }

  function importState(text) {
    let parsed;
    try {
      parsed = typeof text === "string" ? JSON.parse(text) : text;
    } catch {
      throw new Error("导入文件不是有效 JSON");
    }
    return validateState(parsed);
  }

  function progressForDay(schedule, state, date) {
    const tasks = getTasksForDate(schedule, state, date);
    const total = tasks.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const done = tasks.filter((task) => task.completed).reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    return { tasks, doneCount: tasks.filter((task) => task.completed).length, totalCount: tasks.length, doneHours: done, totalHours: total };
  }

  return {
    VERSION,
    addDays,
    blankState,
    clone,
    stableStringify,
    normalizeState,
    validateState,
    getTasksForDate,
    getBacklog,
    toggleCompletion,
    postponeTask,
    undoPostpone,
    moveToBacklog,
    restoreBacklog,
    addCustomTask,
    deleteCustomTask,
    logFocus,
    saveReflection,
    mergeStates,
    exportState,
    importState,
    progressForDay,
    isoToday,
  };
});
