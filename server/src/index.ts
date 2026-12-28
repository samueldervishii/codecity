import { buildApp } from './api/app.ts';
import { config } from './config.ts';

const app = buildApp(config);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
await app.listen({ port: config.port, host: '127.0.0.1' });
console.log(`CodeVerse API on http://127.0.0.1:${config.port}`);
