import type { AnalyzeRequest } from '@codeverse/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { readGraph } from '../cache/graphs.ts';
import { parseRepoUrl } from '../clone/url.ts';
import type { Config } from '../config.ts';
import { UserError } from '../errors.ts';
import { Jobs } from '../jobs/jobs.ts';

export function buildApp(config: Config, jobs = new Jobs(config)): FastifyInstance {
  const app = Fastify({ bodyLimit: 10_000 });

  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    if (error instanceof UserError) return reply.code(400).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error(error);
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong. See the server log.' : error.message });
  });

  app.post<{ Body: AnalyzeRequest | null }>('/api/analyses', async (request, reply) => {
    const repo = parseRepoUrl(request.body?.url);
    return reply.code(202).send(jobs.start(repo, request.body?.includeTests === true));
  });

  app.get<{ Params: { jobId: string } }>('/api/analyses/:jobId', async (request, reply) =>
    jobs.get(request.params.jobId) ?? reply.code(404).send({ error: 'Unknown analysis. The server may have restarted.' }));

  app.get<{ Params: { graphId: string } }>('/api/graphs/:graphId', async (request, reply) => {
    const json = await readGraph(config.cacheDir, request.params.graphId);
    if (json === null) return reply.code(404).send({ error: 'No such graph.' });
    return reply.type('application/json').send(json);
  });

  app.addHook('onClose', () => jobs.close());
  return app;
}
