import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { crownFor, mask, matches } from '../src/answer.js';
import { answer, guess } from '../src/game.js';
import { songs } from '../src/songs.js';

const db = openDb(':memory:');
const calls = []; // alles, was beim nachgebauten Spotify ankommt
let base, mock, server;

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

before(async () => {
  mock = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/token') {
      const refresh = body.includes('grant_type=refresh_token');
      res.end(JSON.stringify(refresh ? { access_token: 'neu', expires_in: 3600 }
        : { access_token: 'alt', refresh_token: 'r1', expires_in: 3600 }));
    } else if (req.url.startsWith('/search')) {
      res.end(JSON.stringify({ tracks: { items: [{ uri: 'spotify:track:1' }] } }));
    } else res.writeHead(204).end();
  });
  const url = await listen(mock);
  server = createServer(createApp({
    db,
    spotify: { clientId: 'id', clientSecret: 'geheim', redirectUri: 'http://127.0.0.1/cb', accountsUrl: url, apiUrl: url },
  }));
  base = await listen(server);
});
after(() => { for (const s of [server, mock]) { s.close(); s.closeAllConnections(); } });

function client() {
  let cookie = '';
  return async (path, method = 'GET', body) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), data: text.startsWith('{') ? JSON.parse(text) : null };
  };
}

test('Spiellogik: richtig, falsch, gleiches Jahr, Spielende', () => {
  const s = (year) => ({ title: 't', artist: 'a', year });
  const game = { timeline: [s(1980), s(2000)], current: s(1990), deck: [s(1970), s(2000)], lives: 1, status: 'playing' };
  assert.equal(guess(game, 1).correct, true);
  assert.deepEqual(game.timeline.map((x) => x.year), [1980, 1990, 2000]);
  assert.equal(guess(game, 2).correct, true); // 2000 vor 2000
  assert.equal(guess(game, 2).correct, false);
  assert.equal(game.status, 'lost');
});

test('Raten: Tippfehler, Maske, ganze und halbe Krone', () => {
  assert.equal(mask("Livin' on a Prayer"), "L••••' o• a P•••••");
  assert.ok(matches('livin on a prayr', "Livin' on a Prayer"));
  assert.ok(matches('beatles', 'The Beatles'));
  assert.ok(matches('satisfaction', "(I Can't Get No) Satisfaction"));
  assert.ok(!matches('', 'PSY'));
  assert.ok(!matches('queen', 'Falco'));
  for (const s of songs) assert.ok(matches(s.title, s.title) && matches(s.artist, s.artist));

  assert.equal(crownFor(null), null);
  const song = { title: 'Waterloo', artist: 'ABBA', year: 1974 };
  for (const [title, artist, crown] of [['waterloo', 'abba', 'full'], ['waterloo', '', 'half'], ['x', 'abba', 'half'], ['x', 'y', null]]) {
    const game = { timeline: [], current: song, answer: null, deck: [song], lives: 3, status: 'playing' };
    answer(game, title, artist);
    guess(game, 0);
    assert.equal(game.timeline[0].crown, crown);
    assert.equal(game.answer, null);
  }
});

test('Registrierung, Anmeldung und Abmeldung', async () => {
  const c = client();
  const user = { username: 'Anna', password: 'passwort123' };
  assert.equal((await c('/api/me')).status, 401);
  assert.equal((await c('/api/register', 'POST', { ...user, password: 'kurz' })).status, 400);
  assert.equal((await c('/api/register', 'POST', user)).status, 201);
  assert.equal((await client()('/api/register', 'POST', { ...user, username: 'anna' })).status, 409);
  assert.equal((await c('/api/me')).data.username, 'Anna');
  assert.ok(!db.prepare('SELECT password_hash h FROM users').get().h.includes(user.password));
  await c('/api/logout', 'POST');
  assert.equal((await c('/api/me')).status, 401);
  assert.equal((await c('/api/login', 'POST', { ...user, password: 'falsch123' })).status, 401);
  assert.equal((await c('/api/login', 'POST', user)).status, 200);
});

test('Spiel verrät das gesuchte Jahr nicht und zählt die Statistik', async () => {
  const c = client();
  await c('/api/register', 'POST', { username: 'Ben', password: 'passwort123' });
  let game = (await c('/api/game', 'POST')).data;
  assert.deepEqual(Object.keys(game.song), ['title', 'artist']);
  assert.match(game.song.title, /•/);
  assert.equal((await c('/api/game/answer', 'POST', { title: ' ' })).status, 400);
  game = (await c('/api/game/answer', 'POST', { title: 'zzz' })).data;
  assert.ok(songs.some((s) => s.title === game.song.title));
  assert.equal(game.crown, null);
  assert.equal((await c('/api/game/answer', 'POST', { title: 'zzz' })).status, 409);
  assert.equal((await c('/api/game/guess', 'POST', { position: 99 })).status, 400);
  while (game.status === 'playing') game = (await c('/api/game/guess', 'POST', { position: 0 })).data.game;
  assert.equal((await c('/api/game/guess', 'POST', { position: 0 })).status, 409);
  assert.equal((await c('/api/me')).data.games, 1);
});

test('Spotify: verbinden, abspielen, Token erneuern', async () => {
  const c = client();
  await c('/api/register', 'POST', { username: 'Clara', password: 'passwort123' });
  await c('/api/game', 'POST');
  assert.equal((await c('/api/game/play', 'POST', { deviceId: 'd' })).status, 409);

  await c('/api/spotify/login');
  assert.equal((await c('/api/spotify/callback?code=x&state=falsch')).location, '/?spotify=fehler');

  const state = new URL((await c('/api/spotify/login')).location).searchParams.get('state');
  assert.equal((await c(`/api/spotify/callback?code=x&state=${state}`)).location, '/?spotify=verbunden');
  const me = (await c('/api/me')).data;
  assert.equal(me.spotify.connected, true);
  assert.equal(me.game.song, null);

  assert.equal((await c('/api/game/play', 'POST', { deviceId: 'd 1' })).status, 204);
  const play = calls.at(-1);
  assert.equal(play.method, 'PUT');
  assert.equal(play.url, '/me/player/play?device_id=d+1');
  assert.deepEqual(JSON.parse(play.body), { uris: ['spotify:track:1'] });
  assert.equal(play.auth, 'Bearer alt');

  db.exec('UPDATE spotify_tokens SET expires_at = 0');
  assert.equal((await c('/api/spotify/token')).data.token, 'neu');
  assert.equal(db.prepare('SELECT refresh_token r FROM spotify_tokens').get().r, 'r1');
});
