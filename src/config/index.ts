import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  META_PAGE_ACCESS_TOKEN: z.string().min(1),
  META_APP_SECRET: z.string().min(1),
  META_VERIFY_TOKEN: z.string().min(1),
  SLA_RESPONSE_MINUTES: z.coerce.number().positive().default(15),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const config = {
  port: parsed.data.PORT,
  nodeEnv: parsed.data.NODE_ENV,
  isProduction: parsed.data.NODE_ENV === 'production',
  databaseUrl: parsed.data.DATABASE_URL,
  redisUrl: parsed.data.REDIS_URL,
  meta: {
    pageAccessToken: parsed.data.META_PAGE_ACCESS_TOKEN,
    appSecret: parsed.data.META_APP_SECRET,
    verifyToken: parsed.data.META_VERIFY_TOKEN,
  },
  sla: {
    responseMinutes: parsed.data.SLA_RESPONSE_MINUTES,
  },
  cors: {
    origin: parsed.data.CORS_ORIGIN,
  },
} as const;

export type Config = typeof config;
