// キャンバスに文章を流し込むための折り返し。グラスの中の板は HTML を使えないので自分で並べる。
const NOT_HEAD = "、。，．・：；？！）」』】〉》ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々％℃,.!?:;)]}%";
const NOT_TAIL = "（「『【〈《([{";
const isWord = (c) => /[0-9A-Za-z.,\-–+/°²³%]/.test(c);

export function wrap(text, maxW, measure) {
  // 英数字は単語ごと、かな漢字は 1 文字ごとに切れる
  const parts = [];
  for (const ch of text) {
    const last = parts[parts.length - 1];
    if (last && isWord(ch) && isWord(last[last.length - 1])) parts[parts.length - 1] += ch;
    else if (last && (NOT_HEAD.includes(ch) || NOT_TAIL.includes(last[last.length - 1]))) parts[parts.length - 1] += ch;
    else parts.push(ch);
  }
  const lines = [];
  let line = "";
  for (const p of parts) {
    if (line && measure(line + p) > maxW) { lines.push(line.trimEnd()); line = p === " " ? "" : p; } else line += p;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

export function clip(text, maxW, measure) {
  if (measure(text) <= maxW) return text;
  let t = text;
  while (t && measure(`${t}…`) > maxW) t = t.slice(0, -1);
  return `${t}…`;
}
