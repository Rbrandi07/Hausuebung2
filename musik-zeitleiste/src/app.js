import express from 'express';
import { fileURLToPath } from 'node:url';
import { setupAuth } from './auth.js';
import { setupLobbies } from './lobbies.js';
import { setupSpotify } from './spotify.js';
import { setupYoutube } from './youtube.js';

export function createApp({ db, spotify: spotifyConfig = {}, youtube: youtubeConfig = {}, secureCookies = false }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  const requireUser = setupAuth(app, db, { secureCookies });
  const spotify = setupSpotify(app, db, requireUser, spotifyConfig);
  const youtube = setupYoutube(db, youtubeConfig);

  app.get('/api/me', requireUser, (req, res) => {
    const { id, username, games, wins } = req.user;
    res.json({
      username, games, wins, youtube: { enabled: youtube.enabled },
      spotify: { enabled: spotify.enabled, connected: spotify.isConnected(id) },
    });
  });

  setupLobbies(app, db, requireUser, { spotify, youtube });

  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Interner Fehler' : err.message });
  });
  return app;
}
