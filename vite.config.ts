import type { ViteDevServer } from 'vite';
import { defineConfig } from 'vitest/config';
import type { Heroes } from './server/heroes';
import type { Rooms } from './server/rooms';

/** Gives the development server the same rooms and heroes as the real one. */
function serveRooms(vite: ViteDevServer): void {
  let rooms: Rooms | undefined;
  let heroes: Heroes | undefined;
  const openHeroes = async () => {
    const latest = (await vite.ssrLoadModule('/server/heroes.ts')) as typeof import('./server/heroes');
    if (heroes?.constructor !== latest.Heroes) {
      heroes?.close();
      heroes = new latest.Heroes(process.env.HEROES ?? 'node_modules/.heroes');
    }
    return heroes;
  };
  vite.middlewares.use('/', async (request, response, next) => {
    if (!request.url?.startsWith('/hero')) return next();
    const { answerHero } = (await vite.ssrLoadModule('/server/api.ts')) as typeof import('./server/api');
    if (!answerHero(await openHeroes(), request, response)) next();
  });
  // Vite has connections of its own, which the rooms leave alone.
  vite.httpServer?.on('upgrade', async (request, stream, head) => {
    const latest = (await vite.ssrLoadModule('/server/rooms.ts')) as typeof import('./server/rooms');
    const kept = await openHeroes();
    // After a change to the code, everyone goes on in rooms that follow the new rules.
    if (rooms?.constructor !== latest.Rooms) {
      rooms?.close();
      rooms = new latest.Rooms(undefined, kept);
    }
    rooms.accept(request, stream, head);
  });
  vite.httpServer?.on('close', () => {
    rooms?.close();
    heroes?.close();
  });
}

export default defineConfig({
  // The built game works from any folder on a website.
  base: './',
  // Three.js takes up most of this, and the game can show nothing without it.
  build: { chunkSizeWarningLimit: 800 },
  plugins: [{ name: 'rooms', configureServer: serveRooms }],
  // Some tests play whole fights, which takes a busy computer a while.
  test: { testTimeout: 30_000 },
});
