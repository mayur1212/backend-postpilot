import pg from "pg";

export function createDatabase(connectionString) {
  const databaseUrl = new URL(connectionString);
  // `sslmode=require` means encrypted transport without CA verification in libpq.
  // pg-connection-string v2 otherwise treats it as verify-full, which rejects
  // managed Postgres services that use a self-signed CA chain.
  if (databaseUrl.searchParams.get("sslmode")?.toLowerCase() === "require") {
    databaseUrl.searchParams.set("uselibpqcompat", "true");
  }

  const pool = new pg.Pool({
    connectionString: databaseUrl.toString(),
    max: 10,
    connectionTimeoutMillis: 5000,
    options: "-c timezone=UTC -c statement_timeout=15000 -c idle_in_transaction_session_timeout=20000",
  });
  pool.on("error", (error) => console.error("PostgreSQL idle connection error", error.code || error.name));
  return pool;
}

export async function transaction(db, run) {
  const client = await db.connect();
  let rollbackError;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (failure) {
      rollbackError = failure;
    }
    throw error;
  } finally {
    client.release(rollbackError);
  }
}
