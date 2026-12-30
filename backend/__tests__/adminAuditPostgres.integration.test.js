const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const express = require("express");
const jwt = require("jsonwebtoken");
const TRUST_COMPONENTS = require("../../packages/db/src/trust-components.json");
const makeRouter = require("../src/routes/adminListings");

const requireDb = createRequire(path.resolve(__dirname, "../../packages/db/package.json"));
const { PrismaClient } = requireDb("@prisma/client");
const { PrismaPg } = requireDb("@prisma/adapter-pg");
const pg = requireDb("pg");

test("PostgreSQL: concurrent successful component reviews retain both audit entries", { timeout: 45000 }, async () => {
  // Fail closed: only the dedicated loopback CI service can receive writes.
  const fixtureUrl = "postgresql://lodgist_ci:lodgist_ci@127.0.0.1:5432/lodgist_audit_ci";
  assert.equal(process.env.LODGIST_AUDIT_TEST_DATABASE_URL, fixtureUrl);
  process.env.JWT_SECRET = "synthetic-ci-jwt-secret";
  const pool = new pg.Pool({ connectionString: fixtureUrl, ssl: false, max: 4 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  let server;
  try {
    const owner = await prisma.user.create({
      data: { name: "CI Synthetic Owner", email: randomUUID() + "@example.invalid", role: "LANDLORD" },
    });
    const listing = await prisma.listing.create({
      data: { ownerId: owner.id, title: "CI trust audit fixture", description: "Synthetic listing",
        price: 50000, adminAudit: [] },
    });

    // Synchronize at the transaction boundary. The old route reads before
    // entering this boundary, so both requests would read the stale audit.
    // Actual transaction, queries, row locks, and writes are Prisma/PostgreSQL.
    let entrants = 0;
    let release;
    const both = new Promise((resolve) => { release = resolve; });
    const client = {
      listing: prisma.listing,
      $transaction: async (operation) => {
        if (++entrants === 2) release();
        await both;
        return prisma.$transaction(operation, { maxWait: 10000, timeout: 20000 });
      },
    };
    const app = express();
    app.use(express.json());
    app.use("/api/admin/listings", makeRouter(client));
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port + "/api/admin/listings/" + listing.id + "/verify-components";
    const review = async (id, passed) => {
      const bearer = jwt.sign({ id, role: "STUDIO_ADMIN", email: id + "@example.invalid", name: "CI Admin" }, process.env.JWT_SECRET);
      const checks = Object.fromEntries(TRUST_COMPONENTS.map(({ key }) => [key, { passed }]));
      const response = await fetch(url, { method: "POST", headers: { Authorization: "Bearer " + bearer,
        "Content-Type": "application/json" }, body: JSON.stringify({ checks }), signal: AbortSignal.timeout(30000) });
      return { status: response.status, body: await response.json() };
    };
    const [a, b] = await Promise.all([review(101, true), review(102, false)]);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(b.status, 200, JSON.stringify(b.body));
    const saved = await prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    assert.equal(saved.adminAudit.length, 2, "both successful reviews must retain their audit entries");
    assert.deepEqual(saved.adminAudit.map((entry) => entry.adminId).sort((x,y) => x-y), [101,102]);
    assert.deepEqual(saved.adminAudit.map((entry) => entry.truthIndex).sort((x,y) => x-y), [0,100]);
    assert.equal(saved.truthIndex, saved.adminAudit.at(-1).truthIndex);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await prisma.$disconnect();
    await pool.end();
  }
});
