const fs = require('fs')
const mix = require('laravel-mix')
const webpack = require('webpack')

// The content script shows this icon in email fields. It is compiled in as a
// data URL so a page load does not have to ask the background script for it.
const iconDataUrl =
  'data:image/svg+xml;base64,' + fs.readFileSync('src/assets/img/icon.svg').toString('base64')

// Laravel Mix 6 is incompatible with webpack 5.106+ internals:
// - WebpackBarPlugin: ProgressPlugin option validation
// - BuildOutputPlugin: removed webpack/lib/SizeFormatHelpers
// Dropping these only removes fancy CLI output; compilation is unchanged.
mix.override((config) => {
  config.plugins = (config.plugins || []).filter(
    (p) =>
      !p ||
      (p.constructor.name !== 'WebpackBarPlugin' && p.constructor.name !== 'BuildOutputPlugin')
  )
})

mix
  .webpackConfig({
    node: {
      global: false,
    },
    plugins: [
      new webpack.DefinePlugin({
        __ADDY_ICON_DATA_URL__: JSON.stringify(iconDataUrl),
      }),
    ],
  })
  .copy('src/app.html', 'dist/')
  .copy('src/manifest.json', 'dist/')
  .copyDirectory('src/assets/img', 'dist/img')
  .js('src/assets/js/app.js', 'dist/')
  .js('src/background.js', 'dist/')
  .js('src/content.js', 'dist/')
  .vue({
    options: {
      compilerOptions: {
        // Ignore our <content> tag in App.vue
        isCustomElement: (tag) => tag === 'content',
      },
    },
  })
  .postCss('src/assets/css/app.css', 'dist/', [require('@tailwindcss/postcss')])
