(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SprintSync = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const FORMAT = "final-sprint-v1";

  function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  function encode(data) {
    const raw = stableStringify(data);
    if (typeof TextEncoder !== "undefined" && typeof btoa !== "undefined") {
      const bytes = new TextEncoder().encode(raw);
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    }
    return Buffer.from(raw, "utf8").toString("base64");
  }

  function decode(data) {
    if (typeof atob !== "undefined" && typeof TextDecoder !== "undefined") {
      const binary = atob(String(data).replace(/\s/g, ""));
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
      return JSON.parse(new TextDecoder().decode(bytes));
    }
    return JSON.parse(Buffer.from(String(data).replace(/\s/g, ""), "base64").toString("utf8"));
  }

  function create(options) {
    const opts = options || {};
    const fetcher = opts.fetcher || (typeof fetch !== "undefined" ? fetch : null);
    const token = typeof opts.token === "function" ? opts.token : () => opts.token;
    const repository = typeof opts.repository === "function" ? opts.repository : () => opts.repository || "dou307/final-sprint-progress";
    const file = opts.file || "final-sprint-v1.json";
    const read = opts.read || (() => ({}));
    const apply = opts.apply || (() => {});
    const validate = opts.validate || ((value) => value);
    const merge = opts.merge || ((local, remote) => ({ ...remote, ...local }));
    const status = opts.status || (() => {});
    let running = null;

    async function request(path, method = "GET", body) {
      if (!fetcher) throw new Error("当前环境没有 fetch");
      const currentToken = token();
      if (!currentToken) throw new Error("请先连接此设备");
      const init = {
        method,
        cache: "no-store",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${currentToken}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      };
      if (body) {
        init.headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) init.signal = AbortSignal.timeout(20000);
      const response = await fetcher(`https://api.github.com${path}`, init);
      if (response.status === 404 && method === "GET" && path.includes("/contents/")) return null;
      if (response.status === 409 || response.status === 422) {
        const error = new Error("远端更新冲突");
        error.conflict = true;
        throw error;
      }
      if (!response.ok) {
        throw new Error({
          401: "连接凭据无效或过期",
          403: "GitHub 权限不足或请求受限",
          404: "私有仓库不存在或无权访问",
        }[response.status] || `请求失败（${response.status}）`);
      }
      return response.json();
    }

    async function perform() {
      if (!token()) throw new Error("请先连接此设备");
      const repo = repository();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("仓库格式应为账号/仓库名");
      if (!/^[\w.-]+\.json$/.test(file)) throw new Error("进度文件名无效");
      const base = `/repos/${repo}`;
      const info = await request(base);
      if (!info || !info.private || info.archived) throw new Error("同步目标必须是未归档的私有仓库");
      const path = `${base}/contents/${file}`;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const remote = await request(path);
        let remoteState = null;
        if (remote) {
          if (remote.encoding !== "base64" || typeof remote.content !== "string") {
            throw new Error("远端文件过大或格式不支持");
          }
          const payload = decode(remote.content);
          if (payload.format !== FORMAT) throw new Error("远端文件格式不匹配，已停止同步");
          remoteState = validate(payload.state);
          apply(merge(read(), remoteState));
        }
        const snapshot = JSON.parse(JSON.stringify(read()));
        if (remoteState && stableStringify(snapshot) === stableStringify(remoteState)) return;
        const content = encode({ format: FORMAT, state: snapshot });
        if (content.length > 1200000) throw new Error("记录超过当前同步容量，本机记录已保留");
        try {
          await request(path, "PUT", {
            message: "同步 Final Sprint 个人进度",
            content,
            ...(remote ? { sha: remote.sha } : {}),
          });
          if (stableStringify(read()) !== stableStringify(snapshot)) continue;
          return;
        } catch (error) {
          if (!error.conflict || attempt === 3) throw error;
        }
      }
      throw new Error("同步期间持续有更新，稍后将重试");
    }

    function sync() {
      if (running) return running;
      status("正在同步…");
      running = perform()
        .then(() => {
          status(`已同步 · ${new Date().toLocaleTimeString("zh-CN")}`);
        })
        .catch((error) => {
          status(`同步未完成：${error.message}；本机记录保留`);
          throw error;
        })
        .finally(() => {
          running = null;
        });
      return running;
    }

    return { sync, request };
  }

  return { FORMAT, create, encode, decode, stableStringify };
});
