import dns from 'node:dns';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

// Avoid IPv6 timeout fallbacks to Volcengine Beijing endpoints on IPv4-only hosts
dns.setDefaultResultOrder('ipv4first');

async function main() {
  const config = loadConfig();
  const { app, aiRuntime } = await createApp({ config });

  const shutdown = async () => {
    try {
      await app.close();
    } catch {
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    `Buddy server listening on http://${config.host}:${config.port} (LLM: ${aiRuntime.mode})`,
  );
}

main().catch((err) => {
  console.error('Failed to start Buddy server:', err);
  process.exit(1);
});
