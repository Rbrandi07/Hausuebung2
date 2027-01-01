import { randomInt } from 'node:crypto';
import * as game from './game.js';
import { songs } from './songs.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // ohne I und O, weil leicht verwechselbar
const GRACE_MS = { waiting: 5 * 60_000, playing: 30_000 };
const EMPTY_MS = 10 * 60_000;

class LobbyError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

/** Lobbys liegen nur im Speicher. Änderungen gehen per Server-Sent Events an alle Mitglieder. */
export function setupLobbies(app, db, requireUser, { spotify, youtube }) {
  const lobbies = new Map(); // Code -> Lobby
  const lobbyOf = new Map(); // Benutzer-ID -> Lobby
  const streams = new Map(); // Benutzer-ID -> offene Verbindungen

  function send(userId) {
    const lobby = lobbyOf.get(userId);
    const data = JSON.stringify(lobby ? game.viewFor(lobby, userId) : null);
    for (const res of streams.get(userId) ?? []) res.write(`data: ${data}\n\n`);
  }

  function countGame(lobby) {
    lobby.counted = true;
    const update = db.prepare('UPDATE users SET games = games + 1, wins = wins + ? WHERE id = ?');
    for (const m of lobby.members.values()) if (m.plays) update.run(game.hasWon(m) ? 1 : 0, m.id);
  }

  function broadcast(lobby) {
    if (lobby.phase === 'over' && !lobby.counted) countGame(lobby);
    for (const id of lobby.members.keys()) send(id);
  }

  /** Nach jeder Änderung an den Mitgliedern: Host ersetzen, Runde eventuell auflösen. */
  function membersChanged(lobby) {
    const host = lobby.members.get(lobby.hostId);
    if (!host?.online) {
      const next = [...lobby.members.values()].find((m) => m.online) ?? [...lobby.members.values()][0];
      lobby.hostId = next.id;
    }
    const members = [...lobby.members.values()];
    if (lobby.phase === 'guessing') {
      if (game.everyonePlaced(lobby)) game.reveal(lobby);
      // Reihum: Ist die Person am Zug weg, kommt die nächste dran.
      else if (members.some((m) => m.online) && !members.some((m) => game.isActive(lobby, m) && (m.online || lobby.settings.mode === 'same'))) {
        game.nextRound(lobby);
      }
    }
    broadcast(lobby);
  }

  function leave(userId) {
    const lobby = lobbyOf.get(userId);
    if (!lobby) return;
    lobbyOf.delete(userId);
    lobby.members.delete(userId);
    if (lobby.members.size === 0) lobbies.delete(lobby.code);
    else {
      // Ging die letzte mitspielende Person, hat die Runde keinen Sinn mehr.
      if (lobby.phase !== 'waiting' && ![...lobby.members.values()].some((m) => m.plays)) lobby.phase = 'waiting';
      membersChanged(lobby);
    }
    send(userId);
  }

  function disconnected(userId) {
    const phase = lobbyOf.get(userId)?.phase;
    setTimeout(() => {
      const lobby = lobbyOf.get(userId);
      if (!lobby || streams.has(userId)) return;
      lobby.members.get(userId).online = false;
      membersChanged(lobby);
      const isEmpty = () => [...lobby.members.values()].every((m) => !m.online);
      if (isEmpty()) setTimeout(() => {
        if (isEmpty()) for (const id of [...lobby.members.keys()]) leave(id);
      }, EMPTY_MS).unref();
    }, phase === 'waiting' ? GRACE_MS.waiting : GRACE_MS.playing).unref();
  }

  app.get('/api/events', requireUser, (req, res) => {
    const { id } = req.user;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    if (!streams.has(id)) streams.set(id, new Set());
    streams.get(id).add(res);
    const member = lobbyOf.get(id)?.members.get(id);
    if (member && !member.online) {
      member.online = true;
      membersChanged(lobbyOf.get(id));
    } else send(id);
    const heartbeat = setInterval(() => res.write(':\n\n'), 25_000);
    res.on('close', () => {
      clearInterval(heartbeat);
      streams.get(id)?.delete(res);
      if (streams.get(id)?.size === 0) {
        streams.delete(id);
        disconnected(id);
      }
    });
  });

  app.post('/api/lobby', requireUser, (req, res) => {
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); while (lobbies.has(code));
    leave(req.user.id);
    const lobby = game.createLobby(code, req.user.id);
    game.addMember(lobby, req.user);
    lobbies.set(code, lobby);
    lobbyOf.set(req.user.id, lobby);
    broadcast(lobby);
    res.status(201).json({ code });
  });

  app.post('/api/lobby/join', requireUser, (req, res) => {
    const lobby = lobbies.get(String(req.body?.code ?? '').trim().toUpperCase());
    if (!lobby) throw new LobbyError('Diese Lobby gibt es nicht', 404);
    if (!lobby.members.has(req.user.id)) {
      if (lobby.phase === 'guessing' || lobby.phase === 'reveal') throw new LobbyError('Dort läuft gerade ein Spiel');
      if (lobby.members.size >= 10) throw new LobbyError('Die Lobby ist voll');
      leave(req.user.id);
      game.addMember(lobby, req.user);
      lobbyOf.set(req.user.id, lobby);
      broadcast(lobby);
    }
    res.json({ code: lobby.code });
  });

  app.post('/api/lobby/leave', requireUser, (req, res) => {
    leave(req.user.id);
    res.status(204).end();
  });

  /** Route für Mitglieder; prüft Host-Recht und Phase und verteilt danach den neuen Stand. */
  function action(path, { host = false, phases }, handler) {
    app.post(path, requireUser, (req, res) => {
      const lobby = lobbyOf.get(req.user.id);
      if (!lobby) throw new LobbyError('Du bist in keiner Lobby');
      if (host && lobby.hostId !== req.user.id) throw new LobbyError('Das darf nur der Host', 403);
      if (!phases.includes(lobby.phase)) throw new LobbyError('Das geht gerade nicht');
      handler(lobby, lobby.members.get(req.user.id), req.body ?? {});
      broadcast(lobby);
      res.status(204).end();
    });
  }

  action('/api/lobby/settings', { host: true, phases: ['waiting'] }, (lobby, me, { mode, source, device, hostPlays }) => {
    if (!['same', 'turns'].includes(mode) || !game.SOURCES.includes(source) || !['host', 'all'].includes(device) || typeof hostPlays !== 'boolean') {
      throw new LobbyError('Ungültige Einstellungen', 400);
    }
    if ((source === 'spotify' && !spotify.enabled) || (source === 'youtube' && !youtube.enabled)) {
      throw new LobbyError('Diese Musikquelle ist am Server nicht eingerichtet');
    }
    lobby.settings = { mode, source, device, hostPlays };
  });

  action('/api/lobby/start', { host: true, phases: ['waiting', 'over'] }, (lobby) => {
    const members = [...lobby.members.values()];
    const { source, device, hostPlays } = lobby.settings;
    if (members.length === 1 && device === 'host' && !hostPlays) throw new LobbyError('Es muss mindestens eine Person mitspielen');
    if (source === 'spotify') {
      const missing = members.filter((m) => game.playsMusicHere(lobby, m.id) && !spotify.isConnected(m.id));
      if (missing.length) throw new LobbyError(`Spotify noch nicht verbunden: ${missing.map((m) => m.name).join(', ')}`);
    }
    game.start(lobby, songs);
  });

  action('/api/lobby/reset', { host: true, phases: ['over'] }, (lobby) => { lobby.phase = 'waiting'; });
  action('/api/lobby/next', { host: true, phases: ['reveal'] }, (lobby) => game.nextRound(lobby));
  action('/api/lobby/reveal', { host: true, phases: ['guessing'] }, (lobby) => game.reveal(lobby));

  const mustPlay = (lobby, me) => {
    if (!game.isActive(lobby, me)) throw new LobbyError('Du bist gerade nicht dran');
    if (me.placed !== null) throw new LobbyError('Du hast schon eingeordnet');
  };

  action('/api/lobby/answer', { phases: ['guessing'] }, (lobby, me, { title = '', artist = '' }) => {
    mustPlay(lobby, me);
    if (me.answer) throw new LobbyError('Du hast bei diesem Song schon geraten');
    if (![title, artist].every((t) => typeof t === 'string' && t.length <= 80) || !(title + artist).trim()) {
      throw new LobbyError('Bitte Titel oder Interpret eingeben', 400);
    }
    game.answer(lobby, me, title, artist);
  });

  action('/api/lobby/place', { phases: ['guessing'] }, (lobby, me, { position, round }) => {
    mustPlay(lobby, me);
    if (round !== lobby.round) throw new LobbyError('Diese Runde ist schon vorbei');
    if (!Number.isInteger(position) || position < 0 || position > me.timeline.length) throw new LobbyError('Ungültige Position', 400);
    me.placed = position;
    if (game.everyonePlaced(lobby)) game.reveal(lobby);
  });

  app.post('/api/lobby/play', requireUser, async (req, res) => {
    const lobby = lobbyOf.get(req.user.id);
    if (!lobby || !['guessing', 'reveal'].includes(lobby.phase)) throw new LobbyError('Gerade läuft kein Song');
    if (!game.playsMusicHere(lobby, req.user.id)) throw new LobbyError('Die Musik läuft auf einem anderen Gerät', 403);
    if (lobby.settings.source === 'youtube') return res.json({ videoId: await youtube.findVideo(lobby.current) });
    if (typeof req.body?.deviceId !== 'string') throw new LobbyError('Player fehlt', 400);
    await spotify.play(req.user.id, req.body.deviceId, lobby.current);
    res.status(204).end();
  });
}
