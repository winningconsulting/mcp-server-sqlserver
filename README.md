# MCP server — SQL Server

stdio-only [Model Context Protocol](https://modelcontextprotocol.io) server for Microsoft SQL Server. Derived from the archived official [PostgreSQL MCP example](https://github.com/modelcontextprotocol/servers-archived/tree/main/src/postgres).

Source repository: [github.com/winningconsulting/mcp-server-sqlserver](https://github.com/winningconsulting/mcp-server-sqlserver)

## Features

- **Tools**: `query` — run SQL against the database using the configured login. Optional catalog detail in the tool description and server **instructions** is controlled by `MSSQL_QUERY_TOOL_CATALOG` (see below). Optional `MSSQL_IGNORE_OBJECTS` keeps named tables and views off this server's catalog, schema resources and `query` tool; the SQL login itself is unchanged.
- **Resources**: a **catalog** resource (`mssql://…/catalog`) plus per-table JSON schema (`mssql://…/<schema.table>/schema`), limited to objects visible to that login and not listed in `MSSQL_IGNORE_OBJECTS`.
- **Transport**: stdio only (for MCP clients such as Claude Desktop on the same machine).
- **Configuration**: environment variables only (no connection string in CLI args and no `.env` file loading).

## Installation

**Requirements:** [Node.js](https://nodejs.org/) 18 or newer.

Clone the repository, install dependencies, and compile TypeScript:

```bash
git clone https://github.com/winningconsulting/mcp-server-sqlserver.git
cd mcp-server-sqlserver
npm install
npm run build
```

`npm run build` emits the runnable server at **`dist/index.js`** (compiled from `src/index.ts`). MCP clients do not execute the `.ts` sources; they spawn Node against that built file.

Wire it into an MCP client with `"command": "node"` and an **absolute path** to `dist/index.js` in `"args"`, plus connection settings in `"env"` (see [Configuration](#configuration-environment-variables)). Example after cloning to your home directory:

| OS | Example `args` entry |
|----|----------------------|
| Windows | `["C:/Users/you/mcp-server-sqlserver/dist/index.js"]` |
| macOS / Linux | `["/home/you/mcp-server-sqlserver/dist/index.js"]` |

To verify the build before configuring a client:

```bash
# set MSSQL_* variables in your shell, then:
node dist/index.js
```

The server speaks MCP over stdio; you should see no output until a client connects.

## Configuration (environment variables)

The server reads **`process.env` when the process starts**. It never reads a `.env` file. In normal use you declare variables in your **MCP client config** under the server’s `"env"` object; the client spawns `node` and passes those key/value pairs into the child process. You can also set variables in the shell when running manually (see [Installation](#installation)).

**Connection (pick one style):**

- **Option A — connection string:** set `MSSQL_CONNECTION_STRING` only (full ADO-style string for the `mssql` package).
- **Option B — discrete settings:** set `MSSQL_HOST` (or `MSSQL_SERVER`), `MSSQL_DATABASE` (or `MSSQL_DB`), `MSSQL_USER`, and `MSSQL_PASSWORD`. Add optional `MSSQL_PORT`, `MSSQL_ENCRYPT`, `MSSQL_TRUST_SERVER_CERTIFICATE`, `MSSQL_APPLICATION_INTENT`, `MSSQL_QUERY_TOOL_CATALOG`, and `MSSQL_IGNORE_OBJECTS` as needed.

If both are present, the implementation uses the connection string when `MSSQL_CONNECTION_STRING` is set.

### Variable reference

| Variable | Required | Description |
|----------|----------|-------------|
| `MSSQL_CONNECTION_STRING` | Alternative | Full ADO-style / `mssql` package connection string |
| `MSSQL_HOST` or `MSSQL_SERVER` | Yes* | Server hostname |
| `MSSQL_DATABASE` or `MSSQL_DB` | Yes* | Database name |
| `MSSQL_USER` | Yes* | Login |
| `MSSQL_PASSWORD` | Yes* | Password |
| `MSSQL_PORT` | No | Default `1433` |
| `MSSQL_ENCRYPT` | No | Default `true` |
| `MSSQL_TRUST_SERVER_CERTIFICATE` | No | Default `false` |
| `MSSQL_APPLICATION_INTENT` | No | Set to `ReadOnly` for read-intent routing (Always On) |
| `MSSQL_QUERY_TOOL_CATALOG` | No | How much schema is embedded in the `query` tool description and server instructions: `none`, `names` (default), or `schema` |
| `MSSQL_IGNORE_OBJECTS` | No | Comma-separated table or view names to leave out of the catalog, schema resources and `query` tool. A name may be bare (`Orders`) or schema-qualified (`dbo.Orders`) |

\* Not required if `MSSQL_CONNECTION_STRING` is set.

### Catalog in tool text (`MSSQL_QUERY_TOOL_CATALOG`)

Optional. Controls how much the server embeds in the **`query` tool description** and MCP **server instructions** when the client connects (both use the same value). Omit the variable to use the default `names`.

| Value | Aliases | Effect |
|-------|---------|--------|
| `none` | `off`, `minimal` | No table/view list—only a short description of the tool |
| `names` | `list`, `tables` | Lists accessible table and view names (**default**) |
| `schema` | `full`, `columns` | Lists each object with column names, SQL types, and nullability |

MCP **resources** (catalog and per-table `/schema` URIs) are always available regardless of this setting. Use `none` if you want a smaller tool payload and rely on resources instead; use `schema` when your client does not read resources and you want columns inlined (can be large for many objects).

### Ignored objects (`MSSQL_IGNORE_OBJECTS`)

Optional. Comma-separated table or view names. Matching is case-insensitive. A listed object is omitted from the catalog, from schema resources, and from the names embedded in the `query` tool. A `query` statement that names that object as an identifier is refused.

This setting only shapes what this MCP server shows and accepts. The SQL login is unchanged, so another process using the same login can still read those objects. It is not a substitute for SQL Server permissions.

### Claude Desktop (example)

Edit Claude Desktop’s MCP config (for example `%APPDATA%\Claude\claude_desktop_config.json` on Windows or `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS). Add a server entry with `command`, `args` pointing at your built `dist/index.js`, and an **`env` block** for every variable the server needs:

```json
{
  "mcpServers": {
    "sqlserver": {
      "command": "node",
      "args": ["C:/Users/you/mcp-server-sqlserver/dist/index.js"],
      "env": {
        "MSSQL_HOST": "sql.example.com",
        "MSSQL_DATABASE": "MyDatabase",
        "MSSQL_USER": "MyAssistant",
        "MSSQL_PASSWORD": "your-secret",
        "MSSQL_ENCRYPT": "true",
        "MSSQL_APPLICATION_INTENT": "ReadOnly",
        "MSSQL_QUERY_TOOL_CATALOG": "names"
      }
    }
  }
}
```

Other stdio MCP clients (for example Cursor) use the same shape: `mcpServers` → `command` / `args` / `env`. Restart the client after editing the config.

## Performance and known limitations

The `query` tool returns the **entire** result set as JSON. This server does **not** enforce a maximum row count, statement timeout, or result size limit in Node. A broad `SELECT` without pagination can load a very large payload into memory on the machine running the MCP server and in the client, which is a practical denial-of-service risk on the host even when SQL Server permissions are correct.

**Mitigation:** Rely on least-privilege views and filters on the database side, and instruct assistants (via your client’s system prompt if needed) to **paginate** large reads—for example `ORDER BY <key> OFFSET @n ROWS FETCH NEXT @m ROWS ONLY` or `TOP` with a selective `WHERE`. Tool descriptions and server instructions emitted by this package already remind clients to paginate; that guidance does not replace hard limits, which may be added in a future release.

## Security

**All access control must be enforced on SQL Server.** This MCP server runs the SQL the client sends, using the credentials you configure. `MSSQL_IGNORE_OBJECTS` can hide named tables and views from this server's catalog and refuse a statement that names them; it does not change the login, and it does not protect you if someone connects with the same login outside MCP. The server does not implement read-only keyword checks or blocks on system catalogs.

Use a dedicated login with least privilege:

1. Expose only the data the assistant needs—often via **views** that hide columns or join to safe subsets.
2. Grant **only** `SELECT` (and `VIEW DEFINITION` if you want schema resources to resolve) on those views, not on underlying tables.
3. Deny or omit rights to `INSERT`, `UPDATE`, `DELETE`, `EXEC`, DDL, and broad schema access.
4. Rotate credentials and audit usage on the database.

For a read-only assistant that should see only specific views, a typical pattern:

```sql
CREATE LOGIN [MyAssistant] WITH PASSWORD = 'INSERT_PASSWORD';

USE [MyDatabase];
CREATE USER [MyAssistant] FOR LOGIN [MyAssistant];

CREATE ROLE [MyAssistantViewsOnlyRole];

GRANT SELECT ON dbo.[View1] TO [MyAssistantViewsOnlyRole];
GRANT VIEW_DEFINITION ON dbo.[View1] TO [MyAssistantViewsOnlyRole];

ALTER ROLE [MyAssistantViewsOnlyRole] ADD MEMBER [MyAssistant];
```

Repeat `GRANT SELECT` / `GRANT VIEW_DEFINITION` for each view. The assistant’s MCP connection then uses `[MyAssistant]`; `INFORMATION_SCHEMA` and schema resources will only list objects that login can see, and any disallowed query fails at the server with a permission error.

Optional: set `MSSQL_APPLICATION_INTENT` to `ReadOnly` when using Always On availability groups so traffic prefers a readable secondary—it does not replace object-level permissions.

## Copyright and attribution

Developed by Luís Faceira @ [Winning](https://winning-consulting.com).

Copyright © Winning 2026

## License

Released under the [MIT License](LICENSE).
