import mysql from "mysql2/promise";

let pool: mysql.Pool | null = null;

export function getDbConfig() {
  return {
    host: process.env.MYSQL_HOST ?? "127.0.0.1",
    port: Number(process.env.MYSQL_PORT ?? "3306"),
    database: process.env.MYSQL_DATABASE ?? "pingdart_mail",
    user: process.env.MYSQL_USER ?? "pingdart",
    password: process.env.MYSQL_PASSWORD ?? "",
  };
}

export function getPool(): mysql.Pool {
  if (!pool) {
    const cfg = getDbConfig();
    pool = mysql.createPool({
      ...cfg,
      waitForConnections: true,
      connectionLimit: 10,
      charset: "utf8mb4",
    });
  }
  return pool;
}
