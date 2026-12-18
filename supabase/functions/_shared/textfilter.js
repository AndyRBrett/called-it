// Text filter for what one player types and others read (App Store guideline
// 1.2): nicknames, room names, challenge stakes, bold calls and roast angles.
//
// It blocks slurs and hate or abuse terms, not swearing: the app is for
// adults and its roasts are uncensored by design. Three copies hold one rule:
// this file (ai-breakdown's roast angle), the `// text-filter:start` block in
// index.html (the app's own check, so a player gets a message instead of a
// refused write), and public.text_objectionable() in
// 0039_text_filter.sql (the database's, which every write passes). check:filter
// holds all three to the same lists and the same answers.
//
// The word lists are ROT13 so the source doesn't print them.
//
// How a text is read: lower case, common accents dropped, look-alike digits
// and symbols read as letters (0 o, 1 i, 3 e, 4 a, 5 s, 7 t, @ a, $ s, ! i,
// | i), then split into words on anything that isn't a letter.
//  - A word matches a term exactly, with an s or es on the end, or, for a
//    word that has doubled letters, after squeezing both down to single
//    letters when the term is still 4 or more letters ("faaaggot"). A word
//    with no doubled letters is never squeezed, so "Niger" stays a word.
//  - The strong terms also match anywhere in the text with the gaps taken
//    out ("n i g g e r", "xxniggerxx").

const ROT = "avttre avttn avttnu avtyrg fnaqavttre puvax tbbx fcvp fcvpx jrgonpx ornare xvxr xlxr pbba wvtnobb cbepuzbaxrl enturnq gbjryurnq cnxv puvanzna mvccreurnq qntb urro tbyyvjbt snttbg snt qlxr genaal furznyr ergneq ergneqrq gneq encr encrq encvfg crqb crqbcuvyr cnrqb cnrqbcuvyr zbyrfgre anmv uvgyre urvy xxx fvrturvy juvgrcbjre";
const ROT_STRONG = "avttre avttn snttbg jrgonpx cbepuzbaxrl wvtnobb fvrturvy juvgrcbjre mvccreurnq gbjryurnq enturnq crqbcuvyr cnrqbcuvyr";

const rot13 = s => s.replace(/[a-z]/g, c => String.fromCharCode((c.charCodeAt(0) - 97 + 13) % 26 + 97));
const FROM = "áàâäãåéèêëíìîïóòôöõúùûüñçÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÑÇ013457@$!|";
const TO = "aaaaaaeeeeiiiiooooouuuuncaaaaaaeeeeiiiiooooouuuuncoieastasii";
const squeeze = s => s.replace(/(.)\1+/g, "$1");
export const TF_TERMS = ROT.split(" ").map(rot13);
export const TF_STRONG = ROT_STRONG.split(" ").map(rot13);

export function tfNormal(t) {
  let out = "";
  for (const ch of String(t ?? "").toLowerCase()) {
    const i = FROM.indexOf(ch);
    out += i < 0 ? ch : TO[i];
  }
  return out;
}

// true when the text holds a blocked term.
export function textObjectionable(t) {
  const words = tfNormal(t).split(/[^a-z]+/).filter(Boolean);
  if (!words.length) return false;
  for (const w of words) {
    const sw = squeeze(w);
    for (const term of TF_TERMS) {
      if (w === term || w === term + "s" || w === term + "es") return true;
      const st = squeeze(term);
      if (sw !== w && st.length >= 4 && (sw === st || sw === st + "s")) return true;
    }
  }
  const joined = words.join("");
  return TF_STRONG.some(s => joined.includes(s));
}
