import type { CollectorSnapshot, HeaderInfo, ResourceEntry } from '../src/shared/messages';
import { snapshot, env, head } from '../src/test/fixtures';

/**
 * The scenario the store screenshots are captured from.
 *
 * Deliberately *imperfect*: a flawless 100 shows nothing a reviewer or a new user
 * would learn from. This is a plausible marketing site with a heavy hero image, a
 * render-blocking font stylesheet, an uncompressed vendor bundle, and enough main-
 * thread work to produce real findings — so the screenshots show the product
 * actually doing its job. It is fixture data, not a recording of a real site.
 */

const res = (
  name: string,
  initiatorType: string,
  transferSize: number,
  duration: number,
  startTime: number,
  over: Partial<ResourceEntry> = {},
): ResourceEntry => ({
  name,
  initiatorType,
  transferSize,
  encodedBodySize: transferSize,
  decodedBodySize: Math.round(transferSize * (initiatorType === 'img' ? 1 : 2.9)),
  duration,
  startTime,
  renderBlocking: false,
  crossOrigin: false,
  redirected: false,
  ...over,
});

export const DEMO_RESOURCES: readonly ResourceEntry[] = [
  res('https://northwind.example/assets/vendor.bundle.js', 'script', 512_400, 840, 210, { renderBlocking: true }),
  res('https://northwind.example/assets/app.bundle.js', 'script', 184_200, 420, 260),
  res('https://fonts.example.com/css2?family=Inter:wght@400;600', 'link', 2_100, 310, 180, {
    renderBlocking: true, crossOrigin: true, redirected: true,
  }),
  res('https://northwind.example/media/hero-desktop.png', 'img', 1_284_000, 1_640, 300),
  res('https://northwind.example/media/testimonial-1.jpg', 'img', 246_800, 520, 1_180),
  res('https://northwind.example/media/testimonial-2.jpg', 'img', 238_400, 505, 1_210),
  res('https://cdn.analytics.example/tag.js', 'script', 96_300, 690, 340, { crossOrigin: true }),
  res('https://northwind.example/assets/main.css', 'link', 68_900, 190, 150, { renderBlocking: true }),
  res('https://northwind.example/api/pricing', 'fetch', 14_200, 260, 980),
  res('https://widget.chat.example/embed.js', 'script', 141_500, 910, 1_020, { crossOrigin: true }),
];

export const DEMO_SNAPSHOT: CollectorSnapshot = snapshot({
  url: 'https://northwind.example/pricing',
  title: 'Pricing — Northwind',
  origin: 'https://northwind.example',
  lcp: 3.6,
  fcp: 1.9,
  cls: 0.14,
  inp: 264,
  ttfb: 640,
  tbt: 410,
  navTiming: {
    dns: 18, tcp: 46, tls: 88, request: 210, response: 430,
    domInteractive: 1_760, domComplete: 3_910, load: 4_240,
  },
  network: '4g',
  deviceCores: 12,
  deviceMemoryGb: 16,
  lcpElement: {
    selector: 'main > section.hero > img.hero__image',
    label: 'img hero-desktop.png',
  },
  resources: DEMO_RESOURCES,
  longTasks: [
    { startTime: 420, duration: 96 },
    { startTime: 780, duration: 142 },
    { startTime: 1_240, duration: 88 },
    { startTime: 1_910, duration: 174 },
    { startTime: 2_640, duration: 64 },
  ],
  // No dev signals at all, on an https host: classifies as `production-like`,
  // which is what a user measuring a real site should see in the screenshots.
  env: env({ frameworks: ['React'], probed: true }),
  headSignals: head({
    imageCount: 14,
    imagesMissingAlt: 3,
    imagesMissingDimensions: 5,
    imagesBelowFoldNotLazy: 4,
    belowFoldSamples: ['img.testimonial__avatar', 'img.logo-wall__item'],
    imagesRenderedMuchSmaller: 2,
    renderedSmallerSamples: ['img.hero__image'],
    imagesWrongAspect: 1,
  }),
});

/** Per-request header facts, as only the DevTools panel can supply them. */
export const DEMO_HEADERS: Readonly<Record<string, HeaderInfo>> = {
  'https://northwind.example/assets/vendor.bundle.js': {
    compression: null, cacheControl: 'public, max-age=60', status: 200,
    mime: 'application/javascript', redirectHops: 0,
  },
  'https://northwind.example/assets/app.bundle.js': {
    compression: 'br', cacheControl: 'public, max-age=31536000, immutable', status: 200,
    mime: 'application/javascript', redirectHops: 0,
  },
  'https://fonts.example.com/css2?family=Inter:wght@400;600': {
    compression: 'gzip', cacheControl: 'public, max-age=600', status: 200,
    mime: 'text/css', redirectHops: 2,
  },
  'https://northwind.example/media/hero-desktop.png': {
    compression: null, cacheControl: 'public, max-age=3600', status: 200,
    mime: 'image/png', redirectHops: 0,
  },
  'https://northwind.example/assets/main.css': {
    compression: null, cacheControl: 'no-cache', status: 200,
    mime: 'text/css', redirectHops: 0,
  },
};
