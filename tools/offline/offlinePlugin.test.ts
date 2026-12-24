import { describe, expect, it, vi } from 'vitest';
import { offlinePlugin } from './offlinePlugin.ts';

/** Runs the plugin's `generateBundle` hook on a fake bundle of emitted assets. */
function runGenerateBundle(assets: Record<string, string>) {
  const bundle = Object.fromEntries(
    Object.entries(assets).map(([fileName, source]) => [
      fileName,
      { type: 'asset', fileName, source },
    ]),
  );
  const context = {
    error: vi.fn((message: string) => {
      throw new Error(message);
    }),
    emitFile: vi.fn(),
  };
  const hook = offlinePlugin().generateBundle as unknown as (
    this: typeof context,
    options: unknown,
    bundle: unknown,
  ) => void;
  return { run: () => hook.call(context, {}, bundle), context };
}

describe('offlinePlugin', () => {
  it('fails the build for a protocol-relative URL in an unquoted HTML attribute', () => {
    const { run, context } = runGenerateBundle({
      'index.html':
        '<!doctype html><html><head><link rel=stylesheet href=//cdn.example.test/theme.css></head></html>',
    });
    expect(run).toThrow('index.html: //cdn.example.test/theme.css');
    expect(context.emitFile).not.toHaveBeenCalled();
  });

  it('fails the build for a protocol-relative URL in a later srcset candidate', () => {
    const { run, context } = runGenerateBundle({
      'index.html':
        '<!doctype html><html><body><img srcset="./small.png 1x, //cdn.example.test/large.png 2x"></body></html>',
    });
    expect(run).toThrow('index.html: //cdn.example.test/large.png');
    expect(context.emitFile).not.toHaveBeenCalled();
  });

  it('fails the build for a protocol-relative URL with an IPv6 host', () => {
    const { run, context } = runGenerateBundle({
      'index.html': '<!doctype html><html><body><img src="//[2001:db8::1]/logo.png"></body></html>',
    });
    expect(run).toThrow('index.html: //[2001:db8::1]/logo.png');
    expect(context.emitFile).not.toHaveBeenCalled();
  });

  it('fails the build for a namespace URI used as an image source', () => {
    const { run, context } = runGenerateBundle({
      'index.html':
        '<!doctype html><html><body><svg xmlns="http://www.w3.org/2000/svg"></svg>' +
        '<img src="http://www.w3.org/2000/svg"></body></html>',
    });
    expect(run).toThrow('index.html: http://www.w3.org/2000/svg');
    expect(context.emitFile).not.toHaveBeenCalled();
  });

  it('emits the service worker when the output has no external references', () => {
    const { run, context } = runGenerateBundle({
      'index.html':
        '<!doctype html><html><head><link rel=stylesheet href=/assets/a.css></head></html>',
      'assets/a.css': 'body{color:red}',
    });
    run();
    expect(context.error).not.toHaveBeenCalled();
    expect(context.emitFile).toHaveBeenCalledWith(expect.objectContaining({ fileName: 'sw.js' }));
  });
});
