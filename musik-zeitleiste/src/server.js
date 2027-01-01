import { createApp } from './app.js';
import { openDb } from './db.js';

const port = Number(process.env.PORT || 3000);
const app = createApp({
  db: openDb(process.env.DB_PATH || 'daten.db'),
  spotify: {
    clientId: process.env.SPOTIFY_CLIENT_ID,
    clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
    redirectUri: process.env.SPOTIFY_REDIRECT_URI || `http://127.0.0.1:${port}/api/spotify/callback`,
  },
});
app.listen(port, '127.0.0.1', () => console.log(`Läuft auf http://127.0.0.1:${port}`));
