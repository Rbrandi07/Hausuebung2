# Musik-Zeitleiste

Prototyp eines Musikspiels nach dem Prinzip von Hitster: Song anhören, in die Zeitleiste
einordnen. Wer Titel und Interpret errät, bekommt eine Krone, bei nur einem davon eine halbe.
Mit 10 Karten hast du gewonnen, nach 3 Fehlern ist Schluss.

## Starten

Benötigt Node.js ab 22.13.

```
npm install
npm start
```

Dann http://127.0.0.1:3000 öffnen. Ohne Spotify-Zugang läuft der Demo-Modus: Statt Musik
siehst du die Anfangsbuchstaben von Titel und Interpret.

## Spotify einrichten

1. Auf https://developer.spotify.com/dashboard eine App anlegen (Web API und Web Playback SDK).
2. Als Redirect URI genau `http://127.0.0.1:3000/api/spotify/callback` eintragen.
3. `.env.example` nach `.env` kopieren, Client ID und Client Secret eintragen, neu starten.
   Die `.env` nie committen.

Zum Abspielen ist Spotify Premium nötig. Solange die App im Development Mode ist, musst du
Mitspieler im Dashboard einzeln freischalten.

## Aufbau

| Datei | Aufgabe |
| --- | --- |
| `src/auth.js` | Registrierung, Anmeldung, Sessions (Passwörter mit scrypt gehasht) |
| `src/spotify.js` | OAuth-Anmeldung, Token-Erneuerung, Songsuche, Abspielen |
| `src/game.js` | Spielregeln |
| `src/answer.js` | Vergleich beim Raten, Kronen |
| `src/songs.js` | Songliste mit Jahreszahlen |
| `public/` | Oberfläche |
| `demo/` | Einzelne Seite ohne Server, zum Ausprobieren am Handy |

Tests: `npm test` (Spotify wird dabei durch einen lokalen Server ersetzt).

## Grenzen des Prototyps

- Nur Einzelspieler; laufende Spiele gehen beim Neustart verloren.
- Spotify-Tokens liegen unverschlüsselt in der lokalen SQLite-Datei.
- Vor einer Veröffentlichung fehlen HTTPS mit `Secure`-Cookies und ein Limit für Anmeldeversuche.
