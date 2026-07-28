/**
 * Promo tile content. The lens mark is the same geometry as the extension icon
 * (brass ring + handle + green tick), drawn as SVG so it stays sharp at 1400px.
 */

type Variant = 'small' | 'marquee';

const VARIANT = (new URLSearchParams(location.search).get('tile') ?? 'small') as Variant;

const COPY: Record<Variant, { markPx: number; tagline: string }> = {
  small: {
    markPx: 108,
    tagline: 'Real-session performance observer for Chrome',
  },
  marquee: {
    markPx: 268,
    tagline: 'Reads the page you are actually on — Core Web Vitals, long tasks, and resource weight, explained in plain language.',
  },
};

/**
 * The PerfLens magnifier, matching scripts/make-icons.mjs proportions. Stroke
 * widths are in viewBox units, so they scale with the tile — no per-size tuning.
 */
function lensSvg(px: number): string {
  return `<svg width="${px}" height="${px}" viewBox="0 0 100 100" fill="none" aria-hidden="true">
    <circle cx="42" cy="42" r="30" stroke="#e3a54a" stroke-width="9" />
    <path d="M63 63 L88 88" stroke="#e3a54a" stroke-width="9" stroke-linecap="round" />
    <path d="M31 42 L39 52 L56 31" stroke="#4fc98a" stroke-width="8"
      stroke-linecap="round" stroke-linejoin="round" />
  </svg>`;
}

const tile = document.getElementById('tile')!;
tile.classList.add(VARIANT);

const { markPx, tagline } = COPY[VARIANT];
tile.querySelector('.mark')!.innerHTML = lensSvg(markPx);
tile.querySelector('.copy')!.innerHTML = `
  <h1 class="wordmark">PerfLens</h1>
  <p class="tagline">${tagline}</p>
  <hr class="rule" />
  <p class="privacy"><span class="dot"></span>Nothing leaves your machine</p>`;

document.documentElement.dataset.shotReady = 'true';
