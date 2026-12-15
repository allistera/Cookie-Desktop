import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import js from '@eslint/js'
import skipFormatting from 'eslint-config-prettier/flat'

export default defineConfig([
  globalIgnores(['out/**']),

  js.configs.recommended,

  {
    files: ['**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },
  // The preload script also defines code that runs in the page itself.
  {
    files: ['preload.js'],
    languageOptions: { globals: globals.browser },
  },

  skipFormatting,
])
