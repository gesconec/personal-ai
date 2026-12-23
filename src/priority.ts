import { Local } from "./local.js";
import { Memory } from "./memory.js";
import { localModel } from "./e5.js";
import assert from "node:assert/strict";

const rows = [
  [
    "Запасные ключи от квартиры в серой коробке.",
    "Где ключи от квартиры?",
    "Where are the spare keys to my apartment?",
    "სად არის ბინის სათადარიგო გასაღებები?",
  ],
  [
    "My car keys are at the garage.",
    "Где ключи от машины?",
    "Where did I leave my car keys?",
    "სად არის მანქანის გასაღები?",
  ],
  [
    "სტომატოლოგთან ვიზიტი პარასკევს მაქვს.",
    "Когда мне к стоматологу?",
    "When is my dental appointment?",
    "როდის მივდივარ სტომატოლოგთან?",
  ],
  [
    "Мне перенесли приём у кардиолога на среду.",
    "Когда я иду к кардиологу?",
    "When do I see my cardiologist?",
    "როდის მაქვს ვიზიტი კარდიოლოგთან?",
  ],
  [
    "The wedding photos are on a flash drive.",
    "Где свадебные фотографии?",
    "Where are the wedding pictures?",
    "სად არის ქორწილის ფოტოები?",
  ],
  [
    "ოჯახის ფოტოები გარე დისკზე მაქვს.",
    "Где семейные фотографии?",
    "Where do I keep my family photos?",
    "სად ვინახავ ოჯახის ფოტოებს?",
  ],
  [
    "Раньше я ездил на Vega K3.",
    "Какая у меня была машина раньше?",
    "What was my previous car?",
    "რა მანქანა მყავდა ადრე?",
  ],
  [
    "I currently drive an Orion M7.",
    "Какая у меня сейчас машина?",
    "What is my current car?",
    "რა მანქანა მყავს ახლა?",
  ],
  [
    "ჩემი ძმაა გიორგი.",
    "Как зовут моего брата?",
    "What is my brother's name?",
    "ვინ არის ჩემი ძმა?",
  ],
  [
    "Мою сестру зовут Лина.",
    "Кто моя сестра?",
    "Who is my sister?",
    "რა ჰქვია ჩემს დას?",
  ],
  [
    "I left my reading glasses at the library.",
    "Где я оставил очки для чтения?",
    "Where did I leave my reading glasses?",
    "სად დავტოვე საკითხავი სათვალე?",
  ],
  [
    "მზის სათვალე ბათუმში ვიყიდე.",
    "Где я купил солнечные очки?",
    "Where did I buy my sunglasses?",
    "სად ვიყიდე მზის სათვალე?",
  ],
];
const languages = ["ru", "en", "ka"];
const m = new Memory(new Local(), localModel());
if (!m.ai.embed) throw Error("local model missing");
for (const [i, [body]] of rows.entries()) await m.save({ key: "p" + i, body });
while (await m.work()) {}
assert.equal(
  (await m.rows("SELECT id FROM jobs WHERE state!='done'")).length,
  0,
);
const ids = (await m.rows("SELECT id FROM messages ORDER BY rowid")).map(
  (r) => r.id,
);
for (const mode of ["lexical", "mixed"]) {
  const misses: string[] = [];
  const top = [0, 0, 0],
    third = [0, 0, 0];
  for (const [i, row] of rows.entries())
    for (const [j, lang] of languages.entries()) {
      const result = await m.search({ mode, query: row[j + 1] });
      const pos = result.sources.findIndex((r) => r.id === ids[i]);
      if (pos === 0) top[j]++;
      else
        misses.push(
          languages[i % 3] +
            "->" +
            lang +
            " #" +
            i +
            " first #" +
            ids.indexOf(result.sources[0]?.id),
        );
      if (pos >= 0 && pos < 3) third[j]++;
    }
  console.log({ mode, n: 36, top, third, misses });
}
const db = new Memory(new Local());
let total = 0,
  correct = 0;
for (let i = 0; i < 60; i++) {
  const num = 4750 + i;
  const yes = [
    `Заказ ${num} получен`,
    `Order ${num} was delivered`,
    `შეკვეთა ${num} მივიღე`,
  ][i % 3];
  const no = [
    `Заказ ${num} отменён`,
    `Order ${num} was cancelled`,
    `შეკვეთა ${num} გაუქმებულია`,
  ][i % 3];
  const delivered = await db.save({ key: "d" + i, body: yes });
  await db.save({ key: "c" + i, body: no });
  for (const query of [
    `Получен ли заказ ${num}?`,
    `Was order ${num} delivered?`,
    `მივიღე შეკვეთა ${num}?`,
  ]) {
    total++;
    if ((await db.search({ query })).sources[0]?.id === delivered.id) correct++;
  }
}
console.log({ delivery: correct, total });
