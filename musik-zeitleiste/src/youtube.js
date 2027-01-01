const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // YouTube erlaubt höchstens 30 Tage Zwischenspeicherung

const fail = (message, status = 502) => Object.assign(new Error(message), { status });

/**
 * YouTube Music hat keine offizielle API. Gesucht wird deshalb mit der YouTube Data API,
 * abgespielt mit dem offiziellen YouTube-Player im Browser.
 */
export function setupYoutube(db, { apiKey, apiUrl = 'https://www.googleapis.com/youtube/v3' }) {
  async function findVideo(song) {
    const key = `${song.artist}|${song.title}`;
    // Eine Suche ist teuer (Tageslimit der API), daher merken wir uns das Ergebnis.
    const cached = db.prepare('SELECT video_id FROM youtube_videos WHERE song = ? AND fetched_at > ?').get(key, Date.now() - MAX_AGE_MS);
    if (cached) return cached.video_id;

    const query = new URLSearchParams({
      part: 'id', type: 'video', videoEmbeddable: 'true', videoCategoryId: '10', maxResults: '1', q: `${song.artist} ${song.title}`,
    });
    let res;
    try {
      res = await fetch(`${apiUrl}/search?${query}`, { headers: { 'X-Goog-Api-Key': apiKey }, signal: AbortSignal.timeout(10_000) });
    } catch {
      throw fail('YouTube ist nicht erreichbar');
    }
    if (res.status === 403 || res.status === 429) throw fail('YouTube lehnt ab: Tageslimit erreicht oder API-Key nicht freigeschaltet');
    if (!res.ok) throw fail(`YouTube-Fehler (${res.status})`);
    const videoId = (await res.json()).items?.[0]?.id?.videoId;
    if (!videoId) throw fail('Song wurde auf YouTube nicht gefunden', 404);
    db.prepare('INSERT OR REPLACE INTO youtube_videos VALUES (?, ?, ?)').run(key, videoId, Date.now());
    return videoId;
  }
  return { enabled: Boolean(apiKey), findVideo };
}
