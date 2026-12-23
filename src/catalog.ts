import type sql from "mssql";
import type { QueryToolCatalogDetail } from "./config.js";
import { isIgnoredObject, type IgnoredObject } from "./ignore.js";

export type TableKind = "table" | "view";

export interface AccessibleObject {
  schema: string;
  name: string;
  kind: TableKind;
}

export interface ColumnMetadata {
  columnName: string;
  dataType: string;
  isNullable: boolean;
  characterMaximumLength: number | null;
  numericPrecision: number | null;
  numericScale: number | null;
}

const LIST_OBJECTS_SQL = `
  SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
  FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_TYPE IN ('BASE TABLE', 'VIEW')
  ORDER BY TABLE_SCHEMA, TABLE_NAME
`;

const LIST_COLUMNS_SQL = `
  SELECT
    c.TABLE_SCHEMA,
    c.TABLE_NAME,
    c.COLUMN_NAME,
    c.DATA_TYPE,
    c.IS_NULLABLE,
    c.CHARACTER_MAXIMUM_LENGTH,
    c.NUMERIC_PRECISION,
    c.NUMERIC_SCALE
  FROM INFORMATION_SCHEMA.COLUMNS c
  INNER JOIN INFORMATION_SCHEMA.TABLES t
    ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
  WHERE t.TABLE_TYPE IN ('BASE TABLE', 'VIEW')
  ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
`;

export async function listAccessibleObjects(
  pool: sql.ConnectionPool,
  ignored: IgnoredObject[] = [],
): Promise<AccessibleObject[]> {
  const result = await pool.request().query(LIST_OBJECTS_SQL);
  return result.recordset
    .filter(
      (row: { TABLE_SCHEMA: string; TABLE_NAME: string }) =>
        !isIgnoredObject(row.TABLE_SCHEMA, row.TABLE_NAME, ignored),
    )
    .map(
      (row: {
        TABLE_SCHEMA: string;
        TABLE_NAME: string;
        TABLE_TYPE: string;
      }) => ({
        schema: row.TABLE_SCHEMA,
        name: row.TABLE_NAME,
        kind: row.TABLE_TYPE === "VIEW" ? ("view" as const) : ("table" as const),
      }),
    );
}

export async function listColumnsByObject(
  pool: sql.ConnectionPool,
  ignored: IgnoredObject[] = [],
): Promise<Map<string, ColumnMetadata[]>> {
  const result = await pool.request().query(LIST_COLUMNS_SQL);
  const map = new Map<string, ColumnMetadata[]>();
  for (const row of result.recordset as {
    TABLE_SCHEMA: string;
    TABLE_NAME: string;
    COLUMN_NAME: string;
    DATA_TYPE: string;
    IS_NULLABLE: string;
    CHARACTER_MAXIMUM_LENGTH: number | null;
    NUMERIC_PRECISION: number | null;
    NUMERIC_SCALE: number | null;
  }[]) {
    if (isIgnoredObject(row.TABLE_SCHEMA, row.TABLE_NAME, ignored)) continue;
    const key = `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`;
    const list = map.get(key) ?? [];
    list.push({
      columnName: row.COLUMN_NAME,
      dataType: row.DATA_TYPE,
      isNullable: row.IS_NULLABLE === "YES",
      characterMaximumLength: row.CHARACTER_MAXIMUM_LENGTH,
      numericPrecision: row.NUMERIC_PRECISION,
      numericScale: row.NUMERIC_SCALE,
    });
    map.set(key, list);
  }
  return map;
}

export function qualifiedName(obj: AccessibleObject): string {
  return `${obj.schema}.${obj.name}`;
}

function formatEntry(obj: AccessibleObject): string {
  const q = qualifiedName(obj);
  return obj.kind === "view" ? `${q} (view)` : q;
}

function formatSqlType(col: ColumnMetadata): string {
  let t = col.dataType;
  if (col.characterMaximumLength != null) {
    const len =
      col.characterMaximumLength === -1 ? "max" : col.characterMaximumLength;
    t += `(${len})`;
  } else if (col.numericPrecision != null) {
    t +=
      col.numericScale != null
        ? `(${col.numericPrecision},${col.numericScale})`
        : `(${col.numericPrecision})`;
  }
  return t;
}

function formatColumnLine(col: ColumnMetadata): string {
  const nullability = col.isNullable ? "nullable" : "not null";
  return `  - ${col.columnName}: ${formatSqlType(col)}, ${nullability}`;
}

export type FormatCatalogOptions = {
  /** Max objects to list inline; remainder summarized. */
  maxEntries?: number;
};

export function formatCatalogForPrompt(
  objects: AccessibleObject[],
  options: FormatCatalogOptions = {},
): string {
  const maxEntries = options.maxEntries ?? 500;
  const lines = objects.slice(0, maxEntries).map(formatEntry);
  const omitted = objects.length - lines.length;
  if (omitted > 0) {
    lines.push(
      `… and ${omitted} more (use MCP resources/list or read the catalog resource for the full list)`,
    );
  }
  return lines.join("\n");
}

function formatObjectWithColumns(
  obj: AccessibleObject,
  columns: ColumnMetadata[] | undefined,
): string {
  const header = formatEntry(obj);
  if (!columns?.length) {
    return `${header}\n  (no columns visible or none defined)`;
  }
  return [header, ...columns.map(formatColumnLine)].join("\n");
}

function formatCatalogWithSchemas(
  objects: AccessibleObject[],
  columnsByObject: Map<string, ColumnMetadata[]>,
  maxEntries: number,
): string {
  const slice = objects.slice(0, maxEntries);
  const blocks = slice.map((obj) =>
    formatObjectWithColumns(obj, columnsByObject.get(qualifiedName(obj))),
  );
  const omitted = objects.length - slice.length;
  if (omitted > 0) {
    blocks.push(
      `… and ${omitted} more objects (use MCP resources for the full catalog)`,
    );
  }
  return blocks.join("\n\n");
}

const PAGINATION_GUIDANCE =
  " There is no row cap or query timeout in this server: large result sets are loaded fully into memory and returned as JSON, which can stress SQL Server, the Node process, and the MCP client. " +
  "For any query that might return many rows, use pagination (for example ORDER BY <key> OFFSET @skip ROWS FETCH NEXT @take ROWS ONLY, or TOP with a selective WHERE)—avoid unbounded SELECT * on large tables.";

const QUERY_TOOL_BASE =
  "Run a SQL query against the connected database. Results are returned as JSON rows. " +
  "Access is limited to the SQL Server login configured for this server." +
  PAGINATION_GUIDANCE;

const INSTRUCTIONS_BASE =
  "This server connects to Microsoft SQL Server. Access is limited to the configured login." +
  PAGINATION_GUIDANCE;

function discoveryFooter(detail: QueryToolCatalogDetail): string {
  if (detail === "schema") {
    return "";
  }
  return (
    "\n\nFor column types, use MCP resources/list (per-table URIs ending in /schema) " +
    "or read the catalog resource—do not query INFORMATION_SCHEMA for discovery."
  );
}

export function buildQueryToolDescription(
  objects: AccessibleObject[],
  detail: QueryToolCatalogDetail,
  columnsByObject?: Map<string, ColumnMetadata[]>,
): string {
  if (detail === "none") {
    return QUERY_TOOL_BASE;
  }
  if (detail === "names") {
    const catalog = formatCatalogForPrompt(objects, { maxEntries: 80 });
    return (
      QUERY_TOOL_BASE +
      "\n\nKnown accessible tables and views (do not re-discover via INFORMATION_SCHEMA):\n" +
      catalog +
      discoveryFooter(detail)
    );
  }
  const columns = columnsByObject ?? new Map();
  const catalog = formatCatalogWithSchemas(objects, columns, 40);
  return (
    QUERY_TOOL_BASE +
    "\n\nAccessible tables and views with columns (authoritative for this login):\n\n" +
    catalog +
    discoveryFooter(detail)
  );
}

export function buildServerInstructions(
  objects: AccessibleObject[],
  detail: QueryToolCatalogDetail,
  columnsByObject?: Map<string, ColumnMetadata[]>,
): string {
  if (detail === "none") {
    return INSTRUCTIONS_BASE;
  }
  if (detail === "names") {
    const catalog = formatCatalogForPrompt(objects);
    return (
      INSTRUCTIONS_BASE +
      " Do not query INFORMATION_SCHEMA or sys.tables to discover objects.\n\n" +
      "Accessible tables and views:\n" +
      catalog +
      discoveryFooter(detail)
    );
  }
  const columns = columnsByObject ?? new Map();
  const catalog = formatCatalogWithSchemas(objects, columns, 100);
  return (
    INSTRUCTIONS_BASE +
    " Do not query INFORMATION_SCHEMA for discovery—the definitions below are authoritative.\n\n" +
    catalog +
    discoveryFooter(detail)
  );
}
