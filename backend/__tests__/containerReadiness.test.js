const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

const readiness = path.join(__dirname, '../src/readiness.cjs');
async function probe(statusCode, payload) {
  const server = http.createServer((_req, res) => {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(payload);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [readiness], {
        env: { PORT: String(server.address().port) }, stdio: 'ignore',
      });
      child.once('error', reject);
      child.once('exit', resolve);
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('container readiness accepts only a connected, healthy response', async () => {
  assert.equal(await probe(200, '{"status":"ok","database":"connected"}'), 0);
  assert.equal(await probe(200, '{"status":"degraded","database":"disconnected"}'), 1);
  assert.equal(await probe(503, '{"status":"ok","database":"connected"}'), 1);
  assert.equal(await probe(200, 'not-json'), 1);
});

test('database pool requires trusted TLS and preserves DNS hostname', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../packages/db/src/client.js'), 'utf8');
  let config;
  const stream = () => {};
  vm.runInNewContext(source, {
    module: { exports: {} },
    process: { env: { DATABASE_URL: 'postgresql://fixture:fixture@db.invalid:5432/lodgist' } },
    require(name) {
      if (name === '@prisma/client') return { PrismaClient: class {} };
      if (name === '@prisma/adapter-pg') return { PrismaPg: class {} };
      if (name === 'pg') return { Pool: class { constructor(options) { config = options; } } };
      if (name === 'url') return require('node:url');
      if (name === './network') return { createIPv4FirstStream: stream };
      throw new Error(`Unexpected import: ${name}`);
    },
  });
  assert.equal(config.host, 'db.invalid');
  assert.equal(config.ssl.servername, 'db.invalid');
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.stream, stream);
});
