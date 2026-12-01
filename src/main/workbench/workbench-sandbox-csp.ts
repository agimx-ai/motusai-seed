import { createHash } from 'node:crypto';

export const WORKBENCH_SANDBOX_IMPORTMAP_JSON = JSON.stringify(
  {
    imports: {
      react: 'seed-workbench://sandbox/runtime/react.js',
      'react/jsx-runtime': 'seed-workbench://sandbox/runtime/react-jsx-runtime.js',
      'react-dom': 'seed-workbench://sandbox/runtime/react-dom.js',
      'react-dom/client': 'seed-workbench://sandbox/runtime/react-dom-client.js',
      'lucide-react': 'seed-workbench://sandbox/runtime/lucide-react.js',
      zod: 'seed-workbench://sandbox/runtime/zod.js',
      i18next: 'seed-workbench://sandbox/runtime/i18next.js',
      'react-i18next': 'seed-workbench://sandbox/runtime/react-i18next.js',
      '@workbench/sdk': 'seed-workbench://sandbox/runtime/workbench-sdk.js',
      '@workbench/ui': 'seed-workbench://sandbox/runtime/workbench-ui.js',
    },
  },
  null,
  2,
);

export const WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH = `sha256-${createHash('sha256')
  .update(WORKBENCH_SANDBOX_IMPORTMAP_JSON)
  .digest('base64')}`;

export const WORKBENCH_SANDBOX_CSP = `default-src 'none'; script-src 'self' seed-workbench://sandbox '${WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH}'; style-src 'self' seed-workbench://sandbox 'unsafe-inline'; img-src 'self' seed-workbench://sandbox data:; font-src 'self' seed-workbench://sandbox data:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`;
