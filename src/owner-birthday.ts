import { z } from "zod";
import { type Memory } from "./memory.js";
import { type Localize } from "./assistant-actions.js";

type BirthdayRequest =
  | { kind: "age" | "birthday" | "invalid" }
  | { kind: "set"; value: string }
  | { kind: "forget"; value: "forgotten" };

const months = [
  "января|january|იანვარს?",
  "февраля|february|თებერვალს?",
  "марта|march|მარტს?",
  "апреля|april|აპრილს?",
  "мая|may|მაისს?",
  "июня|june|ივნისს?",
  "июля|july|ივლისს?",
  "августа|august|აგვისტოს?",
  "сентября|september|სექტემბერს?",
  "октября|october|ოქტომბერს?",
  "ноября|november|ნოემბერს?",
  "декабря|december|დეკემბერს?",
];
const two = (s: string | number) => String(s).padStart(2, "0");
function dateParts(body: string) {
  const numeric = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/u.exec(body);
  if (numeric)
    return numeric[4] + "-" + two(numeric[3]) + "-" + two(numeric[1]);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(body)) return body;
  const normalized = body
    .replace(/^(\d{4}) წლის (\d{1,2}) ([ა-ჰ]+)$/u, "$2 $3 $1")
    .replace(/^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/iu, "$2 $1 $3");
  const named = /^(\d{1,2}) (\p{L}+) (\d{4})(?: г| года)?$/iu.exec(normalized);
  if (!named) return;
  const month = months.findIndex((pattern) =>
    new RegExp("^(?:" + pattern + ")$", "iu").test(named[2]),
  );
  if (month >= 0) return named[3] + "-" + two(month + 1) + "-" + two(named[1]);
}

function ageOn(iso: string, today: string) {
  return (
    Number(today.slice(0, 4)) -
    Number(iso.slice(0, 4)) -
    Number(today.slice(5) < iso.slice(5))
  );
}
function valid(iso: string, today: string) {
  return (
    z.iso.date().safeParse(iso).success &&
    iso <= today &&
    ageOn(iso, today) <= 130
  );
}

export function birthdayRequest(
  text: string,
  today: string,
  awaiting = false,
): BirthdayRequest | undefined {
  const q = text
    .trim()
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/\s+/gu, " ")
    .replace(/[.! ]+$/u, "");
  const question = q
    .replace(/[?？! .]+$/u, "")
    .replace(
      /^(?:а |и )?(?:(?:скажи|подскажи|напомни|ты помнишь|помнишь|ты знаешь|знаешь|можешь сказать|tell me|do you remember|do you know|გახსოვს)(?: мне)?[, ]+)?(?:пожалуйста[, ]+)?/iu,
      "",
    );
  if (
    /^(?:сколько (?:же )?мне (?:(?:сейчас|сегодня|уже|полных|исполнилось) )*лет|сколько (?:сейчас )?лет мне|мне сколько лет|сколько (?:сейчас|сегодня) мне лет|какой у меня (?:сейчас )?возраст|(?:какой |каков )?мой возраст|how old (?:am i|i am)|what(?:'s| is) my age|რამდენი წლის ვარ)(?: сейчас| сегодня| на сегодня| на данный момент| today| now| მე)?$/iu.test(
      question,
    )
  )
    return { kind: "age" };
  if (
    /^(?:когда (?:я родил(?:ся|ась)|у меня (?:день рождения|др)|мой день рождения)|(?:какая )?(?:у меня |моя )?дата (?:моего )?рождения|(?:мой |мою )?(?:день|дату) рождения|какого (?:я )?года (?:я )?рождения|в каком году я родил(?:ся|ась)|когда у меня д[.]?р|when (?:was i born|is my birthday)|what(?:'s| is) my (?:birthday|date of birth)|როდის დავიბადე|როდის მაქვს დაბადების დღე)$/iu.test(
      question,
    )
  )
    return { kind: "birthday" };
  if (/[?？]/u.test(q)) return;
  if (
    /^(?:забудь (?:мою )?дату рождения|forget my (?:date of birth|birthday)|დაივიწყე ჩემი დაბადების თარიღი)$/iu.test(
      q,
    )
  )
    return { kind: "forget", value: "forgotten" };
  const line = q
    .replace(
      /^(?:запомни(?:те)?|сохрани в памяти|запиши в память|remember|დაიმახსოვრე|нет|поправка)[,: ]+(?:(?:что|that|რომ) )?/iu,
      "",
    )
    .replace(/[,! .]+(?:запомни(?: это)?|remember (?:it|this))$/iu, "");
  const declaration =
    /^(?:я родил(?:ся|ась)|моя (?:настоящая )?дата рождения|мою дату рождения|мой день рождения|у меня день рождения|(?:исправь|измени) (?:мою )?дату рождения на|i was born(?: on)?|my (?:date of birth|birthday)(?: is)?|(?:მე )?დავიბადე|ჩემი დაბადების თარიღია)[\s,:—–-]+(.+)$/iu.exec(
      line,
    );
  const short =
    awaiting || line !== q
      ? /^(?:дата рождения|родил(?:ся|ась))[\s,:—–-]+(.+)$/iu.exec(line)
      : undefined;
  const georgian = /^(?:მე )?(.+) დავიბადე$/u.exec(line);
  if (!declaration && !short && !georgian && !awaiting) return;
  const body = declaration?.[1] ?? short?.[1] ?? georgian?.[1] ?? line;
  const date = dateParts(body.replace(/ (?:года|г)$/iu, ""));
  if (!date)
    return /^\d{1,4}[.\-/]\d{1,2}[.\-/]\d{1,4}$/u.test(body)
      ? { kind: "invalid" }
      : undefined;
  return valid(date, today)
    ? { kind: "set", value: date }
    : { kind: "invalid" };
}

// Only an active owner statement can be the source of this private field.
// Legacy recovery is read-only, with no change to searchable/private flags.
async function ownerBirthday(m: Memory, today: string) {
  const [saved] = await m.rows(
    "SELECT id,json_extract(meta,'$.ownerBirthday') AS value FROM messages WHERE owner_id='local' AND active=1 AND private=1 AND json_extract(meta,'$.kind')='user' AND json_extract(meta,'$.ownerBirthday') IS NOT NULL ORDER BY rowid DESC LIMIT 1",
  );
  if (saved)
    return {
      id: saved.id,
      date: valid(String(saved.value), today) ? String(saved.value) : undefined,
    };
  const legacy = await m.rows(
    "SELECT id,body FROM messages WHERE owner_id='local' AND active=1 AND json_extract(meta,'$.kind')='user' AND external_id LIKE 'chat.%' AND coalesce(json_extract(meta,'$.archived'),0)=0 AND json_extract(meta,'$.memoryProject') IS NULL AND coalesce(json_extract(meta,'$.financialContext'),0)=0 AND length(body)<=120 AND body GLOB '*[0-9][0-9][0-9][0-9]*' AND (body LIKE '%родил%' OR body LIKE '%рождени%' OR body LIKE '%born%' OR body LIKE '%birthday%' OR body LIKE '%date of birth%' OR body LIKE '%დავიბადე%' OR body LIKE '%დაბადების თარიღი%') ORDER BY rowid DESC",
  );
  for (const row of legacy) {
    const fact = birthdayRequest(String(row.body), today);
    if (fact?.kind === "set") return { id: row.id, date: fact.value };
  }
  return;
}

export async function birthdayAnswer(
  m: Memory,
  request: BirthdayRequest,
  today: string,
  id: string,
  t: Localize,
) {
  if (request.kind === "invalid")
    return {
      body: t(
        "Не сохранил. Проверьте дату рождения и укажите её в формате ДД.ММ.ГГГГ.",
        "Not saved. Check the date and use YYYY-MM-DD.",
        "არ შენახულა. გადაამოწმეთ თარიღი და მიუთითეთ ფორმატით YYYY-MM-DD.",
      ),
      topic: "birth-needed",
    };
  const profile = await ownerBirthday(m, today);
  if (request.kind === "set" || request.kind === "forget") {
    if (
      profile?.id !== id ||
      profile.date !== (request.kind === "set" ? request.value : undefined)
    )
      return {
        body: t(
          "Не удалось подтвердить изменение даты рождения.",
          "I could not verify the change.",
          "ცვლილება ვერ დადასტურდა.",
        ),
        topic: "birth",
      };
    if (request.kind === "forget")
      return {
        body: t(
          "Больше не использую дату рождения. История сообщений сохранена.",
          "I no longer use your birth date. Chat history remains.",
          "დაბადების თარიღს აღარ გამოვიყენებ. მიმოწერა შენახულია.",
        ),
        topic: "birth",
      };
  }
  if (!profile?.date)
    return {
      body: t(
        "Уточните вашу дату рождения в формате ДД.ММ.ГГГГ, и я запомню её.",
        "What is your date of birth? Use YYYY-MM-DD.",
        "მიუთითეთ დაბადების თარიღი ფორმატით YYYY-MM-DD.",
      ),
      topic: "birth-needed",
    };
  const iso = profile.date;
  const age = ageOn(iso, today);
  const years =
    age % 100 >= 11 && age % 100 <= 14
      ? "лет"
      : age % 10 === 1
        ? "год"
        : [2, 3, 4].includes(age % 10)
          ? "года"
          : "лет";
  const date = iso.split("-").reverse().join(".");
  const sentence = t(
    "Вам " + age + " " + years + ".",
    "You are " + age + " " + (age === 1 ? "year" : "years") + " old.",
    "თქვენ " + age + " წლის ხართ.",
  );
  return {
    topic: "birth",
    body:
      request.kind === "set"
        ? t(
            "✅ Запомнил вашу дату рождения — " + date + ".",
            "✅ Saved your birth date — " + iso + ".",
            "✅ დაბადების თარიღი შენახულია — " + date + ".",
          ) +
          "\n" +
          sentence
        : request.kind === "birthday"
          ? t(
              "🎂 Ваша дата рождения — " + date + ".",
              "🎂 Your date of birth is " + iso + ".",
              "🎂 თქვენი დაბადების თარიღია " + date + ".",
            )
          : "🎂 " + sentence,
  };
}
