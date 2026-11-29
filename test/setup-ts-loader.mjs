import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const STYLE_EXTENSIONS = ['.scss', '.sass', '.css'];
const TS_CANDIDATES = ['.ts', '.tsx', '.mts', '.js', '.mjs'];

let registered = false;

export function registerTestTsLoader() {
  if (registered) return;
  registered = true;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (STYLE_EXTENSIONS.some((ext) => specifier.endsWith(ext))) {
        const parentDir = context.parentURL
          ? path.dirname(fileURLToPath(context.parentURL))
          : process.cwd();
        const target = path.resolve(parentDir, specifier);
        return {
          url: `${pathToFileURL(target).href}?style-stub`,
          shortCircuit: true,
        };
      }

      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const parentDir = context.parentURL
          ? path.dirname(fileURLToPath(context.parentURL))
          : process.cwd();
        const basePath = path.resolve(parentDir, specifier);

        if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
          return {
            url: pathToFileURL(basePath).href,
            shortCircuit: true,
          };
        }

        for (const ext of TS_CANDIDATES) {
          const fileCandidate = `${basePath}${ext}`;
          if (fs.existsSync(fileCandidate) && fs.statSync(fileCandidate).isFile()) {
            return {
              url: pathToFileURL(fileCandidate).href,
              shortCircuit: true,
            };
          }
        }

        for (const ext of TS_CANDIDATES) {
          const indexCandidate = path.join(basePath, `index${ext}`);
          if (fs.existsSync(indexCandidate) && fs.statSync(indexCandidate).isFile()) {
            return {
              url: pathToFileURL(indexCandidate).href,
              shortCircuit: true,
            };
          }
        }
      }

      return nextResolve(specifier, context);
    },

    load(url, context, nextLoad) {
      if (url.endsWith('?style-stub')) {
        const cleanUrl = url.slice(0, -'?style-stub'.length);
        if (cleanUrl.includes('.module.')) {
          return {
            format: 'module',
            source: 'export default new Proxy({}, { get: (_target, prop) => String(prop) });',
            shortCircuit: true,
          };
        }
        return {
          format: 'module',
          source: 'export {};',
          shortCircuit: true,
        };
      }

      if (url.endsWith('.ts') || url.endsWith('.tsx')) {
        const filePath = fileURLToPath(url);
        const source = fs.readFileSync(filePath, 'utf8');
        const transpiled = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            target: ts.ScriptTarget.ES2020,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.ReactJSX,
            jsxImportSource: 'preact',
            sourceMap: false,
          },
        });
        return {
          format: 'module',
          source: transpiled.outputText,
          shortCircuit: true,
        };
      }

      return nextLoad(url, context);
    },
  });
}
