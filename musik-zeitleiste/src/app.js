import express from 'express';
import { fileURLToPath } from 'node:url';
import { setupAuth } from './auth.js';
import { CARDS_TO_WIN, guess, newGame } from './game.js';
import { songs } from './songs.js';
import { setupSpotify } from './spotify.js';

export function createApp({ db, spotify: spotifyConfig = {} }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  const requireUser = setupAuth(app, db);
  const spotify = setupSpotify(app, db, requireUser, spotifyConfig);
  const games = new Map(); // Laufende Spiele, nur im Speicher: ein Neustart beendet sie.

  function view(userId, game) {
    if (!game) return null;
    const { timeline, lives, status, current } = game;
    // Das gesuchte Jahr geht nie an den Browser. Ohne Spotify dient der Titel als Hinweis.
    const hint = current && !spotify.isConnected(userId) ? { title: current.title, artist: current.artist } : null;
    return { timeline, lives, status, hint, cardsToWin: CARDS_TO_WIN };
  }

  app.get('/api/me', requireUser, (req, res) => {
    const { id, username, games: played, wins } = req.user;
    res.json({
      username, games: played, wins,
      spotify: { enabled: spotify.enabled, connected: spotify.isConnected(id) },
      game: view(id, games.get(id)),
    });
  });

  app.post('/api/game', requireUser, (req, res) => {
    const game = newGame(songs);
    games.set(req.user.id, game);
    res.status(201).json(view(req.user.id, game));
  });

  app.post('/api/game/guess', requireUser, (req, res) => {
    const game = games.get(req.user.id);
    if (game?.status !== 'playing') return res.status(409).json({ error: 'Kein laufendes Spiel' });
    const position = req.body?.position;
    if (!Number.isInteger(position) || position < 0 || position > game.timeline.length) {
      return res.status(400).json({ error: 'Ungültige Position' });
    }
    const result = guess(game, position);
    if (game.status !== 'playing') {
      db.prepare('UPDATE users SET games = games + 1, wins = wins + ? WHERE id = ?')
        .run(game.status === 'won' ? 1 : 0, req.user.id);
    }
    res.json({ ...result, game: view(req.user.id, game) });
  });

  app.post('/api/game/play', requireUser, async (req, res) => {
    const game = games.get(req.user.id);
    if (game?.status !== 'playing') return res.status(409).json({ error: 'Kein laufendes Spiel' });
    if (typeof req.body?.deviceId !== 'string') return res.status(400).json({ error: 'Player fehlt' });
    await spotify.play(req.user.id, req.body.deviceId, game.current);
    res.status(204).end();
  });

  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Interner Fehler' : err.message });
  });
  return app;
}
