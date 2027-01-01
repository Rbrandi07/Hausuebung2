import { crownFor, matches } from './answer.js';

export const START_LIVES = 3;
export const CARDS_TO_WIN = 10;

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newGame(songs) {
  const deck = shuffle(songs);
  return { timeline: [deck.pop()], current: deck.pop(), answer: null, deck, lives: START_LIVES, status: 'playing' };
}

/** Ein Versuch pro Song, Titel und Interpret zählen getrennt. */
export function answer(game, title, artist) {
  game.answer = { title: matches(title, game.current.title), artist: matches(artist, game.current.artist) };
}

/** position = Index der Lücke: 0 ist ganz links, timeline.length ganz rechts. */
export function guess(game, position) {
  const { timeline, current } = game;
  const left = timeline[position - 1];
  const right = timeline[position];
  // <= statt <: Bei gleichem Jahr gelten beide Seiten als richtig.
  const correct = (!left || left.year <= current.year) && (!right || current.year <= right.year);

  if (correct) timeline.splice(position, 0, { ...current, crown: crownFor(game.answer) });
  else game.lives--;

  if (timeline.length >= CARDS_TO_WIN) game.status = 'won';
  else if (game.lives === 0 || game.deck.length === 0) game.status = 'lost';
  game.answer = null;
  game.current = game.status === 'playing' ? game.deck.pop() : null;
  return { correct, song: current };
}
