// Extra search terms only. These signals are never stored as personal facts.
const groups: Record<string, RegExp> = {
  key: /^(?:ключ(?:и|ей|а|ом|ами)?|keys?|გასაღებ.*)$/,
  apartment: /^(?:квартир.*|apartment|flat|ბინა|ბინის|ბინაში)$/,
  vehicle:
    /^(?:машин.*|авто(?:мобил.*)?|ездил[аи]?|cars?|automobile|vehicle|drive|drove|მანქან.*|ავტომობილ.*)$/,
  previous:
    /^(?:раньше|прежн.*|бывш.*|предыдущ.*|previous(?:ly)?|former(?:ly)?|before|ადრე|წინა|ყოფილი|მყავდა)$/,
  current:
    /^(?:сейчас|нынешн.*|текущ.*|current(?:ly)?|now|ახლა|ამჟამად|მყავს)$/,
  dentist: /^(?:стоматолог.*|зубн.*|dentist|dental|სტომატოლოგ.*)$/,
  cardiology: /^(?:кардиолог.*|cardiolog.*|კარდიოლოგ.*)$/,
  photo: /^(?:фото(?:графи.*)?|сним(?:ки|ок)|photos?|pictures?|ფოტო.*)$/,
  family: /^(?:семейн.*|семь[яиею]|family|ოჯახ.*)$/,
  wedding: /^(?:свад.*|wedding|ქორწილ.*)$/,
  brother:
    /^(?:брат(?:а|у|ом|е|ья|ьев)?|brothers?|ძმა(?:ა|ს|ზე|მ)?|ძმის|ძმები)$/,
  sister: /^(?:сестр(?:а|у|е|ы|ой)?|sisters?|დას|დაზე|დის|დები)$/,
  glasses: /^(?:очк[иало].*|glasses|sunglasses|სათვალ.*)$/,
  reading: /^(?:чтени.*|читать|reading|საკითხავ.*)$/,
  sun: /^(?:солн.*|sunglasses|sun|მზის|მზე)$/,
  meeting: /^(?:встреч.*|meeting|შეხვედრ.*)$/,
  passport: /^(?:паспорт.*|passport|პასპორტ.*)$/,
  payment: /^(?:платеж.*|оплат.*|payments?|paid|გადახდ.*)$/,
  oil: /^(?:масл.*|oil|ზეთ.*)$/,
  maintenance:
    /^(?:обслуживан.*|ремонт.*|repair.*|maintenance|შეკეთებ.*|მომსახურებ.*)$/,
};
const latin: Record<string, string> = Object.fromEntries(
  Array.from("აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ").map((c, i) => [
    c,
    "a b g d e v z t i k l m n o p zh r s t u p k gh q sh ch ts dz ts ch kh j h".split(
      " ",
    )[i],
  ]),
);
export function vocabulary(text: string) {
  const tokens = new Set(text.match(/[\p{L}]+/gu) ?? []);
  const signals = new Set<string>();
  for (const token of tokens) {
    if (/^[ა-ჰ]{3,}$/u.test(token))
      signals.add(token.replace(/[ა-ჰ]/gu, (c) => latin[c]));
    for (const [key, pattern] of Object.entries(groups))
      if (pattern.test(token)) signals.add("~" + key);
  }
  // Georgian "და" can mean both "sister" and "and".
  if (/(?:ჩემი და(?:ა)?|და მყავს)(?:$|[^\p{L}])/u.test(text))
    signals.add("~sister");
  return [...signals];
}
export function conceptOverlap(query: string[], body: string) {
  const concepts = new Set(
    vocabulary(body.normalize("NFKC").toLowerCase().replaceAll("ё", "е")),
  );
  return query.filter((token) => concepts.has(token)).length;
}
