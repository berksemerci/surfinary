(() => {
  chrome.runtime.sendMessage({ type: 'appearance' }).catch(() => {});

  let timer;
  let lastSignature;
  function scan(force = false) {
    const sources = new Set();
    for (const video of document.querySelectorAll('video')) {
      for (const value of [video.currentSrc, video.src, ...Array.from(video.querySelectorAll('source[src]'), item => item.src)]) {
        if (value && /^https?:/i.test(value)) sources.add(value);
        if (sources.size >= 30) break;
      }
      if (sources.size >= 30) break;
    }
    const urls = [...sources];
    const signature = JSON.stringify([location.href, urls]);
    if (!urls.length || (!force && signature === lastSignature)) return;
    lastSignature = signature;
    return chrome.runtime.sendMessage({ type: 'sources', sources: urls, title: document.title }).catch(() => {});
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      scan();
    }, 200);
  }

  const videoSelector = 'video, video source';
  new MutationObserver(changes => {
    for (const change of changes) {
      if (change.type === 'attributes' && change.target.matches(videoSelector)) {
        schedule();
        return;
      }
      for (const node of change.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && (node.matches(videoSelector) || node.querySelector(videoSelector))) {
          schedule();
          return;
        }
      }
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

  document.addEventListener('playing', event => { if (event.target.localName === 'video') schedule(); }, true);
  document.addEventListener('loadedmetadata', event => { if (event.target.localName === 'video') schedule(); }, true);
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type !== 'scan-page') return;
    Promise.resolve(scan(true)).then(() => respond(true));
    return true;
  });
})();
