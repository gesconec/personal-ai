import { z } from "zod";
import { type Memory, uuid, Failure } from "./memory.js";

export const filters = z.strictObject({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  vehicle: uuid.optional(),
  wallet: z.string().trim().min(1).max(64).optional(),
});
const transactions =
  " FROM messages WHERE active=1 AND owner_id='local' AND json_extract(meta,'$.kind')='finance'";
const vehicle = "json_extract(meta,'$.vehicle')";
const wallet = "json_extract(meta,'$.wallet')";
const amount = "json_extract(meta,'$.minor')";
const currency = "json_extract(meta,'$.currency')";
const day = "coalesce(json_extract(meta,'$.date'),substr(created,1,10))";
const category =
  "coalesce(nullif(json_extract(meta,'$.folder'),''),'Без категории')";
export async function garage(m: Memory) {
  const [cars, costs, wallets] = await m.store.batch([
    [
      "SELECT coalesce(json_extract(meta,'$.assetId'),id) AS vehicle,substr(body,1,120) AS label,json_extract(meta,'$.mileage') AS mileage FROM messages WHERE active=1 AND owner_id='local' AND json_extract(meta,'$.kind')='car' ORDER BY rowid DESC",
    ],
    [
      "SELECT " +
        vehicle +
        " AS vehicle," +
        currency +
        " AS currency,-sum(" +
        amount +
        ") AS spent,max(json_extract(meta,'$.mileage')) AS odometer,max(" +
        day +
        ") AS latest,count(*) AS entries" +
        transactions +
        " AND " +
        vehicle +
        " IS NOT NULL GROUP BY 1,2 ORDER BY 2",
    ],
    [
      "SELECT DISTINCT " +
        wallet +
        " AS name" +
        transactions +
        " AND " +
        wallet +
        " IS NOT NULL ORDER BY 1",
    ],
  ]);
  return {
    cars: cars.map((car) => {
      const history = costs.filter((c) => c.vehicle === car.vehicle);
      const readings = [car.mileage, ...history.map((c) => c.odometer)]
        .filter((x) => x != null)
        .map(Number);
      return {
        ...car,
        history,
        odometer: readings.length ? Math.max(...readings) : null,
      };
    }),
    wallets: wallets.map((row) => row.name),
  };
}
export async function ledger(
  m: Memory,
  filter: z.infer<typeof filters>,
  offset = 0,
) {
  const args: string[] = [];
  let where = transactions;
  if (filter.vehicle) {
    where += " AND " + vehicle + "=?";
    args.push(filter.vehicle);
  }
  if (filter.month) {
    where += " AND substr(" + day + ",1,7)=?";
    args.push(filter.month);
  }
  if (filter.wallet) {
    where += " AND " + wallet + "=?";
    args.push(filter.wallet);
  }
  const [entries, totals, expenses] = await m.store.batch([
    [
      "SELECT id,body,created,private,revision,active,meta" +
        where +
        " ORDER BY " +
        day +
        " DESC,rowid DESC LIMIT 81 OFFSET ?",
      ...args,
      offset,
    ],
    [
      "SELECT " +
        currency +
        " AS currency,sum(max(" +
        amount +
        ",0)) AS income,-sum(min(" +
        amount +
        ",0)) AS spent,count(*) AS entries" +
        where +
        " GROUP BY 1 ORDER BY 1",
      ...args,
    ],
    [
      "SELECT " +
        currency +
        " AS currency," +
        category +
        " AS category,-sum(" +
        amount +
        ") AS spent" +
        where +
        " AND " +
        amount +
        "<0 GROUP BY 1,2 ORDER BY spent DESC",
      ...args,
    ],
  ]);
  for (const row of totals) {
    if (!Number.isSafeInteger(row.income) || !Number.isSafeInteger(row.spent))
      throw new Failure(422);
  }
  return {
    entries: entries.slice(0, 80),
    next: entries.length > 80 ? offset + 80 : null,
    totals,
    expenses,
  };
}
