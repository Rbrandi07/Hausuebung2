const $ = (id) => document.getElementById(id);
const SHAPE = 'M3 18 1.5 7.5 7.5 11 12 4l4.5 7 6-3.5L21 18zM3.5 19.5h17V22h-17z';
const CROWN = {
  full: `<svg class="crown" viewBox="0 0 24 24" role="img" aria-label="Ganze Krone"><path d="${SHAPE}"/></svg>`,
  half: `<svg class="crown" viewBox="0 0 24 24" role="img" aria-label="Halbe Krone"><path class="rest" d="${SHAPE}"/><path clip-path="url(#half)" d="${SHAPE}"/><path class="slash" d="M21.5 2 3.5 23"/></svg>`,
};
const PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const INTRO = 'Errate Titel und Interpret für eine Krone oder tippe gleich auf ein Plus in der Zeitleiste.';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let me = null; // Konto
let lobby = null; // letzter Stand der Lobby vom Server
let stream = null;
let spotifyPlayer = null;
let deviceId = null;
let youtube = null; // Promise auf den YouTube-Player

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

function renderAccount() {
  $('account').hidden = !me;
  $('auth').hidden = Boolean(me);
  if (me) $('stats').textContent = `${me.username} · ${me.wins} von ${me.games} gewonnen`;
}

function memberList(node, label) {
  node.replaceChildren(...lobby.members.map((m) => {
    const li = el('li', `${m.online ? '' : 'off'} ${lobby.phase === 'guessing' && (lobby.turn ? m.active : m.placed) ? 'done' : ''}`, label(m));
    return li;
  }));
}

function renderLobby() {
  const { settings, isHost } = lobby;
  $('lobby-code').textContent = lobby.code;
  memberList($('lobby-members'), (m) => m.name + (m.host ? ' (Host)' : ''));

  const form = $('settings');
  form.mode.value = settings.mode;
  form.source.value = settings.source;
  form.device.value = settings.device;
  form.screen.checked = !settings.hostPlays;
  for (const input of form.querySelectorAll('input')) {
    input.disabled = !isHost || (input.name === 'source' && input.value !== 'none' && !me[input.value].enabled);
  }
  form.querySelectorAll('small').forEach((n) => { n.textContent = me[n.dataset.for].enabled ? '' : '(am Server nicht eingerichtet)'; });
  $('device-choice').hidden = settings.source === 'none';
  $('screen-choice').hidden = settings.device === 'all';
  $('source-note').textContent = settings.source === 'youtube'
    ? settings.device === 'all' ? 'Das Video zeigt allen, welcher Song läuft. Zum Erraten besser ein Gerät nehmen, das nur Musik spielt.'
      : settings.hostPlays ? 'Das Video zeigt dem Host, welcher Song läuft. Fairer ist es, wenn das Gerät nicht mitspielt.' : ''
    : settings.source === 'spotify'
      ? settings.device === 'all' ? 'Alle müssen Spotify Premium haben und sich verbinden.' : 'Nur der Host braucht Spotify Premium.'
      : '';
  $('spotify').hidden = settings.source !== 'spotify' || !lobby.musicHere;
  $('spotify-status').textContent = me.spotify.connected ? 'Spotify verbunden' : 'Spotify ist noch nicht verbunden';
  $('connect').hidden = me.spotify.connected;
  $('disconnect').hidden = !me.spotify.connected;
  $('start').hidden = !isHost;
  $('wait').textContent = isHost ? '' : `${lobby.hostName} startet das Spiel.`;
}

function resultMessage({ me: player, turn, song: current }) {
  if (turn && !turn.you && current) {
    const what = !turn.result ? 'hat nicht eingeordnet' : turn.result.correct ? 'lag richtig' : 'lag falsch';
    return `${turn.name} ${what}. „${current.title}“ von ${current.artist} ist aus ${current.year}.`;
  }
  if (!player.result) return player.plays && player.lives > 0 ? 'Du hast diesen Song nicht eingeordnet.' : '';
  const { correct, song } = player.result;
  return `${correct ? 'Richtig!' : 'Leider falsch.'} „${song.title}“ von ${song.artist} ist aus ${song.year}.`;
}

function messageText() {
  const { phase, me: player, members, turn } = lobby;
  if (phase !== 'guessing') return resultMessage(lobby);
  if (!player.plays) return 'Dieses Gerät spielt die Musik. Die anderen raten.';
  if (player.lives === 0) return 'Du bist ausgeschieden und kannst zuschauen.';
  if (turn && !turn.you) return `${turn.name} ist dran.`;
  if (player.placed !== null) {
    const waiting = members.filter((m) => m.active && m.online && !m.placed).map((m) => m.name);
    return `Eingeordnet. Es fehlt noch: ${waiting.join(', ')}.`;
  }
  if (player.answer) {
    const { title, artist } = player.answer;
    return title && artist ? 'Beides erraten! Ordne den Song richtig ein, dann behält er die Krone.'
      : title ? 'Der Titel stimmt, der Interpret nicht. Das gibt eine halbe Krone, wenn du richtig einordnest.'
        : artist ? 'Der Interpret stimmt, der Titel nicht. Das gibt eine halbe Krone, wenn du richtig einordnest.'
          : 'Leider beides nicht erraten. Einordnen kannst du den Song trotzdem.';
  }
  return members.length === 1 && player.result ? resultMessage(lobby) : (turn && members.length > 1 ? 'Du bist dran! ' : '') + INTRO;
}

function overTitle() {
  if (lobby.me.timeline.length >= lobby.cardsToWin) return 'Gewonnen!';
  const winners = lobby.members.filter((m) => m.won).map((m) => m.name);
  return winners.length ? `${winners.join(' und ')} ${winners.length > 1 ? 'haben' : 'hat'} gewonnen` : 'Spiel vorbei';
}

function renderGame() {
  const { phase, song, settings, isHost, me: player } = lobby;
  const guessing = phase === 'guessing';
  const canPlace = guessing && player.active && player.placed === null;
  const over = phase === 'over';
  document.body.classList.toggle('over', !canPlace);

  const sum = player.timeline.reduce((n, s) => n + ({ full: 1, half: 0.5 }[s.crown] ?? 0), 0);
  const crowns = `${sum.toLocaleString('de')} ${sum === 1 ? 'Krone' : 'Kronen'}`;
  $('title').textContent = over ? overTitle() : song?.title ?? 'Welcher Song ist das?';
  if (!over && player.crown) $('title').insertAdjacentHTML('beforeend', CROWN[player.crown]);
  $('artist').textContent = over ? (player.plays ? `Du hast ${crowns} gesammelt.` : '')
    : song ? `${song.artist}${song.year ? `, ${song.year}` : ''}` : 'Hör zu und rate.';
  $('message').textContent = messageText();
  $('score').textContent = player.plays ? `${player.timeline.length} von ${lobby.cardsToWin} Karten · ${player.lives} Leben · ${crowns}` : '';

  $('form').hidden = !canPlace;
  for (const id of ['guess-title', 'guess-artist', 'check']) $(id).disabled = Boolean(player.answer);
  // YouTube wird direkt im Video gestartet: So verlangen es iPhones.
  $('play').hidden = over || !lobby.musicHere || settings.source !== 'spotify';
  $('play').disabled = !deviceId;
  $('video').hidden = over || !lobby.musicHere || settings.source !== 'youtube';

  $('next').hidden = !isHost || phase !== 'reveal';
  $('reveal').hidden = !isHost || !guessing || lobby.members.length === 1 || canPlace;
  $('reveal').textContent = lobby.turn ? 'Überspringen' : 'Jetzt auflösen';
  $('again').hidden = $('reset').hidden = !isHost || !over;
  $('host-actions').hidden = [...$('host-actions').children].every((b) => b.hidden);

  $('members').hidden = lobby.members.length === 1;
  memberList($('members'), (m) => (m.plays ? `${m.name}: ${m.cards} ${m.cards === 1 ? 'Karte' : 'Karten'}, ${m.lives} Leben` : `${m.name} (nur Musik)`));
  renderTimeline(player, canPlace);
}

/** Baut die Karten nur neu, wenn sich etwas geändert hat, damit laufende Animationen nicht abbrechen. */
function renderTimeline({ timeline, result, placed }, canPlace) {
  const lastKey = result?.correct ? keyOf(result.song) : null;
  const signature = JSON.stringify([timeline, lastKey, canPlace, lobby.round, placed]);
  if ($('timeline').dataset.signature === signature) return;
  $('timeline').dataset.signature = signature;
  const { round } = lobby;
  const gap = (position) => {
    const li = el('li', 'gap');
    const button = el('button');
    button.innerHTML = PLUS;
    button.setAttribute('aria-label', position === 0 ? `Vor ${timeline[0].year} einordnen`
      : position === timeline.length ? `Nach ${timeline.at(-1).year} einordnen`
        : `Zwischen ${timeline[position - 1].year} und ${timeline[position].year} einordnen`);
    button.onclick = run(() => api('/lobby/place', 'POST', { position, round }));
    li.append(button);
    return li;
  };
  const nodes = canPlace ? [gap(0)] : [];
  timeline.forEach((song, i) => {
    const key = keyOf(song);
    const card = el('li', key === lastKey ? 'card new' : 'card');
    card.dataset.key = key;
    const text = el('div');
    text.append(el('strong', '', song.title), el('span', '', song.artist));
    card.append(el('b', '', song.year), text);
    if (song.crown) card.insertAdjacentHTML('beforeend', CROWN[song.crown]);
    nodes.push(card);
    if (canPlace) nodes.push(gap(i + 1));
  });
  $('timeline').replaceChildren(...nodes);
}

function render() {
  renderAccount();
  const playing = Boolean(lobby) && lobby.phase !== 'waiting';
  $('home').hidden = !me || Boolean(lobby);
  $('lobby').hidden = !me || !lobby || playing;
  $('game').hidden = !me || !playing;
  if (!me || !lobby) return;
  if (playing) renderGame(); else renderLobby();
}

/** Übernimmt einen neuen Stand vom Server und animiert, was sich geändert hat. */
function update(next) {
  const old = lobby;
  const sameGame = old && next && old.code === next.code && old.phase === 'guessing' && next.phase !== 'waiting';
  const from = $('song').getBoundingClientRect();
  const before = new Map([...document.querySelectorAll('.card')].map((c) => [c.dataset.key, c.getBoundingClientRect().top]));
  const ghost = $('song').cloneNode(true);
  lobby = next;
  const newRound = Boolean(next) && next.phase === 'guessing' && next.round !== old?.round;
  if (newRound) $('form').reset();
  render();

  if (sameGame) {
    if (next.me.timeline.length > old.me.timeline.length) animateGuess(true, from, before, ghost);
    else if (next.me.lives < old.me.lives) animateGuess(false, from, before, ghost);
    else if (!old.me.answer && next.me.answer && !newRound) {
      if (next.me.crown) pop($('title').querySelector('.crown'));
      else move($('song'), [0, -8, 8, -4, 0].map((x) => ({ transform: `translateX(${x}px)` })), 300);
    }
  }
  if (next?.phase === 'over' && old?.phase !== 'over') refreshMe().catch((err) => say(err.message));
  updateMusic(newRound);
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

function updateMusic(newRound) {
  const active = lobby && ['guessing', 'reveal'].includes(lobby.phase) && lobby.musicHere ? lobby.settings.source : null;
  if (active === 'spotify') loadSpotify();
  if (newRound || active !== 'spotify') spotifyPlayer?.pause();
  if (active !== 'youtube') youtube?.then((p) => p.stopVideo());
  else if (newRound || !youtube) run(cueVideo)();
}

function loadScript(src, onerror) {
  const script = document.createElement('script');
  script.src = src;
  script.onerror = onerror;
  document.head.append(script);
}

function loadSpotify() {
  if (window.onSpotifyWebPlaybackSDKReady) return;
  window.onSpotifyWebPlaybackSDKReady = () => {
    spotifyPlayer = new window.Spotify.Player({
      name: 'Musik-Zeitleiste',
      getOAuthToken: (cb) => api('/spotify/token').then((r) => cb(r.token), (err) => say(err.message)),
      volume: 0.5,
    });
    spotifyPlayer.addListener('ready', ({ device_id }) => { deviceId = device_id; render(); });
    spotifyPlayer.addListener('not_ready', () => { deviceId = null; render(); });
    spotifyPlayer.addListener('account_error', () => say('Zum Abspielen ist Spotify Premium nötig.'));
    spotifyPlayer.addListener('authentication_error', () => say('Bitte Spotify neu verbinden.'));
    spotifyPlayer.addListener('initialization_error', () => say('Dieser Browser unterstützt den Spotify-Player nicht.'));
    spotifyPlayer.connect();
  };
  loadScript('https://sdk.scdn.co/spotify-player.js', () => say('Der Spotify-Player konnte nicht geladen werden.'));
}

function loadYoutube() {
  youtube ??= new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => {
      const player = new window.YT.Player('youtube-player', {
        playerVars: { playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: () => resolve(player),
          onError: () => say('Dieses Video lässt sich hier nicht abspielen.'),
        },
      });
    };
    loadScript('https://www.youtube.com/iframe_api', () => say('Der YouTube-Player konnte nicht geladen werden.'));
  });
  return youtube;
}

async function cueVideo() {
  const { round, code } = lobby;
  const playerReady = loadYoutube();
  const { videoId } = await api('/lobby/play', 'POST', {});
  const player = await playerReady;
  if (lobby?.code === code && lobby.round === round) player.cueVideoById(videoId);
}

async function refreshMe() {
  try {
    me = await api('/me');
  } catch (err) {
    if (err.status !== 401) throw err;
    me = null;
  }
  if (me && !stream) {
    stream = new EventSource('/api/events'); // verbindet sich nach Unterbrechungen selbst neu
    stream.onmessage = (event) => update(JSON.parse(event.data));
  }
  render();
}

$('auth').onsubmit = run(async (event) => {
  event.preventDefault();
  const { username, password } = Object.fromEntries(new FormData(event.target));
  await api(event.submitter?.value === 'register' ? '/register' : '/login', 'POST', { username, password });
  event.target.reset();
  say('');
  await refreshMe();
});
$('logout').onclick = run(async () => {
  await api('/lobby/leave', 'POST');
  await api('/logout', 'POST');
  location.href = '/';
});
$('disconnect').onclick = run(async () => { await api('/spotify', 'DELETE'); await refreshMe(); });

const post = (path, body) => run(async () => { say(''); await api(path, 'POST', body); });
$('create').onclick = post('/lobby');
$('join').onsubmit = run(async (event) => {
  event.preventDefault();
  say('');
  await api('/lobby/join', 'POST', { code: $('code').value });
  $('code').value = '';
});
$('start').onclick = $('again').onclick = post('/lobby/start');
$('reset').onclick = post('/lobby/reset');
$('next').onclick = post('/lobby/next');
$('reveal').onclick = post('/lobby/reveal');
$('leave').onclick = $('quit').onclick = post('/lobby/leave');
$('settings').onchange = run(async () => {
  const form = $('settings');
  try {
    await api('/lobby/settings', 'POST', { mode: form.mode.value, source: form.source.value, device: form.device.value, hostPlays: !form.screen.checked });
  } catch (err) {
    render(); // zeigt wieder die gültigen Einstellungen
    throw err;
  }
});
$('share').onclick = run(async () => {
  const url = `${location.origin}/?lobby=${lobby.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Musik-Zeitleiste', url });
    else {
      await navigator.clipboard.writeText(url);
      say('Link kopiert.');
    }
  } catch (err) {
    if (err.name !== 'AbortError') say(`Link zum Weitergeben: ${url}`);
  }
});
$('form').onsubmit = run(async (event) => {
  event.preventDefault();
  document.activeElement?.blur();
  await api('/lobby/answer', 'POST', { title: $('guess-title').value, artist: $('guess-artist').value });
});
$('play').onclick = run(async () => {
  await spotifyPlayer.activateElement(); // nötig für die Autoplay-Regeln mancher Browser
  await api('/lobby/play', 'POST', { deviceId });
});

const params = new URLSearchParams(location.search);
if (params.has('spotify')) {
  say({ verbunden: 'Spotify ist verbunden.', fehler: 'Die Verbindung mit Spotify hat nicht geklappt.' }[params.get('spotify')]
    ?? 'Spotify ist am Server nicht eingerichtet.');
}
$('code').value = params.get('lobby') ?? '';
history.replaceState(null, '', '/');
run(refreshMe)();
