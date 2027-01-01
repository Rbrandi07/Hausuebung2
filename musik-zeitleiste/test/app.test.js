import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db.js';
import { crownFor, mask, matches } from '../src/answer.js';
import * as game from '../src/game.js';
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
    } else if (req.url.startsWith('/yt/search')) {
      calls.at(-1).key = req.headers['x-goog-api-key'];
      res.end(JSON.stringify({ items: [{ id: { videoId: 'video1' } }] }));
    } else res.writeHead(204).end();
  });
  const url = await listen(mock);
  server = createServer(createApp({
    db,
    spotify: { clientId: 'id', clientSecret: 'geheim', redirectUri: 'http://127.0.0.1/cb', accountsUrl: url, apiUrl: url },
    youtube: { apiKey: 'yt-key', apiUrl: `${url}/yt` },
  }));
  base = await listen(server);
});
after(() => { for (const s of [server, mock]) { s.close(); s.closeAllConnections(); } });

function client() {
  let cookie = '';
  const request = async (path, method = 'GET', body) => {
    const res = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const text = await res.text();
    return { status: res.status, location: res.headers.get('location'), data: text.startsWith('{') ? JSON.parse(text) : null };
  };
  request.open = (path) => fetch(base + path, { headers: { cookie } });
  return request;
}

const song = (year, title = 'Waterloo', artist = 'ABBA') => ({ title, artist, year });

/** Lobby mitten in einer Runde, alle mit denselben zwei Karten. */
function running(count, current = song(1990)) {
  const lobby = game.createLobby('ABCD', 1);
  for (let id = 1; id <= count; id++) game.addMember(lobby, { id, username: `P${id}` });
  game.start(lobby, ['A', 'B', 'C', 'D'].map((title) => song(1950, title)));
  lobby.current = current;
  for (const m of lobby.members.values()) m.timeline = [song(1980), song(2000)];
  return [lobby, ...lobby.members.values()];
}

test('Einordnen: richtig, falsch, gleiches Jahr', () => {
  const timeline = [song(1980), song(2000)];
  assert.ok(game.isCorrect(timeline, 1, song(1990)));
  assert.ok(!game.isCorrect(timeline, 0, song(1990)));
  assert.ok(game.isCorrect(timeline, 1, song(2000)) && game.isCorrect(timeline, 2, song(2000)));
});

test('Runde: wartet auf alle, außer auf Getrennte und Ausgeschiedene', () => {
  const [lobby, a, b, c] = running(3);
  a.placed = 1;
  assert.ok(!game.everyonePlaced(lobby));
  b.online = false;
  c.lives = 0;
  assert.ok(game.everyonePlaced(lobby));
  game.reveal(lobby);
  assert.equal(lobby.phase, 'reveal');
  assert.deepEqual([a.timeline.length, b.timeline.length, b.lives, c.lives], [3, 2, 3, 0]);
});

test('Spielende: Sieg mit 10 Karten, Niederlage ohne Leben, allein ohne Zwischenstopp', () => {
  let [lobby, a] = running(1);
  a.placed = 1;
  game.reveal(lobby);
  assert.equal(lobby.phase, 'guessing');
  [lobby, a] = running(1);
  a.timeline = Array(9).fill(song(1980));
  a.placed = 9;
  game.reveal(lobby);
  assert.ok(lobby.phase === 'over' && game.hasWon(a));
  [lobby, a] = running(1);
  a.lives = 1;
  a.placed = 0;
  game.reveal(lobby);
  assert.ok(lobby.phase === 'over' && !game.hasWon(a));
});

test('Reihum: eigener Song pro Zug, Getrennte werden übersprungen, Stapel wird neu gemischt', () => {
  const lobby = game.createLobby('ABCD', 1);
  for (const id of [1, 2, 3]) game.addMember(lobby, { id, username: `P${id}` });
  lobby.settings.mode = 'turns';
  game.start(lobby, songs);
  const [a, b, c] = lobby.members.values();
  const order = [];
  const drawn = new Set();
  for (let i = 0; i < 6; i++) {
    order.push(lobby.turnId);
    drawn.add(lobby.current);
    const turn = lobby.members.get(lobby.turnId);
    assert.deepEqual([a, b, c].filter((m) => game.isActive(lobby, m)), [turn]);
    turn.placed = 0;
    assert.ok(game.everyonePlaced(lobby));
    game.reveal(lobby);
    for (const m of [a, b, c]) assert.equal(m.result !== null, m === turn);
    game.nextRound(lobby);
  }
  assert.deepEqual(order, [1, 2, 3, 1, 2, 3]);
  assert.equal(drawn.size, 6);

  b.online = false; // a ist gerade dran
  game.nextRound(lobby);
  assert.equal(lobby.turnId, 3);
  b.online = true;
  game.nextRound(lobby);
  assert.equal(lobby.turnId, 2);

  for (let i = 0; i < 80; i++) {
    game.nextRound(lobby);
    assert.equal(lobby.phase, 'guessing');
    const turn = lobby.members.get(lobby.turnId);
    assert.ok(turn.timeline.every((s) => s.title !== lobby.current.title));
  }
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
  for (const [title, artist, crown] of [['waterloo', 'abba', 'full'], ['waterloo', '', 'half'], ['x', 'abba', 'half'], ['x', 'y', null]]) {
    const [lobby, a] = running(1);
    game.answer(lobby, a, title, artist);
    a.placed = 1;
    game.reveal(lobby);
    assert.equal(a.timeline[1].crown, crown);
    assert.equal(a.answer, null);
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

/** Öffnet den Ereignis-Kanal und liefert den jeweils nächsten passenden Stand. */
async function watch(c) {
  const reader = (await c.open('/api/events')).body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  return async (until = () => true) => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end < 0) {
        buffer += (await reader.read()).value;
        continue;
      }
      const data = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const view = data.startsWith('data: ') ? JSON.parse(data.slice(6)) : undefined;
      if (view !== undefined && until(view)) return view;
    }
  };
}

async function player(username) {
  const c = client();
  await c('/api/register', 'POST', { username, password: 'passwort123' });
  return [c, await watch(c)];
}

test('Lobby: öffnen, beitreten, gemeinsam spielen, nichts verraten', async () => {
  const [a, seenA] = await player('Ben');
  const [b, seenB] = await player('Cleo');
  const { code } = (await a('/api/lobby', 'POST')).data;
  assert.equal((await b('/api/lobby/join', 'POST', { code: '????' })).status, 404);
  assert.equal((await b('/api/lobby/join', 'POST', { code: code.toLowerCase() })).status, 200);
  assert.equal((await b('/api/lobby/start', 'POST')).status, 403);
  assert.equal((await a('/api/lobby/start', 'POST')).status, 204);

  const view = await seenB((v) => v?.phase === 'guessing');
  assert.deepEqual(Object.keys(view.song), ['title', 'artist']);
  assert.match(view.song.title, /•/);
  assert.equal((await client()('/api/lobby/place', 'POST')).status, 401);
  const [late] = await player('Zuspaet');
  assert.equal((await late('/api/lobby/join', 'POST', { code })).status, 409);

  assert.equal((await b('/api/lobby/answer', 'POST', { title: ' ' })).status, 400);
  assert.equal((await b('/api/lobby/answer', 'POST', { title: 'zzz' })).status, 204);
  assert.equal((await b('/api/lobby/answer', 'POST', { title: 'zzz' })).status, 409);
  const answered = await seenB((v) => v.me.answer);
  assert.ok(songs.some((s) => s.title === answered.song.title));
  assert.equal(answered.song.year, undefined);

  assert.equal((await b('/api/lobby/place', 'POST', { position: 99, round: 1 })).status, 400);
  assert.equal((await b('/api/lobby/place', 'POST', { position: 0, round: 7 })).status, 409);
  await b('/api/lobby/place', 'POST', { position: 0, round: 1 });
  const waiting = await seenA((v) => v?.members.some((m) => m.placed));
  assert.equal(waiting.phase, 'guessing');
  assert.match(waiting.song.title, /•/);
  await a('/api/lobby/place', 'POST', { position: 1, round: 1 });
  const revealed = await seenA((v) => v.phase === 'reveal');
  assert.ok(revealed.song.year && revealed.me.result);

  // Host geht: Cleo übernimmt
  await a('/api/lobby/leave', 'POST');
  assert.equal(await seenA((v) => v === null), null);
  assert.equal((await seenB((v) => v.members.length === 1)).isHost, true);
});

test('Reihum über die API: nur wer dran ist, darf einordnen', async () => {
  const [a] = await player('Gabi');
  const [b, seenB] = await player('Hugo');
  const { code } = (await a('/api/lobby', 'POST')).data;
  await b('/api/lobby/join', 'POST', { code });
  await a('/api/lobby/settings', 'POST', { mode: 'turns', source: 'none', device: 'host', hostPlays: true });
  await a('/api/lobby/start', 'POST');
  assert.equal((await seenB((v) => v?.phase === 'guessing')).turn.name, 'Gabi');
  assert.equal((await b('/api/lobby/place', 'POST', { position: 0, round: 1 })).status, 409);
  assert.equal((await a('/api/lobby/place', 'POST', { position: 0, round: 1 })).status, 204);
  assert.ok((await seenB((v) => v.phase === 'reveal')).turn.result);
  await a('/api/lobby/next', 'POST');
  assert.equal((await seenB((v) => v.round === 2)).turn.you, true);
  await b('/api/lobby/leave', 'POST'); // wer dran ist, geht: Gabi ist wieder am Zug
  assert.equal((await a('/api/lobby/place', 'POST', { position: 0, round: 3 })).status, 204);
});

test('Spiel zu Ende: Statistik wird gezählt', async () => {
  const [c, seen] = await player('Dora');
  await c('/api/lobby', 'POST');
  await c('/api/lobby/start', 'POST');
  let view = await seen((v) => v?.phase === 'guessing');
  while (view.phase === 'guessing') {
    const { round } = view;
    await c('/api/lobby/place', 'POST', { position: 0, round });
    view = await seen((v) => v.round > round || v.phase === 'over');
  }
  assert.equal((await c('/api/me')).data.games, 1);
});

test('YouTube: nur das Musikgerät bekommt das Video, Suche wird gemerkt', async () => {
  const [a] = await player('Emil');
  const [b, seenB] = await player('Fee');
  const { code } = (await a('/api/lobby', 'POST')).data;
  const settings = { mode: 'same', source: 'youtube', device: 'host', hostPlays: false };
  assert.equal((await a('/api/lobby/settings', 'POST', { ...settings, source: 'x' })).status, 400);
  assert.equal((await a('/api/lobby/settings', 'POST', settings)).status, 204);
  assert.equal((await a('/api/lobby/start', 'POST')).status, 409); // niemand spielt mit
  await b('/api/lobby/join', 'POST', { code });
  await a('/api/lobby/start', 'POST');
  const view = await seenB((v) => v?.phase === 'guessing');
  assert.equal(view.song, null);
  assert.equal(view.musicHere, false);
  assert.equal(view.members[0].plays, false);
  assert.equal((await b('/api/lobby/play', 'POST', {})).status, 403);
  assert.equal((await a('/api/lobby/play', 'POST', {})).data.videoId, 'video1');
  assert.equal(calls.at(-1).key, 'yt-key');
  const count = calls.length;
  await a('/api/lobby/play', 'POST', {});
  assert.equal(calls.length, count);
});

test('Spotify: verbinden, abspielen, Token erneuern', async () => {
  const [c, seen] = await player('Clara');
  const { code } = (await c('/api/lobby', 'POST')).data;
  await c('/api/lobby/settings', 'POST', { mode: 'same', source: 'spotify', device: 'all', hostPlays: true });
  assert.match((await c('/api/lobby/start', 'POST')).data.error, /Clara/);

  await c('/api/spotify/login');
  assert.equal((await c('/api/spotify/callback?code=x&state=falsch')).location, '/?spotify=fehler');
  const state = new URL((await c('/api/spotify/login')).location).searchParams.get('state');
  assert.equal((await c(`/api/spotify/callback?code=x&state=${state}`)).location, '/?spotify=verbunden');
  assert.equal((await c('/api/me')).data.spotify.connected, true);

  // "Auf jedem Gerät": Alle brauchen eine eigene Verbindung.
  const [guest] = await player('Gast');
  await guest('/api/lobby/join', 'POST', { code });
  assert.match((await c('/api/lobby/start', 'POST')).data.error, /: Gast$/);
  await guest('/api/lobby/leave', 'POST');
  assert.equal((await c('/api/lobby/start', 'POST')).status, 204);
  assert.equal((await seen((v) => v?.phase === 'guessing')).song, null);

  assert.equal((await c('/api/lobby/play', 'POST', { deviceId: 'd 1' })).status, 204);
  const play = calls.at(-1);
  assert.equal(play.method, 'PUT');
  assert.equal(play.url, '/me/player/play?device_id=d+1');
  assert.deepEqual(JSON.parse(play.body), { uris: ['spotify:track:1'] });
  assert.equal(play.auth, 'Bearer alt');

  db.exec('UPDATE spotify_tokens SET expires_at = 0');
  assert.equal((await c('/api/spotify/token')).data.token, 'neu');
  assert.equal(db.prepare('SELECT refresh_token r FROM spotify_tokens').get().r, 'r1');
});
