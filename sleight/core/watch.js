// Follow captures and browser downloads while a picker is open. Returns the
// function that removes every listener again.
export function watchSources({ prefs, catalog, removeCaptures }) {
  const captureKey = chrome.extension.inIncognitoContext ? 'capturePrivate' : 'capture';
  let timer;

  const captured = changes => {
    if (!changes[captureKey] || !catalog.output) return;
    const latest = changes[captureKey].newValue?.createdAt;
    removeCaptures(latest);
    if (latest) catalog.refresh('capture');
    else catalog.set('capture', []);
  };
  // The browser reports one finished download through several events.
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (prefs().showDownloads) catalog.refresh('download');
    }, 300);
  };
  const changed = entry => {
    if (entry.filename || entry.exists || entry.state?.current === 'complete') refresh();
  };

  chrome.storage.session.onChanged?.addListener(captured);
  chrome.downloads.onChanged.addListener(changed);
  chrome.downloads.onErased.addListener(refresh);
  return () => {
    clearTimeout(timer);
    chrome.storage.session.onChanged?.removeListener(captured);
    chrome.downloads.onChanged.removeListener(changed);
    chrome.downloads.onErased.removeListener(refresh);
  };
}
