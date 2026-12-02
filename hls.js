import { httpUrl } from './media.js';

function attributes(value) {
  return Object.fromEntries(Array.from(value.matchAll(/(?:^|,)\s*([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g),
    ([, key, quoted, raw]) => [key, quoted ?? raw.trim()]));
}

function resource(value, base, rangeValue, previous) {
  const url = value && httpUrl(value, base)?.href;
  if (!url) throw new Error('HLS dosyasında geçersiz bir bağlantı var.');
  if (!rangeValue) return { url };
  const match = /^(\d+)(?:@(\d+))?$/.exec(rangeValue);
  const start = match?.[2] !== undefined ? Number(match[2]) :
    (previous?.url === url && previous.range ? previous.range.end + 1 : NaN);
  const length = Number(match?.[1]);
  const end = start + length - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
    throw new Error('HLS dosyasında geçersiz bir bayt aralığı var.');
  }
  return { url, range: { start, end } };
}

export function parsePlaylist(text, base) {
  const lines = text.trim().split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  if (lines.shift() !== '#EXTM3U') throw new Error('Geçerli bir HLS oynatma listesi bulunamadı.');

  const variants = [];
  const separateAudio = new Set();
  const segments = [];
  let variant;
  let initialization;
  let byteRange;
  let segmentPending = false;
  let ended = false;

  for (const line of lines) {
    if (!line.startsWith('#')) {
      if (variant) {
        variants.push({ ...variant, ...resource(line, base) });
        variant = undefined;
      } else if (segmentPending) {
        segments.push(resource(line, base, byteRange, segments.at(-1)));
        segmentPending = false;
        byteRange = undefined;
      } else {
        throw new Error('HLS dosyasında beklenmeyen bir bağlantı var.');
      }
      continue;
    }

    const separator = line.indexOf(':');
    const tag = separator < 0 ? line : line.slice(0, separator);
    const value = separator < 0 ? '' : line.slice(separator + 1);
    switch (tag) {
      case '#EXT-X-STREAM-INF':
        variant = attributes(value);
        break;
      case '#EXT-X-MEDIA': {
        const entry = attributes(value);
        if (entry.TYPE === 'AUDIO' && entry.URI) separateAudio.add(entry['GROUP-ID']);
        break;
      }
      case '#EXT-X-KEY':
      case '#EXT-X-SESSION-KEY':
        if (attributes(value).METHOD !== 'NONE') throw new Error('Bu HLS akışı şifreli.');
        break;
      case '#EXT-X-DISCONTINUITY':
      case '#EXT-X-SKIP':
      case '#EXT-X-GAP':
        throw new Error('Bu HLS akışının parçaları kesintisiz bir dosya olarak kaydedilemiyor.');
      case '#EXT-X-MAP': {
        const entry = attributes(value);
        const next = resource(entry.URI, base, entry.BYTERANGE);
        if (segments.length && JSON.stringify(next) !== JSON.stringify(initialization)) {
          throw new Error('Bu HLS akışında başlangıç biçimi değişiyor.');
        }
        initialization = next;
        break;
      }
      case '#EXT-X-BYTERANGE':
        byteRange = value;
        break;
      case '#EXTINF':
        segmentPending = true;
        break;
      case '#EXT-X-ENDLIST':
        ended = true;
        break;
    }
  }

  if (variant || segmentPending || (variants.length && segments.length)) {
    throw new Error('HLS oynatma listesi eksik veya geçersiz.');
  }
  if (variants.length) {
    const playable = variants.filter(entry => !separateAudio.has(entry.AUDIO) &&
      (!entry.CODECS || entry.RESOLUTION || /(?:avc|hvc|hev|av01|vp0|dvhe)/i.test(entry.CODECS)));
    if (!playable.length) throw new Error('Bu HLS akışında ses ve video ayrı parçalar halinde sunuluyor.');
    return { variants: playable.sort((a, b) => Number(b.BANDWIDTH || 0) - Number(a.BANDWIDTH || 0)) };
  }
  if (!ended) throw new Error('Bu HLS akışı hâlâ devam ediyor. Tamamlanmış yayınlar kaydedilebilir.');
  if (!segments.length) throw new Error('HLS oynatma listesinde video parçası bulunamadı.');

  return {
    extension: initialization ? 'mp4' : 'ts',
    parts: initialization ? [{ ...initialization, kind: 'init' }, ...segments.map(segment => ({ ...segment, kind: 'mp4' }))] :
      segments.map(segment => ({ ...segment, kind: 'ts' }))
  };
}

async function playlist(url, signal) {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
  if (!response.ok || !response.body) throw new Error(`Oynatma listesi açılamadı (HTTP ${response.status}).`);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += value;
      if (text.length > 2_000_000) throw new Error('HLS oynatma listesi çok büyük.');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return parsePlaylist(text, response.url || url);
}

export async function loadHls(url, signal) {
  const result = await playlist(url, signal);
  if (result.parts) return result;
  const options = await Promise.allSettled(result.variants.slice(0, 8).map(async variant => {
    const stream = await playlist(variant.url, signal);
    if (!stream.parts) throw new Error('İç içe HLS listesi desteklenmiyor.');
    const resolution = /x(\d+)$/i.exec(variant.RESOLUTION ?? '')?.[1];
    const bitrate = Math.round(Number(variant.BANDWIDTH) / 1000);
    const label = [resolution ? `${resolution}p` : '', bitrate > 0 ? `${bitrate} kb/sn` : ''].filter(Boolean).join(' · ');
    return { ...stream, label };
  }));
  const available = options.filter(option => option.status === 'fulfilled').map(option => option.value);
  if (!available.length) throw options[0].reason;
  return { options: available };
}

function hasMediaSignature(bytes, kind) {
  if (kind === 'ts') return bytes[0] === 0x47 && (bytes.length < 189 || bytes[188] === 0x47);
  const box = new TextDecoder().decode(bytes.subarray(4, 8));
  return (kind === 'init' ? ['ftyp', 'moov'] : ['styp', 'sidx', 'moof', 'emsg', 'prft', 'free']).includes(box);
}

async function writePart(part, writable, signal) {
  const { range } = part;
  const headers = range ? { Range: `bytes=${range.start}-${range.end}` } : undefined;
  const response = await fetch(part.url, {
    headers, signal: AbortSignal.any([signal, AbortSignal.timeout(120000)])
  });
  if (!response.body || response.status !== (range ? 206 : 200)) {
    await response.body?.cancel();
    throw new Error(`Video parçası alınamadı (HTTP ${response.status}).`);
  }
  if (range && !new RegExp(`^bytes ${range.start}-${range.end}/(?:\\d+|\\*)$`, 'i').test(response.headers.get('Content-Range') ?? '')) {
    await response.body.cancel();
    throw new Error('Sunucu istenen video aralığını vermedi.');
  }

  const reader = response.body.getReader();
  const signature = new Uint8Array(part.kind === 'ts' ? 189 : 8);
  let length = 0;
  let verified = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (verified) {
        await writable.write(value);
        continue;
      }
      const offset = length - value.length;
      const size = Math.min(signature.length - offset, value.length);
      signature.set(value.subarray(0, size), offset);
      if (length < signature.length) continue;
      if (!hasMediaSignature(signature, part.kind)) break;
      verified = true;
      await writable.write(signature);
      if (size < value.length) await writable.write(value.subarray(size));
    }
    if (!verified || (range && length !== range.end - range.start + 1)) {
      throw new Error('Video parçası eksik veya desteklenmeyen bir biçimde.');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function writeHls(stream, writable, signal, onProgress) {
  for (const [index, part] of stream.parts.entries()) {
    await writePart(part, writable, signal);
    onProgress(index + 1, stream.parts.length);
  }
  signal.throwIfAborted();
}
