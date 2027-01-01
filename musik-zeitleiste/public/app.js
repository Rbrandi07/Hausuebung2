const $ = (id) => document.getElementById(id);
const SHAPE = 'M3 18 1.5 7.5 7.5 11 12 4l4.5 7 6-3.5L21 18zM3.5 19.5h17V22h-17z';
const CROWN = {
  full: `<svg class="crown" viewBox="0 0 24 24" role="img" aria-label="Ganze Krone"><path d="${SHAPE}"/></svg>`,
  half: `<svg class="crown" viewBox="0 0 24 24" role="img" aria-label="Halbe Krone"><path class="rest" d="${SHAPE}"/><path clip-path="url(#half)" d="${SHAPE}"/><path class="slash" d="M21.5 2 3.5 23"/></svg>`,
};
const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let me = null;
let message = '';
let lastKey = null;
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

const say = (text) => { $('notice').textContent = text; };

/** Führt eine Aktion aus und zeigt Fehler im Meldungsfeld an. */
const run = (action) => async (event) => {
  try { await action(event); } catch (err) { say(err.message); }
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const keyOf = (song) => `${song.artist}|${song.title}`;

function move(node, frames, duration, delay = 0) {
  if (!node || calm.matches) return null;
  return node.animate(frames, { duration, delay, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
}
const pop = (node, delay) => move(node, [{ transform: 'translateY(-14px) scale(0) rotate(-25deg)' },
  { transform: 'scale(1.35) rotate(8deg)', offset: .6 }, { transform: 'none' }], 500, delay);

function render() {
  $('auth').hidden = Boolean(me);
  $('game').hidden = $('account').hidden = !me;
  if (!me) return;

  const { spotify, game } = me;
  $('stats').textContent = `${me.username} · ${me.wins} von ${me.games} gewonnen`;
  $('spotify-status').textContent = spotify.connected ? 'Spotify verbunden'
    : spotify.enabled ? 'Ohne Spotify siehst du nur Anfangsbuchstaben.'
      : 'Demo-Modus: Spotify ist am Server nicht eingerichtet.';
  $('connect').hidden = !spotify.enabled || spotify.connected;
  $('disconnect').hidden = !spotify.connected;

  const playing = game?.status === 'playing';
  document.body.classList.toggle('over', !playing);
  $('again').hidden = playing;
  $('form').hidden = !playing;
  $('play').hidden = !playing || !spotify.connected;
  $('play').disabled = !deviceId;
  $('title').textContent = !game ? 'Bereit?' : playing ? game.song?.title ?? 'Welcher Song ist das?'
    : game.status === 'won' ? 'Gewonnen!' : 'Spiel vorbei';
  if (game?.crown) $('title').insertAdjacentHTML('beforeend', CROWN[game.crown]);
  const timeline = game?.timeline ?? [];
  const sum = timeline.reduce((n, s) => n + ({ full: 1, half: 0.5 }[s.crown] ?? 0), 0);
  const crowns = `${sum.toLocaleString('de')} ${sum === 1 ? 'Krone' : 'Kronen'}`;
  $('artist').textContent = !game ? 'Ordne Songs nach ihrem Erscheinungsjahr.'
    : playing ? game.song?.artist ?? 'Hör zu und rate.' : `Du hast ${crowns} gesammelt.`;
  for (const id of ['guess-title', 'guess-artist', 'check']) $(id).disabled = Boolean(game?.answer);
  $('message').textContent = message || (playing ? 'Errate Titel und Interpret für eine Krone oder tippe gleich auf ein Plus in der Zeitleiste.' : '');
  $('score').textContent = game ? `${timeline.length} von ${game.cardsToWin} Karten · ${game.lives} Leben · ${crowns}` : '';

  const gap = (position) => {
    const li = el('li', 'gap');
    const button = el('button');
    button.innerHTML = PLUS;
    button.setAttribute('aria-label', position === 0 ? `Vor ${timeline[0].year} einordnen`
      : position === timeline.length ? `Nach ${timeline.at(-1).year} einordnen`
        : `Zwischen ${timeline[position - 1].year} und ${timeline[position].year} einordnen`);
    button.onclick = run(() => submitGuess(position));
    li.append(button);
    return li;
  };
  const nodes = playing ? [gap(0)] : [];
  timeline.forEach((song, i) => {
    const key = keyOf(song);
    const card = el('li', key === lastKey ? 'card new' : 'card');
    card.dataset.key = key;
    const text = el('div');
    text.append(el('strong', '', song.title), el('span', '', song.artist));
    card.append(el('b', '', song.year), text);
    if (song.crown) card.insertAdjacentHTML('beforeend', CROWN[song.crown]);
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

async function submitAnswer() {
  me.game = await api('/game/answer', 'POST', { title: $('guess-title').value, artist: $('guess-artist').value });
  $('form').reset();
  const { title, artist } = me.game.answer;
  message = title && artist ? 'Beides erraten! Ordne den Song richtig ein, dann behält er die Krone.'
    : title ? 'Der Titel stimmt, der Interpret nicht. Das gibt eine halbe Krone, wenn du richtig einordnest.'
      : artist ? 'Der Interpret stimmt, der Titel nicht. Das gibt eine halbe Krone, wenn du richtig einordnest.'
        : 'Leider beides nicht erraten. Einordnen kannst du den Song trotzdem.';
  render();
  if (me.game.crown) pop($('title').querySelector('.crown'));
  else move($('song'), [0, -8, 8, -4, 0].map((x) => ({ transform: `translateX(${x}px)` })), 300);
}

async function submitGuess(position) {
  document.querySelectorAll('.gap button').forEach((b) => { b.disabled = true; });
  player?.pause();
  let result;
  try {
    result = await api('/game/guess', 'POST', { position });
  } catch (err) {
    await refresh();
    throw err;
  }
  const { correct, song, game } = result;
  const from = $('song').getBoundingClientRect();
  const before = new Map([...document.querySelectorAll('.card')].map((c) => [c.dataset.key, c.getBoundingClientRect().top]));
  const ghost = $('song').cloneNode(true);
  message = `${correct ? 'Richtig!' : 'Leider falsch.'} „${song.title}“ von ${song.artist} ist aus ${song.year}.`;
  lastKey = correct ? keyOf(song) : null;
  me.game = game;
  if (game.status !== 'playing') {
    me.games++;
    if (game.status === 'won') me.wins++;
  }
  $('form').reset();
  render();
  animateGuess(correct, from, before, ghost);
}

function animateGuess(correct, from, before, ghost) {
  // Die Nachbarkarten rücken auseinander, die neue Karte gleitet von oben in die Lücke.
  document.querySelectorAll('.card').forEach(card => {
    const to = card.getBoundingClientRect(), old = before.get(card.dataset.key);
    if (old !== undefined) {
      if (old !== to.top) move(card, [{ transform: `translateY(${old - to.top}px)` }, { transform: 'none' }], 550);
      return;
    }
    card.classList.add('fly');
    const shadow = '0 14px 34px rgb(0 0 0/.28)';
    const a = move(card, [
      { transform: `translateY(${from.top - to.top}px) scale(1.03)`, boxShadow: shadow, opacity: .4 },
      { transform: 'translateY(-10px) scale(1.03)', boxShadow: shadow, opacity: 1, offset: .75 },
      { transform: 'none', boxShadow: '0 0 0 rgb(0 0 0/0)' }], 800);
    if (a) a.onfinish = () => card.classList.remove('fly'); else card.classList.remove('fly');
    pop(card.querySelector('.crown'), 700);
  });
  if (!correct && !calm.matches) {
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach(n => { n.className = n.id; n.removeAttribute('id'); });
    ghost.className = 'ghost';
    ghost.setAttribute('aria-hidden', 'true');
    $('song').parentNode.append(ghost);
    const a = move(ghost, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-60px)', opacity: 0 }], 300);
    a.onfinish = a.oncancel = () => ghost.remove();
  }
  move($('song'), [{ transform: 'translateX(60px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 400, 200);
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
$('again').onclick = run(async () => {
  me.game = await api('/game', 'POST');
  message = '';
  lastKey = null;
  say('');
  render();
});
$('form').onsubmit = run(async (event) => {
  event.preventDefault();
  document.activeElement?.blur();
  await submitAnswer();
});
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
