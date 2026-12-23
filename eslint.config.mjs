// ESLint (flat config) for Node servers (CommonJS) and React clients (ESM). Template from alaoufi/shared-library tools/code-quality.
// Everything below is a WARNING on purpose: the report shows the debt, it never blocks a release (the owner's rule: no wide fixes without tests).
// Copy to the project root as eslint.config.mjs and adjust the two folder lists if the project's layout differs.
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

const CLIENT = ['client/src/**/*.{js,jsx}'];
const SERVER = ['server/**/*.js', 'scripts/**/*.{js,cjs}'];

// Right-to-left: physical sides break Arabic and Urdu layouts; logical ones (ms-, me-, ps-, pe-, start-, end-, text-start) flip by themselves.
const PHYSICAL_SIDE = String.raw`(^|[\s"'\x60:])-?(ml|mr|pl|pr|left|right|text-left|text-right|rounded-l|rounded-r|border-l|border-r)-(\d|\[|auto|px|full|0)`;

const clarity = {
  complexity: ['warn', 20],
  'max-depth': ['warn', 4],
  'max-params': ['warn', 5],
  'max-lines-per-function': ['warn', { max: 120, skipBlankLines: true, skipComments: true }],
  'max-lines': ['warn', { max: 700, skipBlankLines: true, skipComments: true }],
  'id-length': ['warn', { min: 2, exceptions: ['i', 'j', 'k', 'e', 't', 'n', 'x', 'y', 'a', 'b', 'r', 'm', 'p', 'c', 'd', 's', 'v', 'w', 'h', '_', '$'], properties: 'never' }],
  'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
  'no-else-return': 'warn',
  'no-lonely-if': 'warn',
  'no-nested-ternary': 'warn',
  'no-useless-return': 'warn',
  'prefer-const': 'warn',
  eqeqeq: ['warn', 'smart'],
  'no-empty': ['warn', { allowEmptyCatch: true }], // a swallowed error is sometimes right (best-effort cleanup); an empty block elsewhere is not
  'no-useless-escape': 'warn',
  'no-control-regex': 'off', // sanitising control characters is a legitimate use
};

export default [
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  { ignores: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/compat-assets/**', '**/.out/**', 'android/**', 'export-*/**', 'docs/**', '**/*.min.js'] },
  { ...js.configs.recommended, files: [...CLIENT, ...SERVER] },
  { files: SERVER, languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } }, rules: clarity },
  {
    files: CLIENT,
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: { sourceType: 'module', ecmaVersion: 'latest', parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.browser } },
    settings: { react: { version: 'detect' } },
    rules: {
      ...clarity,
      'react/jsx-key': 'warn',
      'react/jsx-no-target-blank': 'warn',
      'react/jsx-no-undef': 'error',
      'react/jsx-uses-vars': 'warn',
      'react/jsx-uses-react': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'max-lines-per-function': 'off', // React components are long by nature; `max-lines` per file still applies
      'no-nested-ternary': 'off', // conditional JSX uses them everywhere; the rule stays on for server code
      'no-restricted-syntax': ['warn',
        { selector: `Literal[value=/${PHYSICAL_SIDE}/]`, message: 'RTL: استعمل ms-/me-/ps-/pe-/start-/end-/text-start بدل الجهة الفيزيائية.' },
        { selector: `TemplateElement[value.raw=/${PHYSICAL_SIDE}/]`, message: 'RTL: استعمل ms-/me-/ps-/pe-/start-/end-/text-start بدل الجهة الفيزيائية.' }],
    },
  },
  // Tests and e2e files are long on purpose: only real mistakes matter there.
  { files: ['**/tests/**', 'e2e/**', '**/*.test.*'], rules: { 'max-lines': 'off', 'max-lines-per-function': 'off', complexity: 'off', 'id-length': 'off' } },
  // ── Project exceptions (aykdmah): a file where a rule is wrong by design, with the reason. ──
  // The early-recovery fragment is joined with chunkRecovery.js into one classic script by the build plugin, so its helpers are defined there.
  { files: ['client/src/utils/earlyRecoveryBootstrap.js'], rules: { 'no-undef': 'off' } },
  // This review script runs page code inside Playwright's page.evaluate, where the browser globals exist.
  { files: ['scripts/review-*.cjs'], languageOptions: { globals: { ...globals.browser } } },
];
