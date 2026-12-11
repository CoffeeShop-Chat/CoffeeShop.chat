/**
 * HTML codes in imported trivia text. Open Trivia DB returns text with codes
 * like `&ouml;`; the old decoder knew only 14 of them, so "L&ouml;ffel" reached
 * players (production QC, 2026-12-11). This decoder covers numeric codes, all
 * Latin-1 letters and the usual punctuation; anything still encoded afterwards
 * is refused by the importers (`hasHtmlEntity`) rather than shown to players.
 */

// Latin-1 (U+00A0–U+00FF) entity names, in code-point order.
const LATIN1 = (
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr ' +
  'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ' +
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml ' +
  'eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
).split(' ');

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚',
  ldquo: '“', rdquo: '”', bdquo: '„', hellip: '…', bull: '•',
  euro: '€', trade: '™', prime: '′', Prime: '″', dagger: '†',
  OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ',
  zwnj: '‌', zwj: '‍', lrm: '‎', rlm: '‏', thinsp: ' ',
  ensp: ' ', emsp: ' ', pi: 'π', alpha: 'α', beta: 'β', deg: '°',
};
LATIN1.forEach((name, i) => { NAMED[name] = String.fromCharCode(0xa0 + i); });

const ENTITY = /&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/g;

export function decodeHtmlEntities(text: string): string {
  return text.replace(ENTITY, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED[body] ?? match;
  });
}

/** True when the text still contains an HTML code (an unknown one, or one never decoded). */
export function hasHtmlEntity(text: string): boolean {
  return new RegExp(ENTITY.source).test(text);
}
