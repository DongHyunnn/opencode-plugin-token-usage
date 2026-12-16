const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");

// Reads the OpenCode background-service registration
// (~/.local/state/opencode/service.json, Basic auth user "opencode")
// and fetches live usage windows from /api/experimental/usage/limits.
// Returns null on any failure; the password is never logged or stored.

async function loadUsageLimits(dependencies = {}) {
  const fsApi = dependencies.fs || fs;
  const fetchFn = dependencies.fetch || fetch;
  try {
    const file = dependencies.serviceFile || path.join(os.homedir(), ".local", "state", "opencode", "service.json");
    let registration;
    try {
      registration = JSON.parse(await fsApi.readFile(file, "utf8"));
    } catch {
      return { limits: null, reason: "OpenCode service not registered (no service.json)" };
    }
    if (typeof registration.url !== "string" || typeof registration.password !== "string") {
      return { limits: null, reason: "OpenCode service registration incomplete" };
    }

    const response = await fetchFn(new URL("/api/experimental/usage/limits", registration.url), {
      headers: {
        authorization: `Basic ${Buffer.from(`opencode:${registration.password}`).toString("base64")}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      return { limits: null, reason: `usage limits endpoint returned ${response.status}` };
    }
    const payload = await response.json();
    const go = payload?.data?.go;
    if (!go || typeof go !== "object") {
      return { limits: null, reason: "usage limits response has no provider windows" };
    }
    return {
      limits: {
        workspace: payload?.data?.workspace?.name ?? null,
        usageURL: payload?.data?.workspace?.usageURL ?? null,
        rolling: normalizeWindow(go.rolling),
        weekly: normalizeWindow(go.weekly),
        monthly: normalizeWindow(go.monthly),
        fetchedAt: Date.now(),
      },
      reason: null,
    };
  } catch (error) {
    return { limits: null, reason: `usage limits fetch failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

function normalizeWindow(window) {
  if (!window || typeof window !== "object" || typeof window.percent !== "number") return null;
  return {
    percent: window.percent,
    limited: Boolean(window.limited),
    resetsAt: typeof window.resetsAt === "number" ? window.resetsAt : null,
  };
}

module.exports = { loadUsageLimits };
