export const escapeChat = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );

// Also handle older saved replies containing an appended source list.
export function answerText(text: string): string {
  if (text.includes("\x60")) {
    return text
      .split(/(\x60{3}[\s\S]*?(?:\x60{3}|$)|\x60[^\x60\n]*\x60)/gu)
      .map((part, i) => (i % 2 ? part : cleanProse(part)))
      .join("")
      .trim();
  }
  return cleanProse(text).trim();
}

function cleanProse(text: string) {
  return text
    .replace(
      /\n+(?:#{1,6}\s*)?\**(?:Источники|Поиск Google|Sources|წყაროები)\**:?[ \t]*\n(?=[\s\S]*https?:\/\/)[\s\S]*$/iu,
      "",
    )
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]*\)/giu, (_, label: string) =>
      /^(?:https?:\/\/|(?:[\w-]+\.)+\w{2,}\/?$)/iu.test(label) ? "" : label,
    )
    .replace(/(?:\s*[(<])?https?:\/\/[^\s<>)\]]+[)>]?/giu, "")
    .replace(/(?<=\S)[ \t]+\[\d+(?:,\s*\d+)*\](?=[.,!? \n]|$)/gu, "")
    .replace(/^[ \t]*[•*-][ \t]*$/gmu, "")
    .replace(/[ \t]+([.,!?])/gu, "$1")
    .replace(/\n{3,}/gu, "\n\n");
}

export function googleSuggestions(
  value: unknown,
): { title: string; url: string }[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => {
      if (
        typeof item?.title !== "string" ||
        !item.title.trim() ||
        typeof item.url !== "string" ||
        !URL.canParse(item.url)
      )
        return false;
      const url = new URL(item.url);
      return (
        url.protocol === "https:" &&
        /^(?:www\.)?google\.com$/iu.test(url.hostname) &&
        !url.username &&
        !url.password &&
        url.pathname === "/search"
      );
    })
    .slice(0, 5);
}

export function chatHtml(text: string, web = false): string {
  const inline = (line: string, depth = 0): string => {
    if (depth > 3) return escapeChat(line);
    const tokens =
      /\[([^\]\n]+)\]\((https?:\/\/[^\s<>]+?)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?<!\w)_([^_\n]+)_(?!\w)|(https?:\/\/[^\s<>]+[^\s<>.,!?;:])/giu;
    let html = "";
    let end = 0;
    for (const match of line.matchAll(tokens)) {
      html += escapeChat(line.slice(end, match.index));
      end = match.index + match[0].length;
      const href = match[2] ?? match[8];
      if (href) {
        const url = URL.canParse(href) ? new URL(href) : null;
        if (
          !url ||
          url.username ||
          url.password ||
          !["http:", "https:"].includes(url.protocol)
        ) {
          html += escapeChat(match[0]);
          continue;
        }
        const technical = url.pathname.includes("grounding-api-redirect");
        const label = match[1] ?? (technical ? "Источник Google" : href);
        html +=
          '<a href="' +
          escapeChat(href) +
          '"' +
          (web ? ' target="_blank" rel="noopener noreferrer"' : "") +
          ">" +
          escapeChat(label) +
          "</a>";
      } else if (match[3]) html += "<code>" + escapeChat(match[3]) + "</code>";
      else if (match[4] || match[5])
        html += "<b>" + inline(match[4] ?? match[5], depth + 1) + "</b>";
      else html += "<i>" + inline(match[6] ?? match[7], depth + 1) + "</i>";
    }
    return html + escapeChat(line.slice(end));
  };
  return text
    .split(/(```[^\n`]*\n[\s\S]*?(?:```|$))/g)
    .map((part, index) =>
      index % 2
        ? "<pre><code>" +
          escapeChat(part.replace(/^```[^\n]*\n|\n?```$/g, "")) +
          "</code></pre>"
        : part
            .split("\n")
            .map((line) => {
              const heading = /^#{1,6}\s+(.+)$/u.exec(line);
              return heading
                ? "<b>" + inline(heading[1]) + "</b>"
                : inline(line.replace(/^\s*[-*+]\s+/u, "• "));
            })
            .join("\n"),
    )
    .join("");
}
