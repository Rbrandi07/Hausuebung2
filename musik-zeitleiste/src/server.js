import { createApp } from './app.js';
import { openDb } from './db.js';

const { env } = process;
const port = Number(env.PORT || 3000);
const host = env.HOST || '127.0.0.1';
// In GitHub Codespaces ist das Spiel unter einer eigenen HTTPS-Adresse erreichbar.
const codespaceUrl = env.CODESPACE_NAME
  && `https://${env.CODESPACE_NAME}-${port}.${env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev'}`;
const publicUrl = (env.PUBLIC_URL || codespaceUrl || `http://127.0.0.1:${port}`).replace(/\/$/, '');
const app = createApp({
  db: openDb(env.DB_PATH || 'daten.db'),
  secureCookies: publicUrl.startsWith('https:'),
  spotify: {
    clientId: env.SPOTIFY_CLIENT_ID,
    clientSecret: env.SPOTIFY_CLIENT_SECRET,
    redirectUri: `${publicUrl}/api/spotify/callback`,
  },
  youtube: { apiKey: env.YOUTUBE_API_KEY },
});
app.listen(port, host, () => console.log(`Läuft auf ${publicUrl}`));
