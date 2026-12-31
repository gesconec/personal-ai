// Project names are explicit. Never guess a project from a nearby person's name.
export const projectLabel = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

export function namedProject(text: string) {
  const quoted = text.match(
    /(?:проект\p{L}*|\bproject|პროექტ\p{L}*)\s+[«"“]([^»"”\n]{1,80})[»"”]/iu,
  );
  const label =
    quoted?.[1] ??
    text.match(/^(?:проект|project|პროექტი)\s+([^:\n?]{1,65})\s*:/iu)?.[1];
  return label ? projectLabel(label) : undefined;
}
export function historicalQuestion(text: string) {
  return /истори|раньше|прежн|прошл[аыое]|с чего начал|(?:дн\p{L}*|недел\p{L}*|месяц\p{L}*|год\p{L}*|лет)\s+назад|\b(?:previous|before|historical|used to|ago|last year|last month)\b|ადრე|ისტორია|წინ(?!\p{L})/iu.test(
    text,
  );
}
const remember =
  /^(?:пожалуйста[,\s]+)?(?:запомни(?:те)?|сохрани в памяти|запиши в память|(?:please )?remember|დაიმახსოვრე)(?!\p{L})[\s,:—-]*(?:(?:что|that|რომ)\s+)?/iu;
export function rememberRequest(text: string) {
  return (
    remember.test(text) &&
    /\p{L}|\d/u.test(text.replace(remember, "")) &&
    !/[?？]/u.test(text)
  );
}
export function recallRequest(text: string) {
  return /(?:^|[^\p{L}])(?:помнишь|вспомни|вспомнишь|в памяти|напомни мне|я (?:говорил\p{L}*|рассказывал\p{L}*|упоминал\p{L}*|просил\p{L}*|предпочитаю|люблю|забрал\p{L}*|оставил\p{L}*|положил\p{L}*)|мы (?:решили|обсуждали|договорились)|do you remember|i told you|გახსოვს|გაიხსენე)(?!\p{L})/iu.test(
    text,
  );
}
// Use a time cue for past conversations only. Event dates can differ from
// message dates, so never apply this to arbitrary questions about events.
export function recalledMonth(text: string, now: number) {
  if (
    !/(?:говорил|писал|обсуждал|упоминал|рассказывал|просил|мы решили|мы договорились|i told you|we discussed|განვიხილეთ)/iu.test(
      text,
    )
  )
    return null;
  const match = text.match(
    /(?:^|\s)(\d{1,3}|три|шесть|three|six|სამი|ექვსი)\s+(?:месяц\p{L}* назад|months? ago|თვის წინ)/iu,
  );
  const months = match
    ? /^\d+$/u.test(match[1])
      ? Number(match[1])
      : /три|three|სამი/iu.test(match[1])
        ? 3
        : 6
    : /год назад|a year ago|ერთი წლის წინ/iu.test(text)
      ? 12
      : 0;
  if (!months) return null;
  const date = new Date(now);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months, 1),
  )
    .toISOString()
    .slice(0, 7);
}
export function memoryProfile(text: string, project?: string) {
  if (/^!\p{L}/u.test(text)) return "fact";
  if (
    /[?？]/u.test(text) ||
    /(?:не (?:запоминай|сохраняй|записывай)|do not (?:remember|save)|don't (?:remember|save)|არ დაიმახსოვრო)/iu.test(
      text,
    ) ||
    /(?:^|[^\p{L}])(?:представь|допустим|гипотетически|если бы|шучу|например|возможно|наверное|suppose|imagine|hypothetical|just kidding|maybe|დავუშვათ|ალბათ)(?!\p{L})/iu.test(
      text,
    )
  )
    return null;
  if (rememberRequest(text)) return "fact";
  if (
    /^(?:(?:вчера|сегодня|позавчера|на прошлой неделе|недавно|yesterday|today|last week|გუშინ|დღეს)[,\s]+)?(?:(?:я|мы|i|we|მე)\s+)?(?:забрал|оставил|положил|получил|закончил|встретил|переехал|посетил|подписал|сдал|отправил|записал)(?:а|и)?(?:сь|ся)?(?!\p{L})/iu.test(
      text,
    ) ||
    /^(?:(?:yesterday|today|last week)[,\s]+)?(?:i|we) (?:met|moved|picked up|left|stored|signed|finished|visited|sent)\b|^(?:(?:გუშინ|დღეს|მე)\s+)*(?:შევხვდი|ავიღე|დავტოვე|გავაგზავნე)(?!\p{L})/iu.test(
      text,
    )
  )
    return "event";
  if (
    /(?:^|[^\p{L}])(?:предпочитаю|не люблю|люблю|нравится|prefer|dislike|like to|მირჩევნია|მომწონს)(?!\p{L})/iu.test(
      text,
    )
  )
    return "preference";
  if (
    /^(?:всегда|по умолчанию|в дальнейшем|мой рабочий порядок|always|by default|ყოველთვის)(?!\p{L})/iu.test(
      text,
    )
  )
    return "procedure";
  if (
    project &&
    (/решил|выбрал|переш[её]?л|переходим|использу|движок|стек|готов|цель|договорил|engine|decided|switched|uses|ვიყენებ/iu.test(
      text,
    ) ||
      projectField(text, true))
  )
    return "project";
  if (
    /договорил|мы решили|наша цель|моя цель|планирую|we decided|my goal|our goal|შევთანხმდით|მიზანი/iu.test(
      text,
    )
  )
    return "decision";
  if (
    /(?:^|[^\p{L}])(?:мо[йяёе]|у меня|я живу|меня зовут|my|i live|my name|ჩემი|ვცხოვრობ)(?!\p{L})/iu.test(
      text,
    )
  )
    return "fact";
  return null;
}

const fields = [
  ["движок", "движок|engine|ძრავა"],
  ["стек", "стек|tech stack|ტექნოლოგიური სტეკი"],
  ["база данных", "база данных|database|მონაცემთა ბაზა"],
  ["платформа", "платформа|platform|პლატფორმა"],
  ["репозиторий", "репозиторий|repository|რეპოზიტორია"],
  ["статус", "статус|status|სტატუსი"],
] as const;

function projectField(text: string, explicit: boolean) {
  const value = explicit
    ? text.replace(
        /^(?:проект|project|პროექტი)\s+(?:[«"“][^»"”]+[»"”]|[^:\n]+)\s*:\s*/iu,
        "",
      )
    : text;
  for (const [field, names] of fields) {
    const pattern = explicit
      ? new RegExp(`^(?:${names})\\s*[:—=]\\s*([^?\\n]{1,160})$`, "iu")
      : new RegExp(`(?:^|[^\\p{L}])(?:${names})(?!\\p{L})`, "iu");
    const match = value.match(pattern);
    if (match) return { field, value: match[1]?.trim().replace(/\.$/u, "") };
  }
  return null;
}

export const queriedProjectField = (text: string) =>
  projectField(text, false)?.field;

export function exactProjectFact(body: string, project?: string) {
  if (!project || memoryProfile(body, project) !== "project") return null;
  const explicit = projectField(body, true);
  if (
    explicit?.value &&
    !/^(?:не|not|არ)(?!\p{L})/iu.test(explicit.value) &&
    !historicalQuestion(body)
  )
    return { field: explicit.field, value: explicit.value, quote: body };
  if (
    historicalQuestion(body) ||
    /(?:^|[^\p{L}])(?:не|not|არ)(?!\p{L})/iu.test(body)
  )
    return null;
  const engine = body
    .match(
      /(?:переш[её]?л\p{L}* на|переходим на|движок(?:\s+теперь)?\s*[—:=]?|движке|switched to|engine (?:is|now))\s+([\p{L}\p{N}][\p{L}\p{N}._+-]{1,30})/iu,
    )?.[1]
    ?.replace(/\.+$/u, "");
  return engine &&
    /^(?:unity|godot|unreal|ue5|game maker|gamemaker|defold|bevy|construct|cocos\w*)$/iu.test(
      engine,
    )
    ? { field: "движок", value: engine, quote: body }
    : null;
}
