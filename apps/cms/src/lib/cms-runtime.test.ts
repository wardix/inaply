import { afterEach, describe, expect, test } from "bun:test";
import { getCmsRepository, resetCmsRuntimeForTesting } from "./cms-runtime";

const env = process.env as Record<string, string | undefined>;

describe("CMS Runtime Fail-Fast Database Guard", () => {
  const originalNodeEnv = env.NODE_ENV;
  const originalDatabaseUrl = env.DATABASE_URL;

  afterEach(() => {
    resetCmsRuntimeForTesting();
    if (originalNodeEnv === undefined) {
      delete env.NODE_ENV;
    } else {
      env.NODE_ENV = originalNodeEnv;
    }
    if (originalDatabaseUrl === undefined) {
      delete env.DATABASE_URL;
    } else {
      env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  test("throws fail-fast error when NODE_ENV=production and DATABASE_URL is missing", () => {
    resetCmsRuntimeForTesting();
    env.NODE_ENV = "production";
    delete env.DATABASE_URL;

    expect(() => getCmsRepository()).toThrow(/DATABASE_URL/i);
  });

  test("throws fail-fast error when NODE_ENV=production and DATABASE_URL is whitespace", () => {
    resetCmsRuntimeForTesting();
    env.NODE_ENV = "production";
    env.DATABASE_URL = "   ";

    expect(() => getCmsRepository()).toThrow(/DATABASE_URL/i);
  });

  test("falls back to in-memory repository when NODE_ENV is not production and DATABASE_URL is unset", () => {
    resetCmsRuntimeForTesting();
    env.NODE_ENV = "development";
    delete env.DATABASE_URL;

    const repo = getCmsRepository();
    expect(repo).toBeDefined();
  });
});
