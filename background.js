importScripts('cookie_cleaner.js', 'absence_background.js');

const openSidePanels = new Map();

chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'mesh-sidepanel') return;
    let boundWindowId = null;
    port.onMessage.addListener((msg) => {
        if (msg?.type === 'register' && typeof msg.windowId === 'number') {
            boundWindowId = msg.windowId;
            openSidePanels.set(boundWindowId, port);
        }
    });
    port.onDisconnect.addListener(() => {
        if (boundWindowId !== null && openSidePanels.get(boundWindowId) === port) {
            openSidePanels.delete(boundWindowId);
        }
    });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.action !== 'openMeshSidePanel' && message?.action !== 'toggleMeshSidePanel') return;
    const windowId = sender.tab?.windowId;
    if (!windowId || !chrome.sidePanel || typeof chrome.sidePanel.open !== 'function') {
        sendResponse({ ok: false, error: 'sidePanel API недоступен' });
        return;
    }
    if (message.action === 'toggleMeshSidePanel' && !message.forceOpen && openSidePanels.has(windowId)) {
        const port = openSidePanels.get(windowId);
        openSidePanels.delete(windowId);
        try { port.postMessage({ action: 'close' }); } catch {}
        sendResponse({ ok: true, state: 'closed' });
        return;
    }
    chrome.sidePanel.open({ windowId }).then(
        () => sendResponse({ ok: true, state: 'opened' }),
        (err) => sendResponse({ ok: false, error: err?.message || 'Ошибка открытия панели' })
    );
    return true;
});
