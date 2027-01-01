import { crownFor, mask, matches } from './answer.js';

export const START_LIVES = 3;
export const CARDS_TO_WIN = 10;
export const SOURCES = ['none', 'spotify', 'youtube'];

// Phasen: waiting (Lobby) -> guessing <-> reveal -> over

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function createLobby(code, hostId) {
  return {
    code, hostId, phase: 'waiting', round: 0, deck: [], current: null, members: new Map(),
    // device: 'host' = Musik nur beim Host, 'all' = auf jedem Gerät.
    // hostPlays: false = das Gerät des Hosts ist nur Bildschirm und Lautsprecher.
    // mode: 'same' = alle ordnen gleichzeitig denselben Song ein, 'turns' = reihum, jeder mit eigenem Song.
    settings: { mode: 'same', source: 'none', device: 'host', hostPlays: true },
  };
}

export function addMember(lobby, { id, username }) {
  lobby.members.set(id, {
    id, name: username, online: true, plays: false, timeline: [], lives: 0, answer: null, placed: null, result: null,
  });
}

const participants = (lobby) => [...lobby.members.values()].filter((m) => m.plays);

const isTurns = (lobby) => lobby.settings.mode === 'turns';

/** Darf dieses Mitglied in der aktuellen Runde raten und einordnen? */
export const isActive = (lobby, m) => m.plays && m.lives > 0 && (!isTurns(lobby) || lobby.turnId === m.id);

export function start(lobby, songs) {
  const first = { ...shuffle(songs)[0], crown: null }; // alle beginnen mit derselben Karte
  for (const m of lobby.members.values()) {
    m.plays = m.id !== lobby.hostId || lobby.settings.hostPlays || lobby.settings.device === 'all';
    Object.assign(m, { timeline: m.plays ? [first] : [], lives: m.plays ? START_LIVES : 0, result: null, lastTurn: 0 });
  }
  Object.assign(lobby, { songs, deck: shuffle(songs), turnId: null, lastResult: null, counted: false });
  nextRound(lobby);
}

/** Zieht einen Song, den keiner der Spieler schon liegen hat. Ist der Stapel leer, wird neu gemischt. */
function draw(lobby, players) {
  const taken = new Set(players.flatMap((m) => m.timeline.map((s) => `${s.artist}|${s.title}`)));
  const free = (s) => !taken.has(`${s.artist}|${s.title}`);
  if (!lobby.deck.some(free)) lobby.deck = shuffle(lobby.songs.filter((s) => s !== lobby.current));
  const index = lobby.deck.findLastIndex(free);
  return index < 0 ? null : lobby.deck.splice(index, 1)[0];
}

export function nextRound(lobby) {
  for (const m of lobby.members.values()) Object.assign(m, { answer: null, placed: null });
  let players = participants(lobby).filter((m) => m.lives > 0);
  if (isTurns(lobby) && players.length) {
    // Dran ist, wer am längsten nicht dran war; Getrennte werden übersprungen.
    const online = players.filter((m) => m.online);
    const turn = (online.length ? online : players).reduce((a, b) => (b.lastTurn < a.lastTurn ? b : a));
    turn.lastTurn = lobby.round + 1;
    lobby.turnId = turn.id;
    players = [turn];
  }
  const song = players.length ? draw(lobby, players) : null;
  if (song) Object.assign(lobby, { current: song, round: lobby.round + 1, phase: 'guessing' });
  else lobby.phase = 'over';
}

/** Ein Versuch pro Song, Titel und Interpret zählen getrennt. */
export function answer(lobby, member, title, artist) {
  member.answer = { title: matches(title, lobby.current.title), artist: matches(artist, lobby.current.artist) };
}

/** position = Index der Lücke: 0 ist ganz links, timeline.length ganz rechts. */
export function isCorrect(timeline, position, song) {
  const left = timeline[position - 1];
  const right = timeline[position];
  // <= statt <: Bei gleichem Jahr gelten beide Seiten als richtig.
  return (!left || left.year <= song.year) && (!right || song.year <= right.year);
}

/** Auf wen wird noch gewartet? Ausgeschiedene und getrennte Spieler halten die Runde nicht auf. */
export function everyonePlaced(lobby) {
  const active = [...lobby.members.values()].filter((m) => isActive(lobby, m));
  return active.some((m) => m.placed !== null) && active.every((m) => m.placed !== null || !m.online);
}

/** Löst die Runde auf. Wer nicht eingeordnet hat, verliert kein Leben. */
export function reveal(lobby) {
  const song = lobby.current;
  lobby.lastResult = null;
  for (const m of participants(lobby)) {
    m.result = null;
    if (!isActive(lobby, m) || m.placed === null) continue;
    const correct = isCorrect(m.timeline, m.placed, song);
    if (correct) m.timeline = m.timeline.toSpliced(m.placed, 0, { ...song, crown: crownFor(m.answer) });
    else m.lives--;
    m.result = { correct, song };
    lobby.lastResult = { correct };
  }
  const all = participants(lobby);
  const over = all.some(hasWon) || all.every((m) => m.lives === 0);
  lobby.phase = over ? 'over' : 'reveal';
  // Wer allein spielt, muss nicht extra auf "Nächster Song" tippen.
  if (!over && lobby.members.size === 1) nextRound(lobby);
}

export const hasWon = (member) => member.timeline.length >= CARDS_TO_WIN;

export const playsMusicHere = (lobby, id) =>
  lobby.settings.source !== 'none' && (lobby.settings.device === 'all' || lobby.hostId === id);

/** Was ein Mitglied sehen darf. Jahr, Titel und Interpret bleiben bis zum Raten bzw. Auflösen geheim. */
export function viewFor(lobby, id) {
  const me = lobby.members.get(id);
  const { phase, current, settings } = lobby;
  let song = null;
  if (phase === 'reveal' || phase === 'over') song = current;
  else if (phase === 'guessing') {
    if (me.answer) song = { title: current.title, artist: current.artist };
    // Ohne Musik dienen die Anfangsbuchstaben als Hinweis.
    else if (settings.source === 'none') song = { title: mask(current.title), artist: mask(current.artist) };
  }
  return {
    code: lobby.code, phase, round: lobby.round, settings, song,
    isHost: lobby.hostId === id, hostName: lobby.members.get(lobby.hostId).name,
    musicHere: playsMusicHere(lobby, id), cardsToWin: CARDS_TO_WIN,
    turn: isTurns(lobby) && phase !== 'waiting' ? {
      name: lobby.members.get(lobby.turnId)?.name ?? '', you: lobby.turnId === id, result: lobby.lastResult,
    } : null,
    me: {
      plays: me.plays, active: isActive(lobby, me), timeline: me.timeline, lives: me.lives, answer: me.answer, crown: crownFor(me.answer),
      placed: me.placed, result: me.result,
    },
    members: [...lobby.members.values()].map((m) => ({
      name: m.name, you: m.id === id, host: m.id === lobby.hostId, online: m.online, plays: m.plays, active: isActive(lobby, m),
      cards: m.timeline.length, lives: m.lives, placed: m.placed !== null, won: hasWon(m),
    })),
  };
}
