/** One table or view kept off this server's MCP surface. */
export type IgnoredObject = {
  schema?: string;
  name: string;
};

export const IGNORED_OBJECT =
  "That object is not available through this connector.";

/**
 * `MSSQL_IGNORE_OBJECTS`: comma-separated table or view names.
 * A name may be bare (`Orders`) or schema-qualified (`dbo.Orders`).
 */
export function parseIgnoredObjects(raw: string | undefined): IgnoredObject[] {
  if (raw === undefined || raw.trim() === "") return [];
  const objects: IgnoredObject[] = [];
  for (const part of raw.split(",")) {
    const token = part.trim();
    if (!token) continue;
    const dot = token.indexOf(".");
    if (dot === -1) {
      objects.push({ name: token });
      continue;
    }
    const schema = token.slice(0, dot).trim();
    const name = token.slice(dot + 1).trim();
    if (!schema || !name) continue;
    objects.push({ schema, name });
  }
  return objects;
}

export function loadIgnoredObjectsFromEnv(): IgnoredObject[] {
  return parseIgnoredObjects(process.env["MSSQL_IGNORE_OBJECTS"]);
}

export function isIgnoredObject(
  schema: string,
  name: string,
  ignored: IgnoredObject[],
): boolean {
  const schemaKey = schema.toLowerCase();
  const nameKey = name.toLowerCase();
  return ignored.some((item) => {
    if (item.name.toLowerCase() !== nameKey) return false;
    return item.schema === undefined || item.schema.toLowerCase() === schemaKey;
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function identifierPattern(name: string): RegExp {
  const escaped = escapeRegExp(name);
  return new RegExp(
    `(?:^|[^A-Za-z0-9_])(?:\\[|"|\`)?${escaped}(?:\\]|"|\`)?(?:$|[^A-Za-z0-9_])`,
    "i",
  );
}

/** True when the statement names an ignored table or view as an identifier. */
export function mentionsIgnoredObject(
  sql: string,
  ignored: IgnoredObject[],
): boolean {
  return ignored.some((item) => identifierPattern(item.name).test(sql));
}
