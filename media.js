const directTypes = new Map([
  ['mp4', 'mp4'], ['m4v', 'mp4'], ['webm', 'webm'], ['mov', 'mov'], ['ogv', 'ogv']
]);

const mediaTypes = new Map([
  ['video/mp4', 'mp4'], ['video/x-m4v', 'mp4'], ['video/webm', 'webm'],
  ['video/quicktime', 'mov'], ['video/ogg', 'ogv'],
  ['application/vnd.apple.mpegurl', 'hls'], ['application/x-mpegurl', 'hls'],
  ['audio/mpegurl', 'hls'], ['audio/x-mpegurl', 'hls'], ['application/mpegurl', 'hls'],
  ['application/dash+xml', 'dash']
]);

export function httpUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) {
      url.hash = '';
      return url;
    }
  } catch {
    return null;
  }
  return null;
}

export function identifyMedia(value, mime = '', { partial = false, network = false, element = false } = {}) {
  const url = httpUrl(value);
  if (!url || url.href.length > 8192) return null;

  const extension = url.pathname.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
  const type = mime.split(';')[0].trim().toLowerCase();
  if (type.startsWith('audio/') && !mediaTypes.has(type)) return null;
  if (extension === 'm3u8' || mediaTypes.get(type) === 'hls') return { url: url.href, format: 'hls' };
  if (extension === 'mpd' || mediaTypes.get(type) === 'dash') return { url: url.href, format: 'dash' };

  // Segment and range URLs can resemble complete video files.
  if (['ts', 'm4s', 'cmfv', 'cmfa', 'm4a', 'aac'].includes(extension) ||
      /(?:^|\/)(?:init|seg(?:ment)?|chunk|frag(?:ment)?)[-_.]?\d*(?:\.|\/|$)/i.test(url.pathname) ||
      [...url.searchParams.keys()].some(key => /^(range|bytestart|byteend|sq|segment|fragment)$/i.test(key)) ||
      (partial && !element && !directTypes.has(extension)) ||
      (/(^|\.)googlevideo\.com$/i.test(url.hostname) && url.pathname.includes('/videoplayback'))) return null;

  if (network && type && !type.startsWith('video/') && type !== 'application/octet-stream') return null;
  // Fetch/XHR on manifest-driven players often returns an individual track or fragment.
  if (!element && !directTypes.has(extension)) return null;
  const format = mediaTypes.get(type) ?? directTypes.get(extension);
  return format ? { url: url.href, format } : null;
}

export function safeFilename(title, extension) {
  const cleaned = String(title || 'Video').replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/\s+/gu, ' ').trim();
  const stem = Array.from(cleaned).slice(0, 64).join('').replace(/^[.\s]+|[.\s]+$/gu, '') || 'Video';
  const reserved = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem);
  return `${reserved ? '_' : ''}${stem}.${extension}`;
}

export function mediaTitle(media, pageTitle) {
  const filename = new URL(media.url).pathname.split('/').pop();
  if (media.format !== 'hls' && media.format !== 'dash' && /\.[a-z0-9]+$/i.test(filename)) {
    const stem = filename.replace(/\.[a-z0-9]+$/i, '');
    try { return decodeURIComponent(stem); } catch { return stem; }
  }
  return pageTitle?.trim() || 'Video';
}
