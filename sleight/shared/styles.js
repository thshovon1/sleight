// Secondary surfaces bring their own stylesheet, so opening the picker only
// waits for the styles it shows. A failed load still resolves. The view then
// opens with the shared base styles, and the next use tries again.
const sheets = new Map();

export function loadStyle(url) {
  if (!document.head) return Promise.resolve();
  let ready = sheets.get(url);
  if (!ready) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    ready = new Promise(resolve => {
      link.addEventListener('load', resolve, {once: true});
      link.addEventListener('error', () => {
        link.remove();
        sheets.delete(url);
        resolve();
      }, {once: true});
    });
    sheets.set(url, ready);
    document.head.append(link);
  }
  return ready;
}
