import { Pool } from "pg";
import { createInMemoryCmsRepository, type CmsRepository } from "./cms-repository";
import { createPgCmsRepository, type SqlExecutor } from "./pg-cms-repository";

interface GlobalRuntimeHolder {
  repo?: CmsRepository;
  pool?: Pool;
  testingOverride?: CmsRepository;
}

const RUNTIME_KEY = Symbol.for("inaply.cms.runtime");

function getHolder(): GlobalRuntimeHolder {
  const g = globalThis as Record<symbol, GlobalRuntimeHolder | undefined>;
  let holder = g[RUNTIME_KEY];
  if (!holder) {
    holder = {};
    g[RUNTIME_KEY] = holder;
  }
  return holder;
}

export function setCmsRuntimeForTesting(repo: CmsRepository): void {
  getHolder().testingOverride = repo;
}

export function resetCmsRuntimeForTesting(): void {
  const holder = getHolder();
  holder.testingOverride = undefined;
  holder.repo = undefined;
}

export function getCmsRepository(): CmsRepository {
  const holder = getHolder();
  if (holder.testingOverride) {
    return holder.testingOverride;
  }
  if (holder.repo) {
    return holder.repo;
  }

  const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
  if (databaseUrl) {
    const pool = new Pool({ connectionString: databaseUrl });
    const sql: SqlExecutor = {
      async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
        const res = await pool.query(text, values);
        return { rows: res.rows as T[] };
      },
    };
    holder.pool = pool;
    holder.repo = createPgCmsRepository(sql);
    return holder.repo;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "DATABASE_URL is required when NODE_ENV=production; refusing to fall back to in-memory repository"
    );
  }

  holder.repo = createInMemoryCmsRepository();
  return holder.repo;
}
