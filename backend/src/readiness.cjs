const port = process.env.PORT || 8080;
fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2500) })
  .then(async response => {
    const body = await response.json();
    if (!response.ok || body.status !== 'ok' || body.database !== 'connected') {
      process.exitCode = 1;
    }
  })
  .catch(() => { process.exitCode = 1; });
