const vscode = require("vscode");

// Sidebar webview styled after the Claude Code usage panel:
// section headers, token usage rows with percentage + progress bar.
// Bars show each rolling window's share of the last-30d token total
// (honest local metric; the provider exposes no quota windows).
class DashboardWebviewProvider {
  constructor(service) {
    this.service = service;
    this.view = null;
    this.service.onDidChange(() => this.update());
  }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = shellHtml(view.webview);
    view.webview.onDidReceiveMessage((message) => {
      if (message && message.type === "openExternal" && typeof message.url === "string" && /^https:\/\//.test(message.url)) {
        void vscode.env.openExternal(vscode.Uri.parse(message.url));
      }
    });
    this.update();
  }

  update() {
    if (!this.view) return;
    this.view.webview.postMessage({
      type: "snapshot",
      snapshot: this.service.getSnapshot(),
      refreshing: Boolean(this.service.refreshing),
    });
  }
}

function shellHtml(webview) {
  void webview;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<style>
  :root {
    --bg: transparent;
    --fg: #cccccc;
    --muted: #9a9aa8;
    --header: #9d9cd8;
    --track: #3a3a45;
    --fill: #7c83ff;
    --fill-strong: #5a6cff;
  }
  body {
    margin: 0;
    padding: 12px 16px 24px;
    font-family: var(--vscode-font-family);
    font-size: 13px;
    color: var(--fg);
    background: var(--bg);
  }
  .section {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--header);
    margin: 18px 0 8px;
  }
  .section:first-child { margin-top: 4px; }
  .row { margin: 10px 0 2px; }
  .row .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .row .label { font-size: 13px; }
  .row .pct { font-size: 13px; font-variant-numeric: tabular-nums; }
  .bar {
    height: 6px;
    border-radius: 3px;
    background: var(--track);
    margin-top: 5px;
    overflow: hidden;
  }
  .bar .fill {
    height: 100%;
    border-radius: 3px;
    background: var(--fill);
    transition: width 200ms cubic-bezier(0.23, 1, 0.32, 1);
  }
  .bar .fill.strong { background: var(--fill-strong); }
  .sub { color: var(--muted); font-size: 12px; margin-top: 4px; }
  .kv { display: flex; justify-content: space-between; margin: 4px 0; }
  .kv .muted { color: var(--muted); }
  .diag { color: var(--muted); font-size: 12px; margin: 3px 0; word-break: break-word; }
  .warn { color: #d7a94b; }
  .loading { color: var(--muted); font-size: 12px; margin: 6px 0; }
  .empty { color: var(--muted); margin: 6px 0; }
  hr.sep { border: 0; border-top: 1px solid rgba(255,255,255,0.08); margin: 14px 0; }
  .link { color: var(--vscode-textLink-foreground); text-decoration: none; font-size: 12px; }
  .link:hover { text-decoration: underline; }
  .fill.amber { background: #d7a94b; }
  .fill.red { background: #d95a5a; }
</style>
</head>
<body>
  <div id="app"><div class="empty">Waiting for first refresh…</div></div>
  <script>
    const vscode = acquireVsCodeApi();
    let lastSignature = null;
    document.addEventListener("click", (event) => {
      const link = event.target.closest && event.target.closest("a.link[data-url]");
      if (link) {
        event.preventDefault();
        vscode.postMessage({ type: "openExternal", url: link.getAttribute("data-url") });
      }
    });
    window.addEventListener("message", (event) => {
      if (event.data && event.data.type === "snapshot") {
        const signature = sig(event.data);
        if (signature === lastSignature) return; // background refresh, nothing visible changed
        lastSignature = signature;
        const app = document.getElementById("app");
        const scroll = document.documentElement.scrollTop || document.body.scrollTop || 0;
        app.innerHTML = render(event.data);
        document.documentElement.scrollTop = document.body.scrollTop = scroll;
      }
    });
    // Signature of exactly what the view displays, ignoring volatile fields
    // (refreshedAt/fetchedAt) so constant background refreshes don't repaint.
    function sig(data) {
      const s = data.snapshot || {};
      const short = (h) => ({
        t: h ? h.totalTokens : 0,
        m: h ? h.totalMessages : 0,
        p: h ? h.providers.map((x) => [x.provider, x.totalTokens, x.messageCount]) : [],
      });
      const l = s.usageLimits;
      return JSON.stringify([
        data.refreshing,
        l ? [l.workspace, l.usageURL,
          [l.rolling, l.weekly, l.monthly].map((w) => w ? [w.percent, w.resetsAt, w.limited] : 0)] : null,
        short(s.monthlyHistory), short(s.rollingFiveHourHistory), short(s.weeklyHistory),
        s.diagnostics || [],
      ]);
    }
    function esc(value) {
      return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
      }[c]));
    }
    function num(value) {
      return Number(value) || 0;
    }
    function barRow(label, tokens, base, sub) {
      const pct = base > 0 ? Math.min(100, (tokens / base) * 100) : 0;
      const shown = pct >= 1 ? Math.round(pct) + "%" : (pct > 0 ? "<1%" : "0%");
      return [
        '<div class="row">',
        '<div class="top"><span class="label">' + esc(label) + '</span><span class="pct">' + shown + "</span></div>",
        '<div class="bar"><div class="fill strong" style="width:' + pct.toFixed(2) + '%"></div></div>',
        '<div class="sub">' + esc(sub) + "</div>",
        "</div>",
      ].join("");
    }
    function windowRow(label, win) {
      const pct = num(win && win.percent);
      const shown = Math.round(pct) + "% used";
      const tone = pct >= 90 ? "red" : (pct >= 70 ? "amber" : "");
      const resets = win && win.resetsAt
        ? "Resets " + new Date(win.resetsAt).toLocaleString(undefined, {
            weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
          })
        : "Reset time unknown";
      return [
        '<div class="row">',
        '<div class="top"><span class="label">' + esc(label) + '</span><span class="pct">' + shown + "</span></div>",
        '<div class="bar"><div class="fill ' + tone + '" style="width:' + pct.toFixed(2) + '%"></div></div>',
        '<div class="sub">' + esc(resets) + "</div>",
        "</div>",
      ].join("");
    }
    function render(data) {
      const s = data.snapshot || {};
      const monthly = s.monthlyHistory || { totalTokens: 0, totalMessages: 0, providers: [] };
      const base = num(monthly.totalTokens);
      const limits = s.usageLimits;
      const parts = [];

      if (limits && limits.rolling) {
        parts.push('<div class="section">Account &amp; Usage</div>');
        parts.push('<div class="sub">Workspace: ' + esc(limits.workspace || "unknown") + "</div>");
        parts.push('<div class="section">Usage</div>');
        parts.push(windowRow("Session (5h)", limits.rolling));
        parts.push(windowRow("Weekly (7d)", limits.weekly));
        parts.push(windowRow("Monthly", limits.monthly));
        if (limits.usageURL) {
          parts.push('<div class="row"><a href="#" class="link" data-url="' + esc(limits.usageURL) + '">View details</a></div>');
        }
      } else if (base > 0) {
        const session = s.rollingFiveHourHistory || { totalTokens: 0 };
        const weekly = s.weeklyHistory || { totalTokens: 0 };
        parts.push('<div class="section">Account &amp; Usage</div>');
        parts.push('<div class="sub">No live provider windows — local token shares shown</div>');
        parts.push('<div class="section">Usage</div>');
        parts.push(barRow("Session (5h)", num(session.totalTokens), base,
          formatNum(num(session.totalTokens)) + " tok · rolling 5h window"));
        parts.push(barRow("Weekly (7d)", num(weekly.totalTokens), base,
          formatNum(num(weekly.totalTokens)) + " tok · rolling 7d window"));
        parts.push(barRow("Monthly (30d)", base, base,
          formatNum(base) + " tok · rolling 30d window"));
      } else {
        parts.push('<div class="section">Account &amp; Usage</div>');
        parts.push('<div class="empty">No usage data yet — waiting for first refresh.</div>');
      }

      parts.push('<hr class="sep" />');
      parts.push('<div class="section">Local History</div>');
      parts.push('<div class="kv"><span>Total tokens</span><span>' + formatNum(num(monthly.totalTokens)) + "</span></div>");
      parts.push('<div class="kv"><span>Messages</span><span>' + formatNum(num(monthly.totalMessages)) + "</span></div>");
      for (const p of monthly.providers || []) {
        const pct = base > 0 ? (num(p.totalTokens) / base) * 100 : 0;
        parts.push('<div class="row">');
        parts.push('<div class="top"><span class="label">' + esc(p.provider) + '</span><span class="pct">' + (pct >= 1 ? Math.round(pct) + "%" : (pct > 0 ? "<1%" : "0%")) + "</span></div>");
        parts.push('<div class="bar"><div class="fill" style="width:' + pct.toFixed(2) + '%"></div></div>');
        parts.push('<div class="sub">' + formatNum(num(p.totalTokens)) + " tok · " + formatNum(num(p.messageCount)) + " msgs</div>");
        parts.push("</div>");
      }

      const diags = s.diagnostics || [];
      if (diags.length) {
        parts.push('<div class="section">Diagnostics</div>');
        for (const d of diags) parts.push('<div class="diag">' + esc(d) + "</div>");
      }
      return parts.join("");
    }
    function formatNum(n) {
      return n.toLocaleString("en-US");
    }
  </script>
</body>
</html>`;
}

function formatNumberSafe(n) {
  try {
    return n.toLocaleString("en-US");
  } catch {
    return String(n);
  }
}

module.exports = { DashboardWebviewProvider, formatNumberSafe };
