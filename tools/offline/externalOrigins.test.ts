import { describe, expect, it } from 'vitest';
import {
  findExternalReferences,
  formatExternalReferenceError,
  isScannedFile,
} from './externalOrigins.ts';

describe('isScannedFile', () => {
  it.each(['index.html', 'assets/a.css', 'assets/a.js', 'sw.mjs'])('scans %s', (name) => {
    expect(isScannedFile(name)).toBe(true);
  });

  it.each(['assets/chime.wav', 'assets/a.js.map', 'icon.png'])('skips %s', (name) => {
    expect(isScannedFile(name)).toBe(false);
  });
});

describe('findExternalReferences', () => {
  it('finds absolute http and https URLs in JS', () => {
    expect(
      findExternalReferences('fetch("https://cdn.example.com/x.js");a="http://example.org"'),
    ).toEqual(['https://cdn.example.com/x.js', 'http://example.org']);
  });

  it('finds URLs in HTML attributes', () => {
    expect(
      findExternalReferences('<link href="https://fonts.googleapis.com/css?family=A">'),
    ).toEqual(['https://fonts.googleapis.com/css?family=A']);
  });

  it('finds protocol-relative URLs in strings, CSS url(), and @import', () => {
    expect(
      findExternalReferences(
        `a='//cdn.example.com/a.js';b{background:url(//img.example.com/b.png)}@import "//x.example.com/c.css";`,
      ),
    ).toEqual(['//cdn.example.com/a.js', '//img.example.com/b.png', '//x.example.com/c.css']);
  });

  it('finds protocol-relative URLs whose host is a single label', () => {
    expect(
      findExternalReferences('a{src:url("//cdn/assets.woff2")}b="//localhost:8080/x"'),
    ).toEqual(['//cdn/assets.woff2', '//localhost:8080/x']);
  });

  it('finds protocol-relative URLs whose host is a bracketed IPv6 address', () => {
    expect(
      findExternalReferences(
        '<img src="//[2001:db8::1]/logo.png"><link href=//[::1]:8080/a.css>' +
          '<img srcset="./a.png 1x, //[2001:db8::2]/b.png 2x">',
      ),
    ).toEqual(['//[2001:db8::1]/logo.png', '//[::1]:8080/a.css', '//[2001:db8::2]/b.png']);
  });

  it('ignores a bracket after // that is not an IPv6 host', () => {
    expect(findExternalReferences('const s="//[x]";const t="//[]";')).toEqual([]);
  });

  it('finds protocol-relative URLs in unquoted HTML attributes', () => {
    expect(
      findExternalReferences(
        '<link rel=stylesheet href=//cdn.example.test/theme.css><img alt=x src = //img/a.png>',
      ),
    ).toEqual(['//cdn.example.test/theme.css', '//img/a.png']);
  });

  it('finds protocol-relative URLs in every srcset candidate', () => {
    expect(
      findExternalReferences(
        '<img srcset="./small.png 1x, //cdn.example.test/large.png 2x">' +
          '<img srcset=./a.png 1x,//img/b.png 2x>' +
          "<link rel=preload as=image imagesrcset='./c.png 480w, ./d.png 800w,\n  //cdn/e.png 1200w'>",
      ),
    ).toEqual(['//cdn.example.test/large.png', '//img/b.png', '//cdn/e.png']);
  });

  it('ignores local srcset candidates and commas outside srcset', () => {
    expect(
      findExternalReferences('<img srcset="./a.png 1x, ./b.png 2x" alt="a, b">f(a, // note\nb);'),
    ).toEqual([]);
  });

  it('ignores a comment after an assignment outside a tag', () => {
    expect(findExternalReferences('a = 1; b = // note\nc = 2;\n')).toEqual([]);
  });

  it('ignores the SVG namespace URI', () => {
    expect(
      findExternalReferences('document.createElementNS("http://www.w3.org/2000/svg","svg")'),
    ).toEqual([]);
  });

  it('ignores the other XML namespace identifiers in namespace contexts', () => {
    expect(
      findExternalReferences(
        '<html xmlns="http://www.w3.org/1999/xhtml"><svg xmlns:xlink=\'http://www.w3.org/1999/xlink\'>' +
          '<math xmlns=http://www.w3.org/1998/Math/MathML>' +
          'e.setAttributeNS( "http://www.w3.org/XML/1998/namespace","xml:lang","ja");' +
          'e.getAttributeNS(`http://www.w3.org/2000/xmlns/`,"a")',
      ),
    ).toEqual([]);
  });

  it('ignores namespace URIs in escaped xmlns values inside JS strings', () => {
    expect(
      findExternalReferences('el.innerHTML="<svg xmlns=\\"http://www.w3.org/2000/svg\\"></svg>"'),
    ).toEqual([]);
  });

  it('ignores namespace URIs in CSS @namespace rules', () => {
    expect(
      findExternalReferences(
        '@namespace svg url(http://www.w3.org/2000/svg);@namespace "http://www.w3.org/1999/xhtml";',
      ),
    ).toEqual([]);
  });

  it('finds namespace URIs used outside a namespace context', () => {
    expect(
      findExternalReferences(
        '<img src="http://www.w3.org/2000/svg">fetch("http://www.w3.org/1999/xhtml");' +
          'const n="http://www.w3.org/1999/xlink";url(http://www.w3.org/2000/svg)',
      ),
    ).toEqual([
      'http://www.w3.org/2000/svg',
      'http://www.w3.org/1999/xhtml',
      'http://www.w3.org/1999/xlink',
      'http://www.w3.org/2000/svg',
    ]);
  });

  it('finds other URLs on the namespace host', () => {
    expect(
      findExternalReferences(
        '<link href="http://www.w3.org/StyleSheets/Core/Steely">"http://www.w3.org/2000/svg/x.svg"',
      ),
    ).toEqual(['http://www.w3.org/StyleSheets/Core/Steely', 'http://www.w3.org/2000/svg/x.svg']);
  });

  it('ignores relative paths, data URIs, comments, and regexes', () => {
    expect(
      findExternalReferences(
        'import"./assets/a.js";url(data:image/png;base64,AAAA);// a comment\nconst r=/\\/\\//;',
      ),
    ).toEqual([]);
  });
});

describe('formatExternalReferenceError', () => {
  it('lists every file and URL', () => {
    const message = formatExternalReferenceError([
      { fileName: 'assets/a.js', urls: ['https://a.example', 'https://b.example'] },
      { fileName: 'index.html', urls: ['//c.example.com/x'] },
    ]);
    expect(message).toContain('  assets/a.js: https://a.example');
    expect(message).toContain('  assets/a.js: https://b.example');
    expect(message).toContain('  index.html: //c.example.com/x');
  });
});
