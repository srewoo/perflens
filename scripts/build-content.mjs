// Bundles the two in-page scripts as self-contained IIFEs in public/.
//
// They are injected with chrome.scripting, which takes packaged files and not
// modules. One file each also means no loader chunk, and so nothing that has to be
// web-accessible: a page cannot detect PerfLens by probing for an extension URL.
import { build } from 'esbuild';

const root = new URL('..', import.meta.url).pathname;

const result = await build({
  absWorkingDir: root,
  entryPoints: { collector: 'src/collector/content.ts', 'env-probe': 'src/collector/env-probe.ts' },
  outdir: 'public',
  bundle: true,
  format: 'iife',
  target: 'chrome125',
  minify: true,
  legalComments: 'none',
  metafile: true,
});
for (const [file, info] of Object.entries(result.metafile.outputs)) {
  console.log(`${file}: ${(info.bytes / 1024).toFixed(1)} KB`);
}
