importScripts('cookie_cleaner.js', 'absence_background.js');

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action !== 'openMeshSidePanel' || sender.id !== chrome.runtime.id) return;
    const windowId = sender.tab?.windowId;
    if (!windowId || !chrome.sidePanel || typeof chrome.sidePanel.open !== 'function') {
        sendResponse({ ok: false, error: 'sidePanel API недоступен' });
        return;
    }
    chrome.sidePanel.open({ windowId }).then(
        () => sendResponse({ ok: true }),
        (err) => sendResponse({ ok: false, error: err?.message || 'Ошибка открытия панели' })
    );
    return true;
});
