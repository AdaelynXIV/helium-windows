// Copyright 2026 The Helium Authors
// You can use, redistribute, and/or modify this source code under
// the terms of the GPL-3.0 license that can be found in the LICENSE file.

// Decides whether text mentions a muted word. A muted word matches where a
// word starts, and also matches longer words that begin with it, so
// "fortnite" matches "Fortnite", "fortnites", "#FortniteFest", "PlayFortnite",
// "Fort-nite", "F0RTNITE" and "fortniiite", but "art" doesn't match "start".
// Words of up to three letters only match whole words (and their plurals), so
// that muting "art" doesn't also hide "article".

var foxiumMatcher = (() => {
  // Characters that are often swapped for a letter.
  const LOOKALIKES = {
    a: 'a4@', b: 'b8', e: 'e3', g: 'g9', i: 'i1!|', l: 'l1|', o: 'o0',
    s: 's5$', t: 't7+', z: 'z2',
  };
  // What may sit between the letters of a word: "fort-nite", "f.o.r.t".
  const JOINER = String.raw`[\s\-_.'’·•*]?`;

  const escapeClass = (chars) => chars.replace(/[\\\]^-]/g, '\\$&');

  // Lowercase, without accents: "Fórtnite" becomes "fortnite".
  const fold = (text) =>
      text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

  // Splits joined words at capitals, so "PlayFortnite" also starts a word at
  // "Fortnite". Has to happen before folding to lowercase.
  const splitCamelCase = (text) =>
      text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');

  const toPattern = (word) => {
    const letters = Array.from(fold(word).trim()).filter(
        (c) => !/[\s\-_.'’·•*#@]/u.test(c) || c === ' ');
    const parts = [];
    for (const c of letters) {
      if (c === ' ') {
        // Words of a phrase may be separated by anything that isn't a letter.
        parts.push(String.raw`[^\p{L}\p{N}]*`);
        continue;
      }
      const chars = LOOKALIKES[c] || c;
      // "+" so that stretched words ("fortniiite") still match.
      parts.push(`[${escapeClass(chars)}]+`, JOINER);
    }
    // Drop the trailing joiner.
    if (parts.length && parts[parts.length - 1] === JOINER) {
      parts.pop();
    }
    if (!parts.length) {
      return null;
    }
    const letterCount = letters.filter((c) => c !== ' ').length;
    const ending = letterCount <= 3 ? String.raw`(?:e?s)?(?![\p{L}\p{N}])` : '';
    return String.raw`(?<![\p{L}\p{N}])(?:` + parts.join('') + ')' + ending;
  };

  // Returns a function that, given some text, returns the first muted word it
  // mentions, or null.
  const compile = (words) => {
    const entries = [];
    for (const word of words) {
      const pattern = toPattern(word);
      if (pattern) {
        entries.push({word, regex: new RegExp(pattern, 'u')});
      }
    }
    return (text) => {
      if (!text || !entries.length) {
        return null;
      }
      const prepared = fold(splitCamelCase(text));
      for (const {word, regex} of entries) {
        if (regex.test(prepared)) {
          return word;
        }
      }
      return null;
    };
  };

  return {compile, fold};
})();
