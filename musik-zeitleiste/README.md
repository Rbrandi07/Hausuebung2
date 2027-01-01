# Musik-Zeitleiste

Prototyp eines Musikspiels nach dem Prinzip von Hitster: Song anhören, in die Zeitleiste
einordnen. Wer Titel und Interpret errät, bekommt eine Krone, bei nur einem davon eine halbe.
Mit 10 Karten hast du gewonnen, nach 3 Fehlern scheidest du aus.

Gespielt wird in Lobbys. Der Host wählt den Ablauf: Entweder ordnen alle gleichzeitig denselben
Song ein, oder es geht reihum und jeder bekommt in seinem Zug einen eigenen Song. Allein spielst du einfach in einer Lobby ohne Mitspieler.

## Starten

Benötigt Node.js ab 22.13.

```
npm install
npm start
```

Dann http://127.0.0.1:3000 öffnen. Ohne Musikquelle dienen die Anfangsbuchstaben als Hinweis.

Damit andere Geräte im WLAN mitspielen können, in der `.env` `HOST=0.0.0.0` und
`PUBLIC_URL=http://<IP des Rechners>:3000` setzen und diese Adresse öffnen.

### Ohne PC: GitHub Codespaces

1. https://codespaces.new/Rbrandi07/Hausuebung2/tree/claude/festive-ritchie-dsp834 öffnen und den Codespace erstellen.
2. Warten, bis der Server läuft, dann im Bereich "Ports" die Adresse bei Port 3000 öffnen.
3. Zum Mitspielen für andere dort die Sichtbarkeit (Port Visibility) auf "Public" stellen.

Nach dem Spielen den Codespace stoppen, damit er kein Kontingent verbraucht. Zugangsdaten für
Spotify und YouTube trägst du in den GitHub-Einstellungen als Codespaces-Secrets ein, mit
denselben Namen wie in `.env.example`.

## Musik einrichten

`.env.example` nach `.env` kopieren, Zugangsdaten eintragen, neu starten. Die `.env` nie committen.

**Spotify**

1. Auf https://developer.spotify.com/dashboard eine App anlegen (Web API und Web Playback SDK).
2. Als Redirect URI `PUBLIC_URL` + `/api/spotify/callback` eintragen,
   am eigenen Rechner also `http://127.0.0.1:3000/api/spotify/callback`.
3. Client ID und Client Secret in die `.env` eintragen.

Jedes Gerät, das Musik abspielt, braucht ein eigenes Konto mit Spotify Premium. Im Development
Mode müssen diese Konten im Dashboard freigeschaltet sein. Außer für `127.0.0.1` verlangt
Spotify HTTPS. Im WLAN ohne HTTPS geht Spotify daher nur auf dem Rechner, auf dem der Server
läuft: `PUBLIC_URL` auf `http://127.0.0.1:3000` lassen, dort als Host spielen und
"Auf einem Gerät" wählen. Die anderen öffnen `http://<IP des Rechners>:3000`.

**YouTube**

1. Auf https://console.cloud.google.com ein Projekt anlegen und die "YouTube Data API v3" aktivieren.
2. Einen API-Key erstellen, auf diese API einschränken und als `YOUTUBE_API_KEY` eintragen.

YouTube Music selbst hat keine offizielle API, deshalb läuft die Musik über den normalen
YouTube-Player. Der muss laut YouTube sichtbar bleiben und verrät den Song. Am besten nimmst du
ein Gerät, das nur Musik spielt und nicht mitspielt. Suchen sind pro Tag begrenzt,
Ergebnisse werden deshalb 30 Tage gemerkt.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `src/auth.js` | Registrierung, Anmeldung, Sessions (Passwörter mit scrypt gehasht) |
| `src/lobbies.js` | Lobbys, Host-Rechte, Live-Updates (Server-Sent Events) |
| `src/game.js` | Spielregeln und was jeder Spieler sehen darf |
| `src/answer.js` | Vergleich beim Raten, Kronen |
| `src/spotify.js` | OAuth-Anmeldung, Token-Erneuerung, Songsuche, Abspielen |
| `src/youtube.js` | Videosuche |
| `src/songs.js` | Songliste mit Jahreszahlen |
| `public/` | Oberfläche |
| `demo/` | Einzelne Seite ohne Server, zum Ausprobieren am Handy |

Tests: `npm test` (Spotify und YouTube werden dabei durch einen lokalen Server ersetzt).

## Grenzen des Prototyps

- Lobbys liegen nur im Speicher und gehen beim Neustart verloren.
- "Auf jedem Gerät" ist nicht synchronisiert: Jeder startet den Song selbst.
- Spotify-Tokens liegen unverschlüsselt in der lokalen SQLite-Datei.
- Vor einer Veröffentlichung fehlt ein Limit für Anmeldeversuche.
