import { db, pool } from '@agents-yard/db';
import { env } from './env';
import { seedDevWorkspace } from './seed';

try {
  await seedDevWorkspace({
    db,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    runnerToken: env.RUNNER_TOKEN ?? '',
    password: env.SEED_PASSWORD ?? '',
  });
} finally {
  await pool.end();
}
