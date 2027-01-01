const $ = (id) => document.getElementById(id);
let me = null;
let deviceId = null;
let player = null;

async function api(path, method = 'GET', body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

const say = (text) => { $('message').textContent = text; };

/** Führt eine Aktion aus und zeigt Fehler im Meldungsfeld an. */
const run = (action) => async (event) => {
  try { await action(event); } catch (err) { say(err.message); }
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function render() {
  $('auth').hidden = Boolean(me);
  $('game').hidden = $('account').hidden = !me;
  if (!me) return;

  const { spotify, game } = me;
  $('stats').textContent = `${me.username} · ${me.wins} von ${me.games} Spielen gewonnen`;
  $('spotify-status').textContent = spotify.connected ? 'Spotify verbunden'
    : spotify.enabled ? 'Ohne Spotify spielst du nur mit Songtiteln.'
      : 'Demo-Modus: Spotify ist am Server nicht eingerichtet.';
  $('connect').hidden = !spotify.enabled || spotify.connected;
  $('disconnect').hidden = !spotify.connected;

  $('round').hidden = !game;
  $('start').hidden = game?.status === 'playing';
  if (!game) return;
  const playing = game.status === 'playing';
  $('score').textContent = `Karten: ${game.timeline.length} von ${game.cardsToWin} · Leben: ${game.lives}`;
  $('current').hidden = $('instruction').hidden = !playing;
  $('hint').textContent = game.hint ? `${game.hint.title} – ${game.hint.artist}` : '';
  $('play').hidden = !spotify.connected;
  $('play').disabled = !deviceId;

  const gap = (position) => {
    const button = el('button', 'gap', '+');
    const { timeline } = game;
    button.setAttribute('aria-label', position === 0 ? `Vor ${timeline[0].year}`
      : position === timeline.length ? `Nach ${timeline.at(-1).year}`
        : `Zwischen ${timeline[position - 1].year} und ${timeline[position].year}`);
    button.onclick = run(() => submitGuess(position));
    return button;
  };
  const nodes = playing ? [gap(0)] : [];
  game.timeline.forEach((song, i) => {
    const card = el('div', 'card', '');
    card.append(el('b', '', song.year), el('div', '', song.title), el('div', '', song.artist));
    nodes.push(card);
    if (playing) nodes.push(gap(i + 1));
  });
  $('timeline').replaceChildren(...nodes);
}

async function refresh() {
  try {
    me = await api('/me');
  } catch (err) {
    if (err.status !== 401) throw err;
    me = null;
  }
  render();
  if (me?.spotify.connected) loadPlayer();
}

async function submitGuess(position) {
  document.querySelectorAll('.gap').forEach((b) => { b.disabled = true; });
  player?.pause();
  try {
    const { correct, song, game } = await api('/game/guess', 'POST', { position });
    const end = { won: ' Gewonnen!', lost: ' Das Spiel ist vorbei.', playing: '' }[game.status];
    say(`${correct ? 'Richtig' : 'Falsch'}: ${song.title} von ${song.artist} ist aus ${song.year}.${end}`);
  } finally {
    await refresh();
  }
}

function loadPlayer() {
  if (player || document.getElementById('sdk')) return;
  window.onSpotifyWebPlaybackSDKReady = () => {
    player = new window.Spotify.Player({
      name: 'Musik-Zeitleiste',
      getOAuthToken: (cb) => api('/spotify/token').then((r) => cb(r.token), (err) => say(err.message)),
      volume: 0.5,
    });
    player.addListener('ready', ({ device_id }) => { deviceId = device_id; render(); });
    player.addListener('not_ready', () => { deviceId = null; render(); });
    player.addListener('account_error', () => say('Zum Abspielen ist Spotify Premium nötig.'));
    player.addListener('authentication_error', () => say('Bitte Spotify neu verbinden.'));
    player.addListener('initialization_error', () => say('Dieser Browser unterstützt den Spotify-Player nicht.'));
    player.connect();
  };
  const script = document.createElement('script');
  script.id = 'sdk';
  script.src = 'https://sdk.scdn.co/spotify-player.js';
  script.onerror = () => say('Der Spotify-Player konnte nicht geladen werden.');
  document.head.append(script);
}

$('auth').onsubmit = run(async (event) => {
  event.preventDefault();
  const { username, password } = Object.fromEntries(new FormData(event.target));
  await api(event.submitter?.value === 'register' ? '/register' : '/login', 'POST', { username, password });
  event.target.reset();
  say('');
  await refresh();
});
$('logout').onclick = run(async () => { await api('/logout', 'POST'); location.href = '/'; });
$('disconnect').onclick = run(async () => { await api('/spotify', 'DELETE'); location.href = '/'; });
$('start').onclick = run(async () => { await api('/game', 'POST'); say(''); await refresh(); });
$('play').onclick = run(async () => {
  await player.activateElement(); // nötig für die Autoplay-Regeln mancher Browser
  await api('/game/play', 'POST', { deviceId });
});

const result = new URLSearchParams(location.search).get('spotify');
if (result) {
  say({ verbunden: 'Spotify ist verbunden.', fehler: 'Die Verbindung mit Spotify hat nicht geklappt.' }[result]
    ?? 'Spotify ist am Server nicht eingerichtet.');
  history.replaceState(null, '', '/');
}
run(refresh)();
