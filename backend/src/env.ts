import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  CORS_ORIGIN: z.url().default('http://localhost:5173'),
  DATABASE_URL: z.url().refine((value) => value.startsWith('postgresql://'), {
    message: 'DATABASE_URL must use the postgresql:// protocol',
  }),
  JWT_SECRET: z.string().min(32),
  JWT_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(250).max(3000).default(3000),
  SIMULATOR_OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(50).default(20),
  SOCKET_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(1000).default(200),
  OLLAMA_BASE_URL: z
    .url()
    .refine((value) => value.startsWith('http://') || value.startsWith('https://'), {
      message: 'OLLAMA_BASE_URL must use HTTP or HTTPS',
    })
    .default('http://localhost:11434'),
  OLLAMA_MODEL: z.string().trim().min(1).max(100).default('qwen2.5:1.5b'),
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
});

export const env = envSchema.parse(process.env);
