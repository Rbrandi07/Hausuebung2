import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE = 'sid';
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(key, await scryptAsync(password, salt, 64));
}

function readToken(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)sid=([^;]+)/)?.[1];
}

export function setupAuth(app, db, { secureCookies }) {
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/' };

  function startSession(res, userId) {
    const token = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), userId, Date.now() + SESSION_MS);
    res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
  }

  app.post('/api/register', async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || !/^[\p{L}\p{N}_-]{3,20}$/u.test(username)) {
      return res.status(400).json({ error: 'Benutzername: 3 bis 20 Buchstaben, Ziffern, _ oder -' });
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
      return res.status(400).json({ error: 'Passwort: mindestens 8 Zeichen' });
    }
    const hash = await hashPassword(password);
    const result = db.prepare('INSERT OR IGNORE INTO users (username, password_hash) VALUES (?, ?)').run(username, hash);
    if (result.changes === 0) return res.status(409).json({ error: 'Benutzername ist schon vergeben' });
    startSession(res, result.lastInsertRowid);
    res.status(201).json({ username });
  });

  app.post('/api/login', async (req, res) => {
    const { username, password } = req.body ?? {};
    const user = typeof username === 'string' && typeof password === 'string'
      ? db.prepare('SELECT * FROM users WHERE username = ?').get(username) : null;
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return res.status(401).json({ error: 'Benutzername oder Passwort falsch' });
    }
    startSession(res, user.id);
    res.json({ username: user.username });
  });

  app.post('/api/logout', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(readToken(req) ?? ''));
    res.clearCookie(COOKIE, cookieOptions).status(204).end();
  });

  return function requireUser(req, res, next) {
    const session = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?')
      .get(sha256(readToken(req) ?? ''), Date.now());
    if (!session) return res.status(401).json({ error: 'Bitte zuerst anmelden' });
    req.session = session;
    req.user = db.prepare('SELECT id, username, games, wins FROM users WHERE id = ?').get(session.user_id);
    next();
  };
}
