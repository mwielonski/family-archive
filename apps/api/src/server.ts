import { buildApp } from './app.js';

async function main() {
  const { app, ctx } = await buildApp();
  await app.listen({ port: ctx.config.port, host: '0.0.0.0' });
  app.log.info(`Family Tree API listening on http://localhost:${ctx.config.port} (db=${ctx.dbHandle.kind}, ai=${ctx.ai.mode})`);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
