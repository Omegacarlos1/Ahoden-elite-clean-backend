import type { Server as HttpServer } from 'node:http';
import type { Knex } from 'knex';
import { Server } from 'socket.io';
import type { Environment } from '../config/environment.js';
import { verifyToken } from '../security/auth-crypto.js';

interface SocketIdentity { id: string; role: string; status: string }
export function attachSocketServer(server: HttpServer, db: Knex, environment: Environment) {
  const io = new Server(server, { cors: { origin: environment.corsOrigins, credentials: true }, transports: ['websocket', 'polling'] });
  const valid = async (token: string | undefined): Promise<SocketIdentity | undefined> => {
    const claims = token ? verifyToken(token, environment.accessTokenSecret, 'access') : undefined;
    if (!claims) return undefined;
    const user = await db<SocketIdentity>('users').select('id', 'role', 'status').where({ id: claims.sub }).first();
    return user?.status === 'active' && user.role === claims.role ? user : undefined;
  };
  io.use((socket, next) => { void (async () => {
    try {
      const token: unknown = socket.handshake.auth.token;
      const actor = await valid(typeof token === 'string' ? token : undefined);
      if (!actor) { next(new Error('UNAUTHENTICATED')); return; }
      const data = socket.data as Record<string, unknown>;
      data.token = token;
      data.userId = actor.id;
      data.role = actor.role;
      next();
    } catch { next(new Error('UNAUTHENTICATED')); }
  })(); });
  io.on('connection', (socket) => {
    const data = socket.data as Record<string, unknown>;
    const role = data.role as string;
    const id = data.userId as string;
    void socket.join(`user:${id}`);
    if (role === 'owner') void socket.join(`owner:${id}`);
    socket.on('join', () => socket.emit('error', { code: 'SERVER_ASSIGNED_ROOMS_ONLY' }));
    const timer = setInterval(() => { void valid(data.token as string).then((actor) => { if (!actor) socket.disconnect(true); }); }, 15_000);
    timer.unref();
    socket.on('disconnect', () => clearInterval(timer));
  });
  return {
    io,
    async publish(recipientUserId: string, event: string, payload: unknown) {
      for (const socket of await io.in(`owner:${recipientUserId}`).fetchSockets()) {
        const actor = await valid((socket.data as Record<string, unknown>).token as string);
        if (!actor || actor.role !== 'owner' || actor.id !== recipientUserId) { socket.disconnect(true); continue; }
        socket.emit('notification', { event, payload });
      }
    },
    close: () => new Promise<void>((resolve) => { void io.close(() => resolve()); })
  };
}
