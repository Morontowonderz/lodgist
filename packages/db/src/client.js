const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const pg = require("pg");
const { parse: parseUrl } = require("url");
const { createIPv4FirstStream } = require("./network");

// Hosts such as Neon endpoints may publish both A (IPv4) and AAAA (IPv6)
// records. In environments where the IPv6 path is unreachable, Node.js can hang
// on the IPv6 attempt until the TCP timeout fires. The custom lookup tries IPv4
// first without shelling out to `dig`; the original hostname stays on the pool
// config so TLS SNI and certificate verification still use it.
function buildPoolConfig(connectionString) {
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }

  const parsed = parseUrl(connectionString);
  const hostname = parsed.hostname;

  // Parse auth
  const auth = parsed.auth || "";
  const colonIdx = auth.indexOf(":");
  const user = colonIdx >= 0 ? auth.slice(0, colonIdx) : auth;
  const password = colonIdx >= 0 ? auth.slice(colonIdx + 1) : undefined;

  // Parse database name (strip leading slash)
  const database = (parsed.pathname || "/").slice(1);

  // Parse port
  const port = parsed.port ? parseInt(parsed.port, 10) : 5432;

  const config = {
    host: hostname,
    port,
    database,
    user,
    password,
    connectionTimeoutMillis: 15000, // Neon serverless cold-start can take up to ~10s
    idleTimeoutMillis: 60000,
    max: 5,
    stream: createIPv4FirstStream,
    ssl: {
      rejectUnauthorized: true,
      // Preserve original hostname as SNI so Neon routes to the correct tenant
      servername: hostname,
    },
  };

  return config;
}

const pool = new pg.Pool(buildPoolConfig(process.env.DATABASE_URL));
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

module.exports = prisma;
