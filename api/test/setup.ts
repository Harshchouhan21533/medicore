process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/medicore_test";
process.env.JWT_SECRET ??= "test-secret-that-is-long-enough-for-local-test-only";
process.env.NODE_ENV ??= "test";
