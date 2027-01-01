import { randomBytes } from 'node:crypto';

const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';

export class SpotifyError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

export function setupSpotify(app, db, requireUser, config) {
  const {
    clientId, clientSecret, redirectUri,
    accountsUrl = 'https://accounts.spotify.com',
    apiUrl = 'https://api.spotify.com/v1',
  } = config;
  const enabled = Boolean(clientId && clientSecret && redirectUri);
  const uriCache = new Map();

  async function request(url, options) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new SpotifyError('Spotify ist nicht erreichbar');
    }
  }

  async function requestToken(params) {
    const res = await request(`${accountsUrl}/api/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}` },
      body: new URLSearchParams(params),
    });
    if (!res.ok) throw new SpotifyError('Spotify-Anmeldung fehlgeschlagen, bitte neu verbinden');
    return res.json();
  }

  function saveTokens(userId, t, oldRefreshToken) {
    // Beim Erneuern schickt Spotify nicht immer einen neuen Refresh-Token mit.
    db.prepare('INSERT OR REPLACE INTO spotify_tokens VALUES (?, ?, ?, ?)')
      .run(userId, t.access_token, t.refresh_token ?? oldRefreshToken, Date.now() + t.expires_in * 1000);
  }

  const isConnected = (userId) =>
    enabled && Boolean(db.prepare('SELECT 1 FROM spotify_tokens WHERE user_id = ?').get(userId));

  async function accessToken(userId) {
    const row = enabled && db.prepare('SELECT * FROM spotify_tokens WHERE user_id = ?').get(userId);
    if (!row) throw new SpotifyError('Spotify ist nicht verbunden', 409);
    if (row.expires_at > Date.now() + 60_000) return row.access_token;
    const t = await requestToken({ grant_type: 'refresh_token', refresh_token: row.refresh_token });
    saveTokens(userId, t, row.refresh_token);
    return t.access_token;
  }

  async function api(userId, path, options = {}) {
    const res = await request(apiUrl + path, {
      ...options,
      headers: { Authorization: `Bearer ${await accessToken(userId)}`, 'Content-Type': 'application/json' },
    });
    if (res.status === 403) throw new SpotifyError('Spotify lehnt ab: Premium nötig oder Konto nicht für die App freigeschaltet');
    if (res.status === 429) throw new SpotifyError('Zu viele Anfragen an Spotify, bitte kurz warten');
    if (!res.ok) throw new SpotifyError(`Spotify-Fehler (${res.status})`);
    return res;
  }

  async function findTrack(userId, song) {
    const key = `${song.artist}|${song.title}`;
    if (!uriCache.has(key)) {
      const q = new URLSearchParams({ q: `track:${song.title} artist:${song.artist}`, type: 'track', limit: '1' });
      const data = await (await api(userId, `/search?${q}`)).json();
      const uri = data.tracks?.items?.[0]?.uri;
      if (!uri) throw new SpotifyError('Song wurde auf Spotify nicht gefunden', 404);
      uriCache.set(key, uri);
    }
    return uriCache.get(key);
  }

  async function play(userId, deviceId, song) {
    const uri = await findTrack(userId, song);
    await api(userId, `/me/player/play?${new URLSearchParams({ device_id: deviceId })}`, {
      method: 'PUT', body: JSON.stringify({ uris: [uri] }),
    });
  }

  app.get('/api/spotify/login', requireUser, (req, res) => {
    if (!enabled) return res.redirect('/?spotify=nicht-konfiguriert');
    // state ist an die Session gebunden und schützt vor untergeschobenen Callbacks (CSRF).
    const state = randomBytes(16).toString('hex');
    db.prepare('UPDATE sessions SET oauth_state = ? WHERE token_hash = ?').run(state, req.session.token_hash);
    res.redirect(`${accountsUrl}/authorize?${new URLSearchParams({
      response_type: 'code', client_id: clientId, scope: SCOPES, redirect_uri: redirectUri, state,
    })}`);
  });

  app.get('/api/spotify/callback', requireUser, async (req, res) => {
    const expected = req.session.oauth_state;
    db.prepare('UPDATE sessions SET oauth_state = NULL WHERE token_hash = ?').run(req.session.token_hash);
    const { code, state } = req.query;
    if (!expected || state !== expected || typeof code !== 'string') return res.redirect('/?spotify=fehler');
    try {
      saveTokens(req.user.id, await requestToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }));
      res.redirect('/?spotify=verbunden');
    } catch (err) {
      console.error('Spotify-Callback:', err.message);
      res.redirect('/?spotify=fehler');
    }
  });

  // Der Web-Player im Browser braucht den (kurzlebigen) Access-Token selbst.
  app.get('/api/spotify/token', requireUser, async (req, res) => {
    res.set('Cache-Control', 'no-store').json({ token: await accessToken(req.user.id) });
  });

  app.delete('/api/spotify', requireUser, (req, res) => {
    db.prepare('DELETE FROM spotify_tokens WHERE user_id = ?').run(req.user.id);
    res.status(204).end();
  });

  return { enabled, isConnected, play };
}
