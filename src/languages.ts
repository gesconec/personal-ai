import { Local } from "./local.js";
import { Memory } from "./memory.js";
import { localModel } from "./e5.js";
const m = new Memory(new Local(), localModel());
if (!m.ai.embed) throw Error("model missing");
const corpus = [
  "Запасные ключи от квартиры лежат в красной коробке на кухне.",
  "Ключ от автомобиля я оставил у механика.",
  "Врач перенёс мой приём к стоматологу на пятницу.",
  "Очки для чтения я забыл в библиотеке.",
  "На завтрак я люблю овсянку с ягодами.",
  "Вчера я поменял масло в двигателе.",
  "The vet vaccinated my dog against rabies.",
  "Mi pasaporte está en la caja fuerte del hotel.",
  "東京まで新幹線で行きました。",
  "اشتريت حاسوباً محمولاً جديداً للعمل.",
  "J’ai réservé une chambre avec vue sur la mer.",
  "Семейные фотографии храню на внешнем диске.",
];
const cases: [string, number, string][] = [
  ["en", 0, "Where are the spare keys to my apartment?"],
  ["de", 1, "Wer hat meinen Autoschlüssel?"],
  ["es", 2, "¿Cuándo es mi cita con el dentista?"],
  ["zh", 3, "我把阅读眼镜忘在哪里了？"],
  ["fr", 4, "Que dois-je manger habituellement le matin ?"],
  ["ja", 5, "車のエンジンオイルを交換したのはいつ？"],
  ["ru", 6, "От какой болезни привили мою собаку?"],
  ["ar", 7, "أين جواز سفري؟"],
  ["ko", 8, "도쿄에 어떻게 갔나요?"],
  ["pt", 9, "Qual equipamento comprei para trabalhar?"],
  ["tr", 10, "Otel odamın manzarası nasıl?"],
  ["it", 11, "Dove conservo le foto della famiglia?"],
  ["ka", 0, "სად არის ბინის სათადარიგო გასაღებები?"],
  ["hi", 6, "मेरे कुत्ते को कौन सा टीका लगा था?"],
  ["uk", 7, "Де зберігається мій паспорт?"],
  ["el", 8, "Πώς ταξίδεψα στο Τόκιο;"],
];
if (process.argv.includes("--new")) {
  corpus.push(
    "Ветеринар сделал моей кошке прививку от бешенства.",
    "Der Zug nach Berlin fährt um neun Uhr ab.",
    "Les photos du mariage sont sur une clé USB.",
    "На ужин люблю рис с овощами.",
    "Резервный ключ от машины у сестры.",
    "My hotel room in Prague faces the park.",
    "El dentista de mi hijo lo recibe el lunes.",
    "Паспорт моей дочери лежит в письменном столе.",
    "Купил планшет для учёбы.",
    "Билет на самолёт до Токио я вернул.",
  );
  cases.splice(
    0,
    cases.length,
    ["nl", 12, "Welk vaccin kreeg mijn kat?"],
    ["sv", 13, "När avgår tåget till Berlin?"],
    ["en", 14, "Where did I save the wedding pictures?"],
    ["fi", 15, "Mitä syön mielelläni illalliseksi?"],
    ["es", 16, "¿Quién tiene la copia de la llave del coche?"],
    ["zh", 17, "我在布拉格的酒店房间能看到什么？"],
    ["ru", 18, "В какой день у сына приём у зубного врача?"],
    ["fr", 19, "Où se trouve le passeport de ma fille ?"],
    ["vi", 20, "Tôi đã mua thiết bị gì để học?"],
    ["de", 21, "Welchen Flug nach Japan habe ich storniert?"],
    ["ar", 5, "متى غيرت زيت المحرك؟"],
    ["ja", 7, "自分のパスポートはホテルのどこに保管していますか？"],
    ["pl", 11, "Gdzie przechowuję rodzinne zdjęcia?"],
    ["id", 8, "Kendaraan apa yang saya gunakan untuk pergi ke Tokyo?"],
    ["it", 2, "Quando è il mio appuntamento dal dentista?"],
    ["pt", 6, "Qual vacina tomou o meu cachorro?"],
  );
}
const ids: string[] = [];
for (const [i, body] of corpus.entries())
  ids.push(String((await m.save({ key: String(i), body })).id));
while (await m.work()) {}
if ((await m.rows("SELECT * FROM jobs WHERE state!='done'")).length)
  throw Error("indexing failed");
for (const mode of ["lexical", "semantic", "mixed"]) {
  let top1 = 0,
    top3 = 0;
  const misses = [];
  for (const [lang, index, query] of cases) {
    const r = await m.search({ mode, query });
    if (r.partial.length) throw Error(r.partial.join());
    const rank = r.sources.findIndex((s) => s.id === ids[index]);
    if (rank === 0) top1++;
    else misses.push([lang, rank + 1]);
    if (rank >= 0 && rank < 3) top3++;
  }
  console.log({ mode, n: cases.length, top1, top3, misses });
}
