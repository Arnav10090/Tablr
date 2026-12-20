type LogFields = Readonly<Record<string, string | number | boolean | null>>;

const sensitiveField =
  /phone|email|name|address|token|password|secret|message|request/i;

function write(
  level: "info" | "warn" | "error",
  event: string,
  fields: LogFields = {},
): void {
  const safeFields = Object.fromEntries(
    Object.entries(fields).filter(([key]) => !sensitiveField.test(key)),
  );
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    event,
    ...safeFields,
  });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else process.stdout.write(`${line}\n`);
}

export const logger = {
  info: (event: string, fields?: LogFields) => write("info", event, fields),
  warn: (event: string, fields?: LogFields) => write("warn", event, fields),
  error: (event: string, fields?: LogFields) => write("error", event, fields),
};
