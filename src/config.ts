import type { config as MssqlConfig } from "mssql";

const SCHEMA_PATH = "schema";
const CATALOG_PATH = "catalog";

export { SCHEMA_PATH, CATALOG_PATH };

export type SqlServerConfig = string | MssqlConfig;

/** How much catalog detail is embedded in the query tool (and server instructions). */
export type QueryToolCatalogDetail = "none" | "names" | "schema";

function env(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === "" ? undefined : v;
}

function envBool(name: string, defaultValue: boolean): boolean {
  const v = env(name);
  if (v === undefined) return defaultValue;
  return /^(1|true|yes|on)$/i.test(v);
}

/**
 * Build SQL Server pool config from environment variables.
 *
 * Either set MSSQL_CONNECTION_STRING, or:
 * MSSQL_HOST, MSSQL_DATABASE, MSSQL_USER, MSSQL_PASSWORD
 * Optional: MSSQL_PORT (1433), MSSQL_ENCRYPT, MSSQL_TRUST_SERVER_CERTIFICATE,
 *           MSSQL_APPLICATION_INTENT (ReadOnly | ReadWrite),
 *           MSSQL_QUERY_TOOL_CATALOG (none | names | schema),
 *           MSSQL_IGNORE_OBJECTS (comma-separated table or view names)
 */
export function loadConfigFromEnv(): SqlServerConfig {
  const connectionString = env("MSSQL_CONNECTION_STRING");
  if (connectionString) {
    return connectionString as SqlServerConfig;
  }

  const server = env("MSSQL_HOST") ?? env("MSSQL_SERVER");
  const database = env("MSSQL_DATABASE") ?? env("MSSQL_DB");
  const user = env("MSSQL_USER");
  const password = env("MSSQL_PASSWORD");

  if (!server || !database || !user || password === undefined) {
    console.error(
      "Missing SQL Server configuration. Set MSSQL_CONNECTION_STRING or " +
        "MSSQL_HOST, MSSQL_DATABASE, MSSQL_USER, and MSSQL_PASSWORD.",
    );
    process.exit(1);
  }

  const port = env("MSSQL_PORT");
  const applicationIntent = env("MSSQL_APPLICATION_INTENT");

  return {
    server,
    port: port ? parseInt(port, 10) : 1433,
    database,
    user,
    password,
    options: {
      encrypt: envBool("MSSQL_ENCRYPT", true),
      trustServerCertificate: envBool("MSSQL_TRUST_SERVER_CERTIFICATE", false),
      appName: "mcp-server-sqlserver",
      ...(applicationIntent
        ? { readOnlyIntent: /^readonly$/i.test(applicationIntent) }
        : {}),
    },
    pool: {
      max: 5,
      min: 0,
      idleTimeoutMillis: 30_000,
    },
  };
}

/**
 * Controls discovery hints in the `query` tool description and MCP server instructions.
 *
 * `MSSQL_QUERY_TOOL_CATALOG`:
 * - `none` (aliases: `off`, `minimal`) — no table/view list
 * - `names` (aliases: `list`, `tables`) — table and view names only (default)
 * - `schema` (aliases: `full`, `columns`) — names plus column definitions
 */
export function loadQueryToolCatalogDetailFromEnv(): QueryToolCatalogDetail {
  const v = env("MSSQL_QUERY_TOOL_CATALOG");
  if (v === undefined) return "names";

  switch (v.trim().toLowerCase()) {
    case "none":
    case "off":
    case "minimal":
      return "none";
    case "names":
    case "list":
    case "tables":
      return "names";
    case "schema":
    case "full":
    case "columns":
      return "schema";
    default:
      console.error(
        `Invalid MSSQL_QUERY_TOOL_CATALOG="${v}". Use none, names, or schema.`,
      );
      process.exit(1);
  }
}

/** Base URL for table schema resources (credentials stripped). */
function resourceBaseFromAdoConnectionString(connectionString: string): URL {
  const map = new Map<string, string>();
  for (const part of connectionString.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    map.set(key, trimmed.slice(eq + 1).trim());
  }
  const server =
    map.get("server") ?? map.get("data source") ?? "localhost";
  const host = server.split(",")[0] ?? server;
  const database =
    map.get("database") ?? map.get("initial catalog") ?? "master";
  return new URL(`mssql://${host}/${database}`);
}

export function resourceBaseUrl(cfg: SqlServerConfig): URL {
  if (typeof cfg === "string") {
    if (cfg.includes("://")) {
      const u = new URL(cfg.replace(/^sqlserver:/i, "mssql:"));
      u.password = "";
      u.username = "";
      return u;
    }
    return resourceBaseFromAdoConnectionString(cfg);
  }
  const host = cfg.port ? `${cfg.server}:${cfg.port}` : cfg.server;
  const u = new URL(`mssql://${host}/${cfg.database}`);
  return u;
}

export function tableSchemaUri(
  base: URL,
  tableSchema: string,
  tableName: string,
): string {
  const segment = encodeURIComponent(`${tableSchema}.${tableName}`);
  return new URL(`${segment}/${SCHEMA_PATH}`, base).href;
}

export function catalogUri(base: URL): string {
  return new URL(CATALOG_PATH, base).href;
}

export function parseTableSchemaUri(uri: string): {
  tableSchema: string;
  tableName: string;
} {
  const resourceUrl = new URL(uri);
  const parts = resourceUrl.pathname.split("/").filter(Boolean);
  const schemaSegment = parts.pop();
  if (schemaSegment !== SCHEMA_PATH || parts.length === 0) {
    throw new Error("Invalid resource URI");
  }
  const qualified = decodeURIComponent(parts.join("/"));
  const dot = qualified.indexOf(".");
  if (dot === -1) {
    return { tableSchema: "dbo", tableName: qualified };
  }
  return {
    tableSchema: qualified.slice(0, dot),
    tableName: qualified.slice(dot + 1),
  };
}
