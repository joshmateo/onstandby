import { renderTemplate } from './components/parser.mjs';
import { createShellComponents } from './components/shell.mjs';
import { createCatalogComponents } from './components/catalog.mjs';

export function createRegistry(
  siteData,
  cssHash = '00000000',
  jsHashes = {},
  themeColors = { ink: '#111110', paper: '#f7f6f2' },
  catalogItems = [],
  opalHashes = {}
) {
  return {
    ...createShellComponents({ siteData, cssHash, jsHashes, themeColors, opalHashes }),
    ...createCatalogComponents({ siteData, catalogItems }),
  };
}

export { renderTemplate };
