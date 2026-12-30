(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SprintState = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const VERSION = 1;
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const SLOT_NAMES = ["morning", "afternoon", "evening"];
  const SAFE_URL_RE = /^https?:\/\//i;

  function isValidIsoDate(value) {
    if (typeof value !== "string" || !DAY_RE.test(value)) return false;
    const [y, m, d] = value.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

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
    if (!isValidIsoDate(date)) throw new Error("基准日期无效");
    const [y, m, d] = date.split("-").map(Number);
    const value = new Date(Date.UTC(y, m - 1, d + Number(amount || 0)));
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

  function nowIso() {
    return new Date().toISOString();
  }

  function blankState() {
    return {
      version: VERSION,
      completed: {},
      postponed: {},
      rescheduled: {},
      backlog: [],
      customTasks: [],
      deletedCustom: {},
      focusMinutes: {},
      focusMinutesByDay: {},
      reflections: {},
      taskOrderByDate: {},
      slotOverrides: {},
      updatedAt: nowIso(),
    };
  }

  function normalizeState(input) {
    const base = blankState();
    const value = input && typeof input === "object" ? input : {};
    const taskOrderByDate = {};
    for (const [date, record] of Object.entries(value.taskOrderByDate || {})) {
      if (record && typeof record === "object" && Array.isArray(record.order)) {
        taskOrderByDate[date] = {
          order: record.order.map(String),
          updatedAt: String(record.updatedAt || value.updatedAt || base.updatedAt),
        };
      }
    }
    const slotOverrides = {};
    for (const [taskId, record] of Object.entries(value.slotOverrides || {})) {
      if (record && typeof record === "object" && SLOT_NAMES.includes(record.slot)) {
        slotOverrides[taskId] = {
          slot: record.slot,
          updatedAt: String(record.updatedAt || value.updatedAt || base.updatedAt),
        };
      }
    }
    return {
      ...base,
      ...clone(value),
      version: VERSION,
      completed: { ...(value.completed || {}) },
      postponed: { ...(value.postponed || {}) },
      rescheduled: { ...(value.rescheduled || {}) },
      backlog: Array.isArray(value.backlog) ? clone(value.backlog) : [],
      customTasks: Array.isArray(value.customTasks) ? clone(value.customTasks) : [],
      deletedCustom: { ...(value.deletedCustom || {}) },
      focusMinutes: { ...(value.focusMinutes || {}) },
      focusMinutesByDay: { ...(value.focusMinutesByDay || {}) },
      reflections: { ...(value.reflections || {}) },
      taskOrderByDate,
      slotOverrides,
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
    for (const key of ["completed", "postponed", "rescheduled", "focusMinutes", "focusMinutesByDay", "reflections"]) {
      if (input[key] != null && (typeof input[key] !== "object" || Array.isArray(input[key]))) {
        throw new Error(`${key} 字段格式无效`);
      }
    }
    for (const [taskId, targetDate] of Object.entries(input.postponed || {})) {
      if (!taskId || !isValidIsoDate(targetDate)) {
        throw new Error("postponed 记录包含非法日期");
      }
    }
    for (const [taskId, targetDate] of Object.entries(input.rescheduled || {})) {
      if (!taskId || !isValidIsoDate(targetDate)) {
        throw new Error("rescheduled 记录包含非法日期");
      }
    }
    if (input.backlog != null && !Array.isArray(input.backlog)) throw new Error("backlog 字段格式无效");
    if (input.customTasks != null && !Array.isArray(input.customTasks)) throw new Error("customTasks 字段格式无效");
    if (input.taskOrderByDate != null && (typeof input.taskOrderByDate !== "object" || Array.isArray(input.taskOrderByDate))) {
      throw new Error("taskOrderByDate 字段格式无效");
    }
    if (input.slotOverrides != null && (typeof input.slotOverrides !== "object" || Array.isArray(input.slotOverrides))) {
      throw new Error("slotOverrides 字段格式无效");
    }
    for (const [date, record] of Object.entries(input.taskOrderByDate || {})) {
      if (!isValidIsoDate(date) || !record || typeof record !== "object" || !Array.isArray(record.order)) {
        throw new Error("taskOrderByDate 记录格式无效");
      }
      if (record.order.some((id) => typeof id !== "string" || !id)) {
        throw new Error("taskOrderByDate.order 必须是非空任务 id");
      }
      if (record.updatedAt != null && typeof record.updatedAt !== "string") {
        throw new Error("taskOrderByDate.updatedAt 格式无效");
      }
    }
    for (const [taskId, record] of Object.entries(input.slotOverrides || {})) {
      if (!taskId || !record || typeof record !== "object" || !SLOT_NAMES.includes(record.slot)) {
        throw new Error("slotOverrides 记录包含非法 slot");
      }
      if (record.updatedAt != null && typeof record.updatedAt !== "string") {
        throw new Error("slotOverrides.updatedAt 格式无效");
      }
    }
    for (const task of input.customTasks || []) {
      if (!task || typeof task !== "object" || !task.id || !isValidIsoDate(task.date || "")) {
        throw new Error("自定义任务缺少有效 id 或 date");
      }
      if (!task.title || !["morning", "afternoon", "evening", "flex"].includes(task.slot)) {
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

  function naturalTaskSort(a, b) {
    const slotOrder = { morning: 1, afternoon: 2, evening: 3, flex: 4 };
    return (slotOrder[a.slot] || 9) - (slotOrder[b.slot] || 9)
      || String(a.time || "").localeCompare(String(b.time || ""))
      || String(a.id).localeCompare(String(b.id));
  }

  function applyTaskOrder(tasks, state, date) {
    const record = state.taskOrderByDate[date];
    if (!record || !Array.isArray(record.order)) return tasks.sort(naturalTaskSort);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const ordered = [];
    for (const id of record.order) {
      const task = byId.get(id);
      if (task) {
        ordered.push(task);
        byId.delete(id);
      }
    }
    return ordered.concat([...byId.values()].sort(naturalTaskSort));
  }

  function getTasksForDate(schedule, stateInput, date) {
    const state = normalizeState(stateInput);
    const index = indexSchedule(schedule);
    const records = allTaskRecords(schedule, state);
    const result = [];
    const backlogIds = new Set(state.backlog.map((item) => item.id));
    const activeOverrideDate = (taskId, source) => {
      if (!source) return "";
      const explicit = state.rescheduled[taskId];
      if (isValidIsoDate(explicit)) {
        return explicit !== source.date ? explicit : "";
      }
      const targetDate = state.postponed[taskId];
      if (isValidIsoDate(targetDate) && targetDate > source.date) {
        return targetDate;
      }
      return "";
    };
    const addEffective = (task, effectiveDate, postponedFrom) => {
      if (!task || task.date !== effectiveDate || state.deletedCustom[task.id] || activeOverrideDate(task.id, task) || backlogIds.has(task.id)) {
        return;
      }
      const override = state.slotOverrides[task.id];
      result.push({
        ...clone(task),
        date,
        slot: override?.slot || task.slot,
        tier: task.tier === "extra" ? "extra" : "core",
        postponedFrom,
        postponed: Boolean(postponedFrom && postponedFrom !== date),
        completed: Boolean(state.completed[task.id]),
      });
    };
    for (const task of Object.values(index.byId)) {
      if (task.date === date && !activeOverrideDate(task.id, task)) addEffective(task, date);
    }
    for (const task of state.customTasks || []) {
      if (!state.deletedCustom[task.id] && task.date === date && !activeOverrideDate(task.id, task)) {
        addEffective({ ...clone(task), custom: true }, date);
      }
    }
    const overriddenIds = new Set([...Object.keys(state.postponed), ...Object.keys(state.rescheduled)]);
    for (const taskId of overriddenIds) {
      const source = records[taskId];
      if (!source || activeOverrideDate(taskId, source) !== date || backlogIds.has(taskId)) continue;
      const override = state.slotOverrides[taskId];
      result.push({
        ...clone(source),
        date,
        slot: override?.slot || source.slot,
        tier: source.tier === "extra" ? "extra" : "core",
        postponedFrom: source.date,
        postponed: source.date !== date,
        completed: Boolean(state.completed[taskId]),
      });
    }
    return applyTaskOrder(result, state, date);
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
    state.updatedAt = nowIso();
    return state;
  }

  function toggleCompletion(state, taskId, value) {
    return mutate(state, (next) => {
      next.completed[taskId] = value == null ? !next.completed[taskId] : Boolean(value);
    });
  }

  function postponeTask(state, taskId, fromDate, toDate) {
    if ((fromDate != null && !isValidIsoDate(fromDate)) || (!toDate && !isValidIsoDate(fromDate))) {
      throw new Error("延期日期无效");
    }
    const target = toDate || addDays(fromDate, 1);
    return mutate(state, (next) => {
      if (!isValidIsoDate(target)) throw new Error("延期日期无效");
      if (next.rescheduled[taskId]) {
        next.rescheduled[taskId] = target;
        delete next.postponed[taskId];
      } else {
        next.postponed[taskId] = target;
      }
      next.backlog = next.backlog.filter((item) => item.id !== taskId);
    });
  }

  function undoPostpone(state, taskId) {
    return mutate(state, (next) => {
      delete next.postponed[taskId];
      delete next.rescheduled[taskId];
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
      delete next.rescheduled[task.id];
    });
  }

  function restoreBacklog(state, taskId, date) {
    return mutate(state, (next) => {
      if (date != null && !isValidIsoDate(date)) throw new Error("目标日期无效");
      const existing = next.backlog.find((item) => item.id === taskId);
      next.backlog = next.backlog.filter((item) => item.id !== taskId);
      delete next.postponed[taskId];
      if (date && (!existing || existing.originalDate !== date)) {
        next.rescheduled[taskId] = date;
      } else {
        delete next.rescheduled[taskId];
      }
    });
  }

  function addCustomTask(state, task) {
    return mutate(state, (next) => {
      if (!task || !task.title || !isValidIsoDate(task.date || "")) throw new Error("自定义任务信息不完整");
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
        tier: task.tier === "extra" ? "extra" : "core",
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
      next.reflections[date] = { text: String(text || ""), updatedAt: nowIso() };
    });
  }

  function reorderTask(state, schedule, date, taskId, targetSlot, targetTaskId, position) {
    if (!SLOT_NAMES.includes(targetSlot)) throw new Error("目标时段无效");
    if (!["before", "after", "end"].includes(position)) throw new Error("排序位置无效");
    const normalized = normalizeState(state);
    const preview = getTasksForDate(schedule, normalized, date);
    const existing = preview.find((item) => item.id === taskId);
    if (!existing) throw new Error("找不到待移动任务");
    if (targetTaskId === taskId && existing.slot === targetSlot) return normalized;
    return mutate(normalized, (next) => {
      const current = getTasksForDate(schedule, next, date);
      const task = current.find((item) => item.id === taskId);
      if (!task) throw new Error("找不到待移动任务");
      if (targetTaskId && !current.some((item) => item.id === targetTaskId)) throw new Error("找不到目标任务");
      const baseRecord = allTaskRecords(schedule, next)[taskId];
      const baseSlot = baseRecord ? baseRecord.slot : task.slot;
      const moved = { ...task, slot: targetSlot };
      const without = current.filter((item) => item.id !== taskId);
      const targetIndex = targetTaskId && targetTaskId !== taskId ? without.findIndex((item) => item.id === targetTaskId) : -1;
      let insertAt = without.length;
      if (position === "before" && targetIndex >= 0) insertAt = targetIndex;
      if (position === "after" && targetIndex >= 0) insertAt = targetIndex + 1;
      if (position === "end" || targetIndex < 0) {
        const sameSlotIndexes = without
          .map((item, index) => (item.slot === targetSlot ? index : -1))
          .filter((index) => index >= 0);
        insertAt = sameSlotIndexes.length ? sameSlotIndexes.at(-1) + 1 : without.length;
      }
      without.splice(Math.max(0, Math.min(insertAt, without.length)), 0, moved);
      const timestamp = nowIso();
      if (baseSlot === targetSlot) delete next.slotOverrides[taskId];
      else next.slotOverrides[taskId] = { slot: targetSlot, updatedAt: timestamp };
      next.taskOrderByDate[date] = { order: without.map((item) => item.id), updatedAt: timestamp };
    });
  }

  function mergeTimestampedMap(left, right) {
    const result = { ...(left || {}) };
    for (const [key, candidate] of Object.entries(right || {})) {
      const current = result[key];
      const candidateAt = String(candidate?.updatedAt || "");
      const currentAt = String(current?.updatedAt || "");
      if (!current || candidateAt > currentAt || (candidateAt === currentAt && stableStringify(candidate) > stableStringify(current))) {
        result[key] = clone(candidate);
      }
    }
    return result;
  }

  function mergeStates(leftInput, rightInput) {
    const left = normalizeState(leftInput);
    const right = normalizeState(rightInput);
    const completed = {};
    for (const key of new Set([...Object.keys(left.completed), ...Object.keys(right.completed)])) {
      completed[key] = Boolean(left.completed[key] || right.completed[key]);
    }
    const deletedCustom = {};
    for (const key of new Set([...Object.keys(left.deletedCustom), ...Object.keys(right.deletedCustom)])) {
      deletedCustom[key] = Boolean(left.deletedCustom[key] || right.deletedCustom[key]);
    }
    const postponed = { ...left.postponed };
    for (const [key, value] of Object.entries(right.postponed)) {
      if (!postponed[key] || String(value) > String(postponed[key])) postponed[key] = value;
    }
    const rescheduled = { ...left.rescheduled };
    for (const [key, value] of Object.entries(right.rescheduled)) {
      if (!rescheduled[key] || String(value) > String(rescheduled[key])) rescheduled[key] = value;
    }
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
    for (const task of [...left.customTasks, ...right.customTasks]) {
      const current = customById.get(task.id);
      if (!current || stableStringify(task) >= stableStringify(current)) customById.set(task.id, task);
    }
    const backlogById = new Map();
    for (const item of [...left.backlog, ...right.backlog]) {
      const current = backlogById.get(item.id);
      if (!current || stableStringify(item) >= stableStringify(current)) backlogById.set(item.id, item);
    }
    const reflections = { ...left.reflections };
    for (const [date, value] of Object.entries(right.reflections)) {
      const current = reflections[date];
      if (!current || String(value?.updatedAt || "") > String(current?.updatedAt || "")
        || (String(value?.updatedAt || "") === String(current?.updatedAt || "") && stableStringify(value) > stableStringify(current))) {
        reflections[date] = value;
      }
    }
    return {
      version: VERSION,
      completed,
      postponed,
      rescheduled,
      backlog: [...backlogById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))),
      customTasks: [...customById.values()].sort((a, b) => String(a.id).localeCompare(String(b.id))),
      deletedCustom,
      focusMinutes,
      focusMinutesByDay,
      reflections,
      taskOrderByDate: mergeTimestampedMap(left.taskOrderByDate, right.taskOrderByDate),
      slotOverrides: mergeTimestampedMap(left.slotOverrides, right.slotOverrides),
      updatedAt: [left.updatedAt, right.updatedAt].sort().at(-1) || nowIso(),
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

  function parseTimeSpanMinutes(timeText) {
    const match = String(timeText || "").trim().match(/^(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})$/);
    if (!match) return 0;
    const h1 = Number(match[1]);
    const m1 = Number(match[2]);
    const h2 = Number(match[3]);
    const m2 = Number(match[4]);
    const startOk = h1 >= 0 && h1 <= 23 && m1 >= 0 && m1 <= 59;
    const endOk = (h2 >= 0 && h2 <= 23 && m2 >= 0 && m2 <= 59) || (h2 === 24 && m2 === 0);
    if (!startOk || !endOk) return 0;
    const start = h1 * 60 + m1;
    const end = h2 * 60 + m2;
    const diff = end > start ? end - start : (end < start ? end + 1440 - start : 0);
    return diff > 0 ? Math.max(1, Math.min(480, diff)) : 0;
  }

  function taskDurationMinutes(task, fallback = 25) {
    const hours = Number(task?.hours);
    if (Number.isFinite(hours) && hours > 0) {
      return Math.max(1, Math.min(480, Math.round(hours * 60)));
    }
    const span = parseTimeSpanMinutes(task?.time);
    if (span > 0) return span;
    const fb = Number(fallback);
    return Number.isFinite(fb) && fb > 0 ? Math.max(1, Math.min(480, Math.round(fb))) : 25;
  }

  function formatClock(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const pad = (value) => String(value).padStart(2, "0");
    if (total >= 3600) {
      const hours = Math.floor(total / 3600);
      const mins = Math.floor((total % 3600) / 60);
      const secs = total % 60;
      return `${hours}:${pad(mins)}:${pad(secs)}`;
    }
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${pad(mins)}:${pad(secs)}`;
  }

  function progressForDay(schedule, state, date) {
    const tasks = getTasksForDate(schedule, state, date);
    const coreTasks = tasks.filter((task) => task.tier !== "extra");
    const extraTasks = tasks.filter((task) => task.tier === "extra");
    const sumHours = (list) => list.reduce((sum, task) => sum + (Number(task.hours) || 0), 0);
    const total = sumHours(tasks);
    const done = sumHours(tasks.filter((task) => task.completed));
    const coreDone = coreTasks.filter((task) => task.completed);
    const extraDone = extraTasks.filter((task) => task.completed);
    return {
      tasks,
      doneCount: tasks.filter((task) => task.completed).length,
      totalCount: tasks.length,
      doneHours: done,
      totalHours: total,
      coreDoneCount: coreDone.length,
      coreTotalCount: coreTasks.length,
      coreDoneHours: sumHours(coreDone),
      coreTotalHours: sumHours(coreTasks),
      extraDoneCount: extraDone.length,
      extraTotalCount: extraTasks.length,
      extraDoneHours: sumHours(extraDone),
      extraTotalHours: sumHours(extraTasks),
    };
  }

  function getExamStatus(examDate, examTime, now = new Date()) {
    const cleanDate = String(examDate || "").trim();
    const span = String(examTime || "").trim();
    const rangeMatch = span.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    const singleMatch = !rangeMatch ? span.match(/^(\d{1,2}):(\d{2})$/) : null;
    const pad2 = (n) => String(n).padStart(2, "0");
    let startHHMM = "00:00";
    let endHHMM = "23:59";
    if (rangeMatch) {
      startHHMM = `${pad2(rangeMatch[1])}:${rangeMatch[2]}`;
      endHHMM = `${pad2(rangeMatch[3])}:${rangeMatch[4]}`;
    } else if (singleMatch) {
      startHHMM = `${pad2(singleMatch[1])}:${singleMatch[2]}`;
      endHHMM = `${pad2(Math.min(23, Number(singleMatch[1]) + 2))}:${singleMatch[2]}`;
    }
    const nowDate = isoTodayFromDate(now);
    const diffDays = Math.round(
      (new Date(`${cleanDate}T12:00:00+08:00`) - new Date(`${nowDate}T12:00:00+08:00`)) / 86400000,
    );
    const startMs = Date.parse(`${cleanDate}T${startHHMM}:00+08:00`);
    let endMs = Date.parse(`${cleanDate}T${endHHMM}:00+08:00`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs <= startMs) {
      endMs += 86400000;
    }
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    const sortKey = `${cleanDate}T${startHHMM}`;
    if (diffDays > 0) {
      return { state: "upcoming", label: `D-${diffDays}`, finished: false, diffDays, startHHMM, endHHMM, sortKey };
    }
    if (diffDays < 0 || (Number.isFinite(endMs) && nowMs >= endMs)) {
      return { state: "done", label: "已结束", finished: true, diffDays, startHHMM, endHHMM, sortKey };
    }
    if (Number.isFinite(startMs) && nowMs >= startMs) {
      return { state: "live", label: `考试中·${endHHMM}止`, finished: false, diffDays: 0, startHHMM, endHHMM, sortKey };
    }
    const minsLeft = Math.max(1, Math.ceil((startMs - nowMs) / 60000));
    const h = Math.floor(minsLeft / 60);
    const m = minsLeft % 60;
    const label = h > 0 ? (m > 0 ? `${h}h${m}m后` : `${h}h后`) : `${m}m后`;
    return { state: "today", label, finished: false, diffDays: 0, startHHMM, endHHMM, sortKey };
  }

  function isoTodayFromDate(dt) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(dt instanceof Date ? dt : new Date(dt));
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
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
    reorderTask,
    mergeStates,
    exportState,
    importState,
    progressForDay,
    isoToday,
    getExamStatus,
    parseTimeSpanMinutes,
    taskDurationMinutes,
    formatClock,
  };
});
