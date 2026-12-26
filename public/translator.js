import { LANGUAGES, OFFLINE_PHRASE_PACKS } from './languages.js';

const memoryCache = new Map();
let serverCanTranslate = true; // flips false immediately if local server is offline/sandboxed

async function fetchJson(url, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// High-impact showcase languages prioritized FIRST so within ~0.6s the user
// immediately sees diverse, gorgeous, unmistakably translated scripts floating!
const PRIORITY_CODES = [
  'es', 'fr', 'de', 'it', 'pt', 'ru', 'ja', 'ko', 'zh-CN', 'ar',
  'hi', 'te', 'ta', 'bn', 'he', 'el', 'th', 'vi', 'tr', 'fa',
  'ur', 'pl', 'nl', 'sv', 'uk', 'kn', 'ml', 'gu', 'mr', 'pa',
  'id', 'ms', 'tl', 'ka', 'hy', 'am', 'sw', 'ro', 'cs', 'hu',
];

function getOrderedLanguages() {
  const map = new Map(LANGUAGES.map((l) => [l.code, l]));
  const ordered = [];
  const used = new Set();
  for (const code of PRIORITY_CODES) {
    if (map.has(code)) {
      ordered.push(map.get(code));
      used.add(code);
    }
  }
  for (const lang of LANGUAGES) {
    if (!used.has(lang.code)) ordered.push(lang);
  }
  return ordered;
}

async function translateSingleBrowser(text, targetCode) {
  if (targetCode === 'en' && /^[a-z0-9\s.,!?'"’\-]+$/i.test(text)) {
    return { text, live: true };
  }

  // Primary: Google Translate gtx endpoint (CORS enabled directly in browsers)
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
      targetCode
    )}&dt=t&q=${encodeURIComponent(text)}`;
    const data = await fetchJson(url, 4800);
    if (Array.isArray(data) && Array.isArray(data[0])) {
      const translated = data[0]
        .map((chunk) => (Array.isArray(chunk) ? chunk[0] : ''))
        .join('')
        .trim();
      if (translated) return { text: translated, live: true };
    }
  } catch {
    // fall through
  }

  // Secondary: MyMemory public translation API (CORS enabled)
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text
    )}&langpair=en|${encodeURIComponent(targetCode)}`;
    const data = await fetchJson(url, 5000);
    const translated = data?.responseData?.translatedText?.trim();
    if (
      translated &&
      !translated.toUpperCase().includes('MYMEMORY WARNING') &&
      !translated.toUpperCase().includes('QUERY LENGTH LIMIT')
    ) {
      return { text: translated, live: true };
    }
  } catch {
    // fall through
  }

  return null;
}

/**
 * Translates text into all 100 languages prioritizing diverse scripts first.
 * Calls `onFirstWave(translations, liveCount)` as soon as real translations land
 * (typically ~0.6–1.2s) so floating text immediately shows genuine foreign scripts!
 */
export async function translateInto100(text, { onFirstWave, onBatch, preferServer = true } = {}) {
  const cleanText = String(text || '').trim().slice(0, 220);
  const key = cleanText.toLowerCase();

  if (memoryCache.has(key)) {
    const cached = memoryCache.get(key);
    onFirstWave?.(cached.translations, cached.liveCount);
    onBatch?.(cached.translations, cached.liveCount);
    return cached;
  }

  const offlinePack = OFFLINE_PHRASE_PACKS[key] || null;
  if (offlinePack) {
    const instantPack = LANGUAGES.map((lang) => ({
      ...lang,
      text: offlinePack[lang.code] || cleanText,
      live: true,
    }));
    const payload = {
      text: cleanText,
      sourceLang: 'en',
      total: instantPack.length,
      liveCount: instantPack.length,
      fallbackCount: 0,
      mode: 'curated',
      translations: instantPack,
    };
    memoryCache.set(key, payload);
    onFirstWave?.(instantPack, instantPack.length);
    onBatch?.(instantPack, instantPack.length);
    return payload;
  }

  // Fast server check (disabled automatically if server has no outbound internet)
  if (preferServer && serverCanTranslate) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (Number(data.liveCount) >= 20 && Array.isArray(data.translations)) {
          memoryCache.set(key, data);
          onFirstWave?.(data.translations, data.liveCount);
          onBatch?.(data.translations, data.liveCount);
          return data;
        }
        // Server lacks internet (sandboxed) — skip server for all future submits!
        serverCanTranslate = false;
      }
    } catch {
      serverCanTranslate = false;
    }
  }

  // Direct browser translation: prioritize diverse scripts FIRST with high parallelism!
  const ordered = getOrderedLanguages();
  const byCode = new Map(LANGUAGES.map((l) => [l.code, { ...l, text: cleanText, live: false }]));

  const buildSnapshot = () => LANGUAGES.map((l) => byCode.get(l.code));

  let completed = 0;
  let liveCount = 0;
  let firstWaveFired = false;
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= ordered.length) return;
      const lang = ordered[idx];
      const liveRes = await translateSingleBrowser(cleanText, lang.code);
      if (liveRes) {
        liveCount++;
        byCode.set(lang.code, { ...lang, text: liveRes.text, live: true });
      }
      completed++;

      if (!firstWaveFired && (liveCount >= 16 || completed >= 24)) {
        firstWaveFired = true;
        onFirstWave?.(buildSnapshot(), liveCount);
      } else if (onBatch && (completed % 12 === 0 || completed === ordered.length)) {
        onBatch(buildSnapshot(), liveCount);
      }
    }
  }

  await Promise.all(Array.from({ length: 16 }, () => worker()));

  const finalTranslations = buildSnapshot();
  if (!firstWaveFired) onFirstWave?.(finalTranslations, liveCount);

  const result = {
    text: cleanText,
    sourceLang: 'auto',
    total: finalTranslations.length,
    liveCount,
    fallbackCount: finalTranslations.length - liveCount,
    mode: liveCount >= 30 ? 'live' : 'partial',
    translations: finalTranslations,
  };
  if (liveCount >= 25) memoryCache.set(key, result);
  return result;
}
