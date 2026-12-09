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
    const registration = JSON.parse(await fsApi.readFile(file, "utf8"));
    if (typeof registration.url !== "string" || typeof registration.password !== "string") return null;

    const response = await fetchFn(new URL("/api/experimental/usage/limits", registration.url), {
      headers: {
        authorization: `Basic ${Buffer.from(`opencode:${registration.password}`).toString("base64")}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const go = payload?.data?.go;
    if (!go || typeof go !== "object") return null;
    return {
      workspace: payload?.data?.workspace?.name ?? null,
      usageURL: payload?.data?.workspace?.usageURL ?? null,
      rolling: normalizeWindow(go.rolling),
      weekly: normalizeWindow(go.weekly),
      monthly: normalizeWindow(go.monthly),
      fetchedAt: Date.now(),
    };
  } catch {
    return null;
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
