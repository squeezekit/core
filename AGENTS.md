# Working on this repository

`@squeezekit/core` contains what the SqueezeKit plugins share. It has no plugin of its own.

## Commands

```bash
npm install
npm test         # all tests
npm run check    # formatting, lint and types
npm run fix      # fix formatting and lint
npm run build    # dist/, with tsdown
```

Run `npm run check` and `npm test` before you say that something is done.

## Rules

- The license is BUSL-1.1, see [the license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md). Do not call the project open source. Do not copy code from other projects, because company licenses are sold.
- Do not change the terms in `LICENSE` below the parameters. The Business Source License forbids it.
- Only add what at least two plugins need. What belongs to one topic stays in its plugin.
- Import only types from `vite`, never code. While you develop, plugins can use this package through a link, and it would load a second copy of Vite. Pass in results instead, such as the syntax tree for `replaceStylesheets`.
- Take narrow types such as `Pick<ResolvedConfig, 'base'>`, so that the types of two copies of Vite fit together.
- Only add dependencies that are maintained and have a permissive license, such as MIT or Apache 2.0.
- Keep the marker `#sqk-` and the name `squeezekit.slots`. Published versions of the image plugin read the marker, and every copy of this package has to find the same slots.
- `create` in `Cache.store` must not call `store`. It would wait for its own slot forever.
- Import `sharp` only in `src/textures.ts`. The main entry must work without it.
- ffmpeg is a program of the user. Never bring it along, and return nothing when it is missing. Only a path that somebody chose can be wrong.
- `src/markup/` only describes the syntax of a file type. What happens to an element is the task of a plugin. `vue` and `svelte` come from the project of the user.
- Vue only imports the URLs of some elements, such as `<source>` and `<video>`. `Dialect.accepts` says for which ones `file` works.
- `src/page/` has to find the same files as a browser. The budget of `squeezeWeb()` and the `squeezekit` command use it. Compare it with the network log of a few real pages before you change it, with a window of 1440 x 900 and two pixels for each point.
- Textures are not photos. Color profiles are ignored, numbers for shaders stay exact, and transparent pixels keep their color, or sprites get dark edges.
- Raise `QUALITY_VERSION` in `src/quality.ts` when the same settings give other files.
- Write short sentences in simple English.

## Copies

`src/quality.ts` and `src/similarity.ts` are copies of `src/search.ts` and `src/similarity.ts` in `@squeezekit/vite-plugin-squeeze-images`, which can do more there. `src/markup/` does the same as `src/transforms/` there, but for any element. When you fix a bug in one of them, look at the other one too.

## Releases

All plugins depend on a version such as `^0.3.1`, and npm takes the newest version that fits. So a change that breaks a plugin needs a new minor version, such as 0.4.0. Publish this package first, and then the plugins that need the change.

To try a change in a plugin before that, run `npm run build` here and `npm install --no-save ../core` in the plugin.
