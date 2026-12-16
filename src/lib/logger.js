import { styleText } from "node:util";

const LEVELS = {
  debug: 10,
  info: 20,
  ok: 20,
  guard: 25,
  warn: 30,
  error: 40,
  fatal: 50,
};

let activeMinLevel = resolveLevel(process.env.LOG_LEVEL);

const timeFormatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const dateTimeFormatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function resolveLevel(levelName) {
  const normalized = String(levelName || "info").trim().toLowerCase();
  return LEVELS[normalized] ?? LEVELS.info;
}

export function setLogLevel(levelName) {
  activeMinLevel = resolveLevel(levelName);
}

export function formatWibTime(date = new Date()) {
  return timeFormatter.format(date).replace(/\./g, ":");
}

export function formatWibDateTime(date = new Date()) {
  return `${dateTimeFormatter.format(date).replace(/\./g, ":")} WIB`;
}

function paint(format, text) {
  if (process.env.NO_COLOR) return text;
  try {
    return styleText(format, text, { validateStream: false });
  } catch {
    return text;
  }
}

function formatMeta(meta) {
  if (meta === undefined || meta === null || meta === "") return "";

  if (meta instanceof Error) {
    const code = meta.error_code ? ` (${meta.error_code})` : "";
    const detail = meta.description || meta.message || String(meta);
    return paint("dim", ` — ${meta.name || "Error"}${code}: ${detail}`);
  }

  if (typeof meta === "object") {
    try {
      const pairs = Object.entries(meta)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : v}`);
      return pairs.length > 0 ? paint("dim", ` · ${pairs.join(" · ")}`) : "";
    } catch {
      return "";
    }
  }

  return paint("dim", ` — ${String(meta)}`);
}

function formatStackSnippet(err, maxLines = 4) {
  if (!(err instanceof Error) || !err.stack) return "";
  const lines = err.stack
    .split("\n")
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line && !line.includes("node:internal"))
    .slice(0, maxLines);

  if (lines.length === 0) return "";
  return lines.map((line) => paint("dim", `          ${line}`)).join("\n");
}

function writeLog(levelKey, badge, badgeStyle, scope, message, meta) {
  const weight = LEVELS[levelKey] ?? LEVELS.info;
  if (weight < activeMinLevel) return;

  const ts = paint("dim", formatWibTime());
  const lvl = paint(badgeStyle, badge.padEnd(5));
  const tag = paint("cyan", `[${String(scope || "APP").toUpperCase()}]`.padEnd(10));
  const body = String(message || "");
  const suffix = formatMeta(meta);

  const line = `${ts}  ${lvl}  ${tag} ${body}${suffix}`;
  const isErrStream = weight >= LEVELS.error;

  if (isErrStream) {
    console.error(line);
    if (meta instanceof Error) {
      const snippet = formatStackSnippet(meta);
      if (snippet) console.error(snippet);
    }
  } else {
    console.log(line);
  }
}

export const logger = {
  debug(scope, message, meta) {
    writeLog("debug", "DEBUG", "gray", scope, message, meta);
  },

  info(scope, message, meta) {
    writeLog("info", "INFO", "blue", scope, message, meta);
  },

  ok(scope, message, meta) {
    writeLog("ok", "OK", ["green", "bold"], scope, message, meta);
  },

  guard(scope, message, meta) {
    writeLog("guard", "GUARD", ["magenta", "bold"], scope, message, meta);
  },

  warn(scope, message, meta) {
    writeLog("warn", "WARN", ["yellow", "bold"], scope, message, meta);
  },

  error(scope, message, err) {
    writeLog("error", "ERR", ["red", "bold"], scope, message, err);
  },

  fatal(scope, message, err) {
    writeLog("fatal", "FATAL", ["bgRed", "white", "bold"], scope, message, err);
  },

  banner({ botUsername, nodeVersion, globalFsubCount = 0, devAlert = true, logLevel = "info" }) {
    const divider = paint("dim", "─".repeat(54));
    const title = `${paint(["bold", "white"], "Kayzen Assisten")}  ${paint("cyan", `@${botUsername}`)}`;
    const runtime = paint(
      "dim",
      `Node ${nodeVersion} · SQLite WAL · Guard 24/7 Active`
    );
    const alertBadge = devAlert ? paint("green", "ON (Owner PM)") : paint("yellow", "OFF");
    const status =
      `${paint("dim", "Fsub:")} ${paint("white", `${globalFsubCount} ch`)}  ` +
      `${paint("dim", "·  Alert:")} ${alertBadge}  ` +
      `${paint("dim", "·  Log:")} ${paint("white", logLevel)}`;

    console.log("");
    console.log(divider);
    console.log(`  ${title}`);
    console.log(`  ${runtime}`);
    console.log(`  ${status}`);
    console.log(divider);
  },
};
