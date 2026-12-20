export function publicationCopyText(text) {
  const fenced = text.trim().match(/^```(?:text|plaintext)?[ \t]*\n([\s\S]*?)\n```[ \t]*$/);
  if (fenced) return { copy: fenced[1] };

  const lines = text.trim().replace(/\n[ \t]*---[ \t]*$/, '').trimEnd().split('\n');
  const field = /^(?:#{3,6} +|[-*] +)?(?:\*\*)?(发布标题|标题|发布正文|正文文案|正文|发布标签|话题标签|标签)(?:[（(][^）)]+[）)])?(?:\*\*)?(?:[（(][^）)]+[）)])?(?:[：:]\s*|[ \t　]+|$)(.*)$/;
  const titleIndex = lines.findIndex(line => ['标题', '发布标题'].includes(line.match(field)?.[1]));
  const bodyIndex = lines.findIndex((line, index) => index > titleIndex && ['正文', '正文文案', '发布正文'].includes(line.match(field)?.[1]));
  const tagIndex = lines.findIndex((line, index) => index > bodyIndex && ['标签', '话题标签', '发布标签'].includes(line.match(field)?.[1]));
  const tagsOnLastLine = /^#[^\s#]+(?:\s+#[^\s#]+)*$/;
  if (titleIndex < 0 || bodyIndex < 0) {
    if (!lines[1]?.trim() && lines.length >= 4 && tagsOnLastLine.test(lines.at(-1))) {
      return { copy: `${lines[0]}\n\n${lines.slice(2, -1).join('\n').trim()}\n${lines.at(-1)}` };
    }
    return null;
  }

  // Older plans use bold labels, Markdown subheadings, or indented list fields.
  const tagsStart = tagIndex < 0 ? lines.length - 1 : tagIndex;
  const fieldText = (start, end) => [
    lines[start].match(field)[2], ...lines.slice(start + 1, end),
  ].map(line => line.trimStart()).join('\n').trim();
  const title = fieldText(titleIndex, bodyIndex).replace(/^`([^`]+)`$/, '$1');
  const body = fieldText(bodyIndex, tagsStart);
  const tags = (tagIndex < 0 ? lines[tagsStart] : fieldText(tagsStart, lines.length)).replaceAll('`', '').trim();
  if (!title || title.includes('\n') || !body || !tagsOnLastLine.test(tags)) return null;
  return { copy: `${title}\n\n${body}\n${tags}`, before: lines.slice(0, titleIndex).join('\n') };
}

export function publicationCopies(text) {
  const copies = [];
  for (const section of text.replace(/\r\n/g, '\n').split(/(?=^#{1,2}[ \t]+)/m)) {
    const heading = section.match(/^##[ \t]+(?:[一二三四五六七八九十]+、)?(TikTok US|抖音|小红书|(?:微信)?视频号|B *站)(?:[（(].*?[）)])?[ \t]*\n/);
    if (!heading) continue;
    const copy = publicationCopyText(section.slice(heading[0].length))?.copy.trim();
    if (copy) copies.push({ platform: heading[1], copy });
  }
  return copies.sort((a, b) => priority(a.platform) - priority(b.platform));
}

function priority(platform) {
  return platform === '抖音' ? 0 : platform === '小红书' ? 1 : 2;
}
