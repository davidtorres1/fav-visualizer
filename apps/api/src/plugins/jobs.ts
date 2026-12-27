import fp from 'fastify-plugin';
import type { JobQueue } from '../jobs/job-queue.ts';

/** The job queue's life together with the app's. */
export const jobsPlugin = fp<{ jobQueue: Pick<JobQueue, 'start' | 'stop'> }>(
  async (app, { jobQueue }) => {
    // Ahead of the first job, so that no request has to wait for it. A database
    // that is away must not keep the app from starting: `enqueue` tries again.
    app.addHook('onListen', (done) => {
      jobQueue.start().catch((startError: unknown) => {
        app.log.warn({ err: startError }, 'the job queue is not ready yet');
      });

      done();
    });

    app.addHook('onClose', () => jobQueue.stop());
  },
  { name: 'jobs' },
);
