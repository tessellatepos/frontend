// Drops and recreates a Postgres database and flushes one Redis db, using the
// backend's own `pg` and `redis` packages, so neither psql, redis-cli nor docker
// is needed on the machine that runs the e2e suite.
//
//   node db-admin.mjs reset <backend dir> <pg base url> <db> <redis base url> <redis db>
//   node db-admin.mjs drop  <backend dir> <pg base url> <db>
//
// The base URLs have no database part (postgresql://user:pass@host:5432, redis://host:6379).
import { createRequire } from "node:module";
import path from "node:path";

const [cmd, backendDir, pgBase, db, redisBase, redisDb] = process.argv.slice(2);
if (!cmd || !backendDir || !pgBase || !db) {
    console.error(
        "usage: db-admin.mjs reset|drop <backend dir> <pg base> <db> [<redis base> <redis db>]",
    );
    process.exit(2);
}
if (!/^[A-Za-z0-9_]+$/.test(db)) {
    console.error(`refusing database name ${JSON.stringify(db)}`);
    process.exit(2);
}
const require = createRequire(
    path.join(path.resolve(backendDir), "package.json"),
);

async function dropDb() {
    const { Client } = require("pg");
    const client = new Client({
        connectionString: `${pgBase.replace(/\/$/, "")}/postgres`,
    });
    await client.connect();
    try {
        await client.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
        if (cmd === "reset") await client.query(`CREATE DATABASE ${db}`);
    } finally {
        await client.end();
    }
}

async function flushRedis() {
    const { createClient } = require("redis");
    const client = createClient({
        url: `${redisBase.replace(/\/$/, "")}/${redisDb}`,
    });
    client.on("error", () => {});
    await client.connect();
    try {
        await client.flushDb();
    } finally {
        await client.quit();
    }
}

try {
    await dropDb();
    if (cmd === "reset" && redisBase) await flushRedis();
} catch (err) {
    console.error(
        `db-admin ${cmd} failed:`,
        err instanceof Error ? err.message : err,
    );
    process.exit(1);
}
