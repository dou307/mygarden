(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SprintCompanion = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const DEFAULT_URL = "http://127.0.0.1:8768";

  function cleanUrl(value) {
    return String(value || DEFAULT_URL).trim().replace(/\/+$/, "");
  }

  function create(options) {
    const opts = options || {};
    const storage = opts.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    const fetcher = opts.fetcher || (typeof fetch !== "undefined" ? fetch : null);
    let baseUrl = cleanUrl(opts.baseUrl || storage?.getItem("final-sprint-companion-url") || DEFAULT_URL);
    let info = { online: false, url: baseUrl, health: null, exams: null, error: "未检测" };
    const onStatus = opts.onStatus || (() => {});

    function setStatus(next) {
      info = { ...info, ...next, url: baseUrl };
      onStatus({ ...info });
      return info;
    }

    async function request(path, init) {
      if (!fetcher) throw new Error("当前环境没有 fetch");
      const response = await fetcher(`${baseUrl}${path}`, {
        cache: "no-store",
        ...init,
        headers: { Accept: "application/json", ...(init?.headers || {}) },
      });
      if (!response.ok) throw new Error(`本机服务返回 ${response.status}`);
      return response;
    }

    async function probe() {
      try {
        const response = await request("/api/health");
        const health = await response.json();
        if (!health.ok) throw new Error("本机服务状态异常");
        setStatus({ online: true, health, error: "" });
        return info;
      } catch (error) {
        setStatus({ online: false, health: null, exams: null, error: error.message || "本机服务不可用" });
        return info;
      }
    }

    async function getPrivateExams() {
      try {
        const response = await request("/api/private-exams");
        const payload = await response.json();
        setStatus({ online: true, exams: payload.exams || {}, error: "" });
        return payload;
      } catch (error) {
        setStatus({ online: false, error: error.message || "无法读取私人考试信息" });
        return { ok: false, exams: {}, classes: {} };
      }
    }

    async function postResource(endpoint, resourceId) {
      const response = await request(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resourceId }),
      });
      return response.json();
    }

    async function open(resourceId) {
      return postResource("/api/open", resourceId);
    }

    async function reveal(resourceId) {
      return postResource("/api/reveal", resourceId);
    }

    async function preview(resourceId) {
      const response = await request(`/api/preview-md?id=${encodeURIComponent(resourceId)}`);
      return response.json();
    }

    async function privateIcs() {
      const response = await request("/api/private-ics");
      return response.blob();
    }

    function setUrl(value) {
      baseUrl = cleanUrl(value);
      storage?.setItem("final-sprint-companion-url", baseUrl);
      return probe();
    }

    return {
      get info() { return { ...info }; },
      get baseUrl() { return baseUrl; },
      probe,
      getPrivateExams,
      open,
      reveal,
      preview,
      privateIcs,
      setUrl,
    };
  }

  return { DEFAULT_URL, create, cleanUrl };
});
