const dns = require("node:dns");
const net = require("node:net");

// Prefer IPv4 without shelling out to `dig` (which is absent from the runtime
// image). Keep the original hostname for TLS SNI and fall back to IPv6 if no
// A record exists.
function ipv4FirstLookup(hostname, options, callback) {
  let lookupOptions = options;
  if (typeof lookupOptions === "function") {
    callback = lookupOptions;
    lookupOptions = {};
  } else if (typeof lookupOptions === "number") {
    lookupOptions = { family: lookupOptions };
  }
  lookupOptions = { ...(lookupOptions || {}) };

  const wantsAll = lookupOptions.all === true;
  if (lookupOptions.family === 6) {
    return dns.lookup(hostname, lookupOptions, callback);
  }

  const finish = (error, addresses, family) => {
    if (!error && Array.isArray(addresses) && addresses.length > 0) {
      if (wantsAll) return callback(null, addresses);
      const first = addresses[0];
      return callback(null, first.address, first.family || family);
    }
    if (lookupOptions.family === 4) {
      return callback(error || Object.assign(new Error(`No IPv4 address for ${hostname}`), {
        code: "ENOTFOUND",
        hostname,
      }));
    }
    const fallback = { ...lookupOptions, family: 6, all: wantsAll };
    return dns.lookup(hostname, fallback, callback);
  };

  dns.lookup(hostname, { ...lookupOptions, family: 4, all: true }, (error, addresses) => {
    finish(error, addresses, 4);
  });
}

// pg creates one socket per Client from the pool's `stream` factory. Passing a
// custom connect lookup keeps DNS asynchronous and IPv4-first while leaving
// hostname-based SNI and certificate verification intact.
function createIPv4FirstStream() {
  const socket = new net.Socket();
  const connect = socket.connect.bind(socket);
  socket.connect = function connectWithIPv4First(portOrOptions, hostOrCallback, callback) {
    if (typeof portOrOptions === "string") {
      return connect(portOrOptions, hostOrCallback, callback);
    }
    if (portOrOptions && typeof portOrOptions === "object") {
      return connect({
        ...portOrOptions,
        lookup: portOrOptions.lookup || ipv4FirstLookup,
      });
    }
    return connect({
      port: portOrOptions,
      host: hostOrCallback,
      lookup: ipv4FirstLookup,
    });
  };
  return socket;
}

module.exports = {
  ipv4FirstLookup,
  createIPv4FirstStream,
};
