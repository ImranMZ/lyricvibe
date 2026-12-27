/** Inject the MAIN-world MediaSession bridge (idempotent: the bridge guards itself). */
export async function injectBridge(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    files: ['bridge.js'],
  });
}

/** Inject the ISOLATED-world overlay content script (re-injection replaces any previous instance). */
export async function injectOverlay(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['overlay.js'],
  });
}

/** Send a message to the overlay in a tab; resolves quietly when no receiver exists. */
export async function sendToTab(tabId: number, msg: unknown): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // overlay not loaded yet or tab navigated
  }
}
