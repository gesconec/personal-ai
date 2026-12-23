const orderContext =
  /заказ[\p{L}]*|\b(?:order|shipment|delivery|pedido|envío|commande|livraison|bestellung|lieferung)s?\b|订单|送货/iu;
const completed =
  /(?:получен[а-я]*|доставлен[а-я]*|прибыл[а-я]*|поступил[а-я]*)|\b(?:arrived|received|delivered|llegaron|recibid[oa]s?|livr[ée]e?s?|reçue?s?|zugestellt|eingetroffen)\b|(?:已(?:经)?(?:到达|送达|收到))/iu;
const incomplete =
  /(?:^|[^\p{L}])(?:не|без|ещ[её]\s+не|отмен[а-я]*|запланирован[а-я]*|ожида[а-я]*)(?=$|[^\p{L}])|\b(?:not|never|pending|cancelled|canceled|scheduled|no|annul[ée]e?s?|pas|storniert|nicht|cancelad[oa]s?)\b|未(?:到达|送达|收到)|取消|计划/iu;

export function asksForCompletedDelivery(query: string) {
  return (
    (orderContext.test(query) || /შეკვეთ|გზავნილ|ამანათ/u.test(query)) &&
    completionWeight(query) > 0
  );
}

export function completionWeight(body: string) {
  if (
    incomplete.test(body) ||
    /გაუქმ|ველოდები|დაგეგმ|(?:^|[^\p{L}])(?:არ|ვერ|ჯერ არ)\s+(?:მიმიღია|მივიღე|ჩაბარდა|მოვიდა)/u.test(
      body,
    )
  )
    return -1;
  return completed.test(body) ||
    /მივიღე|მიღებულია|ჩაბარდა|მიტანილია|ჩამოვიდა/u.test(body)
    ? 1
    : 0;
}
