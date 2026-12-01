const languageCodes = "af am ar as az be bg bn bs ca cs cy da de el en es et eu fa fi fil fr ga gd gl gu ha haw he hi hr ht hu hy id is it ja ka kk km kn ko ku ky lo lt lv mk ml mn mr ms mt my ne nl no or pa pl ps pt ro ru sah sd sh si sk sl so sq sr sv sw ta te tg th tk tl tlh tr uk ur uz vi xh yi yo yue zh zu".split(" ");
const displayNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
const names = new Map(languageCodes.flatMap(code => {
  const name = displayNames.of(code);
  return name && name !== code ? [[name.toLowerCase(), code]] : [];
}));
for (const [label, code] of [["български", "bg"], ["mandarin", "zh"], ["farsi", "fa"], ["kiswahili", "sw"],
  ["haitian creole", "ht"], ["scots gaelic", "gd"], ["tagalog", "tl"], ["cantonese", "yue"]]) {
  names.set(label, code);
}
const codes = new Set(languageCodes);

export function languageCode(value) {
  const key = value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  return names.get(key) ?? (codes.has(key) ? key : null);
}

const orderedNames = [...names.keys()].sort((a, b) => b.length - a.length);

export function languageLabel(code) {
  return displayNames.of(code) ?? code;
}

export function languageNamePrefix(value) {
  const text = value.trimStart();
  const name = orderedNames.find(label => text.startsWith(label) && !/^\p{L}/u.test(text.slice(label.length)));
  if (!name) return null;
  return { code: names.get(name), rest: text.slice(name.length) };
}
