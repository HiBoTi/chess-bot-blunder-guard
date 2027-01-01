import { isComputerGamePath } from './paths.js';

let creating;

async function ensureEngine() {
  const url = chrome.runtime.getURL('engine.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (contexts.length) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({ url: 'engine.html', reasons: ['WORKERS'],
      justification: 'Run the local chess engine in a dedicated worker.' }).finally(() => { creating = null; });
  }
  await creating;
}

function computerPage(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ['chess.com', 'www.chess.com'].includes(u.hostname) &&
      isComputerGamePath(u.pathname);
  } catch { return false; }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'background' || !sender.tab || sender.frameId !== 0) return;
  const key = `${sender.tab.id}:${sender.documentId || 'main'}`;
  if (message.action === 'stop') {
    chrome.runtime.sendMessage({ target: 'engine', action: 'stop', key }).catch(() => {});
    reply({ ok: true });
    return;
  }
  if (message.action === 'pause') {
    chrome.runtime.sendMessage({ target: 'engine', action: 'pause', key, revision: message.revision }).catch(() => {});
    reply({ ok: true });
    return;
  }
  if (message.action !== 'analyze' || !computerPage(sender.tab.url || sender.url)) {
    reply({ ok: false, error: 'Chỉ hỗ trợ ván đấu với máy.' });
    return;
  }
  (async () => {
    await ensureEngine();
    return chrome.runtime.sendMessage({ target: 'engine', action: 'analyze', key,
      revision: message.revision, fen: message.fen, moves: message.moves || [], priority: message.priority });
  })().then(reply, error => reply({ ok: false, error: String(error.message || error) }));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  chrome.runtime.sendMessage({ target: 'engine', action: 'stopTab', tabId }).catch(() => {});
});
