#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import sql from "mssql";
import {
  buildQueryToolDescription,
  buildServerInstructions,
  listAccessibleObjects,
  listColumnsByObject,
  qualifiedName,
  type AccessibleObject,
  type ColumnMetadata,
} from "./catalog.js";
import {
  catalogUri,
  loadConfigFromEnv,
  loadQueryToolCatalogDetailFromEnv,
  parseTableSchemaUri,
  resourceBaseUrl,
  tableSchemaUri,
} from "./config.js";
import {
  IGNORED_OBJECT,
  isIgnoredObject,
  loadIgnoredObjectsFromEnv,
  mentionsIgnoredObject,
} from "./ignore.js";

const dbConfig = loadConfigFromEnv();
const queryToolCatalogDetail = loadQueryToolCatalogDetailFromEnv();
const ignoredObjects = loadIgnoredObjectsFromEnv();
const baseUrl = resourceBaseUrl(dbConfig);
let pool: sql.ConnectionPool | null = null;
let accessibleObjects: AccessibleObject[] = [];

async function getPool(): Promise<sql.ConnectionPool> {
  if (!pool) {
    pool = await sql.connect(dbConfig);
  }
  return pool;
}

async function refreshAccessibleObjects(): Promise<void> {
  const p = await getPool();
  accessibleObjects = await listAccessibleObjects(p, ignoredObjects);
}

async function loadColumnsIfNeeded(): Promise<
  Map<string, ColumnMetadata[]> | undefined
> {
  if (queryToolCatalogDetail !== "schema") {
    return undefined;
  }
  const p = await getPool();
  return listColumnsByObject(p, ignoredObjects);
}

function createServer(
  columnsByObject?: Map<string, ColumnMetadata[]>,
): Server {
  return new Server(
    {
      name: "mcp-server-sqlserver",
      version: "0.1.0",
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
      instructions: buildServerInstructions(
        accessibleObjects,
        queryToolCatalogDetail,
        columnsByObject,
      ),
    },
  );
}

function registerHandlers(server: Server): void {
  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    await refreshAccessibleObjects();
    const catalog = {
      uri: catalogUri(baseUrl),
      mimeType: "application/json",
      name: "Database catalog (tables and views)",
      description:
        "JSON list of tables and views visible to this connection. Prefer this over querying INFORMATION_SCHEMA.",
    };
    const perTable = accessibleObjects.map((obj) => ({
      uri: tableSchemaUri(baseUrl, obj.schema, obj.name),
      mimeType: "application/json",
      name: `"${qualifiedName(obj)}" database schema`,
    }));
    return { resources: [catalog, ...perTable] };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri === catalogUri(baseUrl)) {
      await refreshAccessibleObjects();
      return {
        contents: [
          {
            uri: request.params.uri,
            mimeType: "application/json",
            text: JSON.stringify(accessibleObjects, null, 2),
          },
        ],
      };
    }

    const { tableSchema, tableName } = parseTableSchemaUri(request.params.uri);
    if (isIgnoredObject(tableSchema, tableName, ignoredObjects)) {
      throw new Error(IGNORED_OBJECT);
    }

    const p = await getPool();
    const result = await p
      .request()
      .input("tableSchema", sql.NVarChar, tableSchema)
      .input("tableName", sql.NVarChar, tableName).query(`
      SELECT
        COLUMN_NAME,
        DATA_TYPE,
        IS_NULLABLE,
        CHARACTER_MAXIMUM_LENGTH,
        NUMERIC_PRECISION,
        NUMERIC_SCALE
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = @tableSchema AND TABLE_NAME = @tableName
      ORDER BY ORDINAL_POSITION
    `);

    return {
      contents: [
        {
          uri: request.params.uri,
          mimeType: "application/json",
          text: JSON.stringify(result.recordset, null, 2),
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    await refreshAccessibleObjects();
    const columnsByObject = await loadColumnsIfNeeded();
    return {
      tools: [
        {
          name: "query",
          description: buildQueryToolDescription(
            accessibleObjects,
            queryToolCatalogDetail,
            columnsByObject,
          ),
          inputSchema: {
            type: "object",
            properties: {
              sql: {
                type: "string",
                description:
                  "T-SQL to execute. Paginate large reads (OFFSET/FETCH or TOP with selective filters); the server returns the full result set with no row limit.",
              },
            },
            required: ["sql"],
          },
        },
      ],
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name !== "query") {
      throw new Error(`Unknown tool: ${request.params.name}`);
    }

    const sqlText = request.params.arguments?.sql;
    if (typeof sqlText !== "string") {
      throw new Error("Missing required argument: sql");
    }
    if (mentionsIgnoredObject(sqlText, ignoredObjects)) {
      return {
        content: [{ type: "text", text: IGNORED_OBJECT }],
        isError: true,
      };
    }

    const p = await getPool();
    try {
      const result = await p.request().query(sqlText);
      const rows = result.recordset ?? [];
      return {
        content: [{ type: "text", text: JSON.stringify(rows, null, 2) }],
        isError: false,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        content: [{ type: "text", text: message }],
        isError: true,
      };
    }
  });
}

async function runServer(): Promise<void> {
  await refreshAccessibleObjects();
  const columnsByObject = await loadColumnsIfNeeded();

  const server = createServer(columnsByObject);
  registerHandlers(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

runServer().catch((error) => {
  console.error(error);
  process.exit(1);
});

process.on("SIGINT", async () => {
  if (pool) await pool.close();
  process.exit(0);
});
