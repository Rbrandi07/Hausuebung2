/** Nur die Anfangsbuchstaben bleiben stehen: "Take On Me" wird zu "T••• O• M•". */
export const mask = (text) => text.replace(/\p{L}/gu, (c, at) => (/[\p{L}']/u.test(text[at - 1] ?? '') ? '•' : c));

const plain = (text) => text.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

/** Levenshtein-Distanz: Anzahl der nötigen Einfügungen, Löschungen und Ersetzungen. */
function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    }
    row = next;
  }
  return row[b.length];
}

/** Kleine Tippfehler sind erlaubt; Klammern und ein "The" am Anfang dürfen fehlen. */
export function matches(input, text) {
  const a = plain(input);
  return [text, text.replace(/\(.*?\)/g, ''), text.replace(/^The /, '')].map(plain)
    .some((t) => distance(a, t) <= Math.floor(t.length / 5));
}

/** Beides erraten: ganze Krone, nur eines: halbe Krone. */
export function crownFor(answer) {
  if (!answer) return null;
  if (answer.title && answer.artist) return 'full';
  return answer.title || answer.artist ? 'half' : null;
}
