// Chess.com uses /play/computer/... during bot games and may switch to
// /game/computer/<id> when the game is over.
export function isComputerGamePath(pathname) {
  return /^\/(?:game\/computer(?:\/\d+)?|play\/computer(?:\/[a-z0-9_-]+)*)\/?$/i.test(pathname);
}
