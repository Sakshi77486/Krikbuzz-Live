import { SignJWT, jwtVerify } from 'jose';
import { env } from '../env.js';

const jwtSecret = new TextEncoder().encode(env.JWT_SECRET);
const jwtIssuer = 'krikbuzz-live';
const jwtAudience = 'krikbuzz-live-api';

export async function createAccessToken(user: { id: string; role: string }): Promise<string> {
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuer(jwtIssuer)
    .setAudience(jwtAudience)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(jwtSecret);
}

export async function verifyAccessToken(token: string): Promise<string | undefined> {
  const { payload } = await jwtVerify(token, jwtSecret, {
    algorithms: ['HS256'],
    issuer: jwtIssuer,
    audience: jwtAudience,
  });

  return payload.sub;
}
