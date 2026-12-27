<img src="https://raw.githubusercontent.com/squeezekit/core/main/.github/brand/banner.png" width="100%" alt="SqueezeKit Core: what the SqueezeKit plugins for Vite share" />

# @squeezekit/core

What the [SqueezeKit](https://github.com/squeezekit) plugins for Vite share: the cache, checks of options, the report, and changes to CSS, HTML and components.

You do not need to install this package yourself. The plugins bring it along. Its functions can change in any version, so please do not build on them.

| File                | Task                                                                             |
| ------------------- | -------------------------------------------------------------------------------- |
| `src/cache.ts`      | Creates each file once, and limits the work of all plugins together              |
| `src/resolve.ts`    | From a URL in the source to a file                                               |
| `src/css.ts`        | Finds and changes declarations and URLs in CSS, and marks them between two steps |
| `src/bundle.ts`     | Finds the sources of output files, removes unused ones, updates Vite's metadata  |
| `src/options.ts`    | Checks of options, with error messages that help                                 |
| `src/report.ts`     | Warnings, reasons for skipped files, and counters. Plugins add their own summary |
| `src/context.ts`    | The folder of the cache, the `onError` option, and a fingerprint of settings     |
| `src/tree.ts`       | Visits the nodes of a syntax tree                                                |
| `src/scripts.ts`    | Lets `new URL(…, import.meta.url)` point to other files                          |
| `src/assets.ts`     | Replaces files that scripts load, for models and textures                        |
| `src/origins.ts`    | Remembers from which original a plugin created a file                            |
| `src/targets.ts`    | Whether all target browsers support a format                                     |
| `src/ffmpeg.ts`     | `@squeezekit/core/ffmpeg`: finds ffmpeg and runs it                              |
| `src/markup/`       | `@squeezekit/core/markup`: changes elements in HTML, JSX, Vue and Svelte         |
| `src/page/`         | `@squeezekit/core/pages`: finds out what a page loads, from its HTML and CSS     |
| `src/textures.ts`   | `@squeezekit/core/textures`: encodes textures for games and 3D models            |
| `src/quality.ts`    | Raises the quality of an image until details stay                                |
| `src/similarity.ts` | Measures how similar two images look                                             |

## Use it in a plugin

Only `@squeezekit/core/textures` needs [sharp](https://sharp.pixelplumbing.com). A plugin that uses it has to install sharp itself.

To try a change in a plugin, run `npm run build` here and `npm install --no-save ../core` in the folder of the plugin.

## License

[Business Source License 1.1](LICENSE), the same as for all SqueezeKit packages. It is free for you and for companies with up to US $500,000 a year and up to 50 people. Larger companies need a license for the packages that they use. It covers this one too. [The license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).
