const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { save } = window.__TAURI__.dialog;

const MAX_LINES = 20000; // older lines are dropped from the view (the log file keeps everything)

const $ = (id) => document.getElementById(id);
const host = $("host"), port = $("port"), logPath = $("logPath");
const browseBtn = $("browse"), connectBtn = $("connect");
const statusEl = $("status"), countEl = $("count"), out = $("out");
const filterEl = $("filter"), autoscroll = $("autoscroll");

let state = "idle";
let filter = "";

// ---- persisted settings ----
host.value = localStorage.getItem("host") ?? "";
port.value = localStorage.getItem("port") ?? "3232";
logPath.value = localStorage.getItem("logPath") ?? "";
for (const id of ["colors", "wrap"]) {
  const v = localStorage.getItem(id);
  if (v !== null) $(id).checked = v === "1";
}
applyViewToggles();

// ---- line classification / coloring ----
const LEVELS = [
  ["l-err", /\b(error|err|fail(ed|ure)?|fatal|panic|exception|crash(ed)?|abort(ed)?|assert(ion)?)\b/i],
  ["l-warn", /\b(warn(ing)?|deprecated|timeout|timed out|retry(ing)?)\b/i],
  ["l-ok", /\b(success(ful(ly)?)?|succeeded|loaded|connected|started|done)\b/i],
  ["l-dbg", /\b(debug|dbg|trace|verbose)\b/i],
];
// hex values, [bracketed] / <angle> tags, "quoted strings"
const TOKENS = /(0x[0-9a-fA-F]+)|(\[[^\]\n]{1,40}\]|<[^>\n]{1,40}>)|("[^"\n]*")/g;

function renderLine(text) {
  const div = document.createElement("div");
  for (const [cls, re] of LEVELS) {
    if (re.test(text)) { div.className = cls; break; }
  }
  let last = 0;
  for (const m of text.matchAll(TOKENS)) {
    if (m.index > last) div.append(text.slice(last, m.index));
    const span = document.createElement("span");
    span.className = m[1] ? "t-hex" : m[2] ? "t-tag" : "t-str";
    span.textContent = m[0];
    div.append(span);
    last = m.index + m[0].length;
  }
  if (last < text.length) div.append(text.slice(last));
  if (filter && !text.toLowerCase().includes(filter)) div.classList.add("hidden");
  return div;
}

function appendLines(lines, sys = false) {
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const div = renderLine(line);
    if (sys) div.classList.add("sys");
    frag.append(div);
  }
  out.append(frag);
  let excess = out.childElementCount - MAX_LINES;
  while (excess-- > 0) out.firstElementChild.remove();
  countEl.textContent = `${out.childElementCount.toLocaleString()} lines`;
  if (autoscroll.checked) out.scrollTop = out.scrollHeight;
}

function sysLine(msg) {
  appendLines([`--- ${new Date().toLocaleTimeString()} ${msg} ---`], true);
}

// ---- status ----
function setState(s, msg) {
  state = s;
  statusEl.className = `status ${s}`;
  statusEl.textContent = msg;
  const busy = s === "connecting" || s === "connected";
  for (const el of [host, port, logPath, browseBtn]) el.disabled = busy;
  connectBtn.disabled = s === "connecting";
  connectBtn.textContent = s === "connected" ? "Disconnect" : "Connect";
  connectBtn.classList.toggle("danger", s === "connected");
}

listen("log-lines", (e) => appendLines(e.payload));
listen("status", (e) => {
  const { state: s, message } = e.payload;
  if (s === "warning") { sysLine(message); return; }
  setState(s, message);
  if (s === "connected" || s === "disconnected") sysLine(message);
});

// ---- actions ----
function defaultFileName() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.log`;
}

browseBtn.addEventListener("click", async () => {
  const current = logPath.value.trim();
  const dir = current.replace(/[\\/][^\\/]*$/, "");
  const path = await save({
    title: "Save klog stream to",
    defaultPath: current ? `${dir}\\${defaultFileName()}` : defaultFileName(),
    filters: [{ name: "Log files", extensions: ["log", "txt"] }],
  });
  if (path) {
    logPath.value = path;
    localStorage.setItem("logPath", path);
  }
});

connectBtn.addEventListener("click", async () => {
  if (state === "connected") {
    await invoke("disconnect");
    return;
  }
  const h = host.value.trim();
  const p = Number(port.value);
  if (!h) { setState("error", "Enter the PS5 IP address"); host.focus(); return; }
  if (!Number.isInteger(p) || p < 1 || p > 65535) { setState("error", "Port must be 1-65535"); return; }

  localStorage.setItem("host", h);
  localStorage.setItem("port", String(p));
  localStorage.setItem("logPath", logPath.value.trim());

  setState("connecting", `Connecting to ${h}:${p}...`);
  try {
    await invoke("connect", { host: h, port: p, logPath: logPath.value.trim() || null });
    if (logPath.value.trim()) sysLine(`appending to ${logPath.value.trim()}`);
  } catch (err) {
    setState("error", String(err));
    sysLine(String(err));
  }
});

$("clear").addEventListener("click", () => {
  out.replaceChildren();
  countEl.textContent = "0 lines";
});

filterEl.addEventListener("input", () => {
  filter = filterEl.value.trim().toLowerCase();
  for (const div of out.children) {
    div.classList.toggle("hidden", !!filter && !div.textContent.toLowerCase().includes(filter));
  }
  if (autoscroll.checked) out.scrollTop = out.scrollHeight;
});

function applyViewToggles() {
  out.classList.toggle("colored", $("colors").checked);
  out.classList.toggle("wrap", $("wrap").checked);
}
for (const id of ["colors", "wrap"]) {
  $(id).addEventListener("change", () => {
    localStorage.setItem(id, $(id).checked ? "1" : "0");
    applyViewToggles();
  });
}

// Scrolling up pauses autoscroll; scrolling back to the bottom resumes it.
out.addEventListener("scroll", () => {
  const atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 30;
  autoscroll.checked = atBottom;
});

host.addEventListener("keydown", (e) => { if (e.key === "Enter") connectBtn.click(); });
port.addEventListener("keydown", (e) => { if (e.key === "Enter") connectBtn.click(); });
