# Changelog

This project follows [Semantic Versioning](https://semver.org).

## Unreleased

- `readPage()` finds the image of a `<link rel="preload">` that only has `imagesrcset` and no `href`
- `urlsIn()`, `replaceUrls()` and `declarations()` understand backslashes in CSS. Minified CSS has them in names such as `photo (1).jpg` or `it's.jpg`, and the plugins did not find these files
- `removeUnused()` and `updateMetadata()` find such names too, and `removeUnused()` also reads `.mjs` and `.cjs` files. Before, a file could be removed that was still in use
- `readPage()` reads stylesheets with `media="print"` that a script turns on when they are there, as in Angular apps
- `readStyles()` finds the family in `font:var(--size)/var(--line)var(--family)`, as minified CSS writes it
- `readPage()` finds the image that a browser takes from an `image-set()` when a name in it has parentheses
- Adds `withPublicDir()` and `stopPrefetching()` for projects with Nuxt, which does not tell Vite where `public/` is, and lets browsers load all formats of a file early
- `readPage()` takes the file of a video when there is also a playlist for HLS
- `defaultCacheDir()` returns the same folder for both builds of Nuxt. Before, each file was encoded twice

## 0.3.0

The first version, for the first versions of the SqueezeKit plugins for fonts, 3D models, sounds and videos, the bundle and the `squeezekit` command. It starts with 0.3.0, like all of them.
