import type { RequestHandler } from 'express';
import type { UserRole } from '@prisma/client';
import { verifyAccessToken } from '../auth/token.js';
import { publicUserSelect } from '../auth/user.js';
import { ApiError } from '../errors.js';
import { prisma } from '../prisma.js';

export const authenticate: RequestHandler = async (request, _response, next) => {
  const authorization = request.header('authorization');
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    next(new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.'));
    return;
  }

  let userId: string | undefined;
  try {
    userId = await verifyAccessToken(match[1]);
  } catch {
    next(new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.'));
    return;
  }

  if (!userId) {
    next(new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.'));
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: publicUserSelect,
  });

  if (!user) {
    next(new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.'));
    return;
  }

  request.authUser = user;
  next();
};

export function authorizeRoles(...roles: UserRole[]): RequestHandler {
  return (request, _response, next) => {
    if (!request.authUser) {
      next(new ApiError(401, 'UNAUTHORIZED', 'A valid access token is required.'));
      return;
    }

    if (!roles.includes(request.authUser.role)) {
      next(new ApiError(403, 'FORBIDDEN', 'You do not have permission to access this resource.'));
      return;
    }

    next();
  };
}
