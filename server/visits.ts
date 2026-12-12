import { createHash, randomBytes } from "node:crypto";
import { dayKey } from "../shared/time";
import type { Store } from "./store";
export type VisitDay = { day: string; visitors: number; views: number };
const BOT =
  /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|http-client/i;
/**
 * Anonymous usage counts: page loads and distinct visitors per local day.
 * A visitor is a hash of address + browser with a random salt that is replaced
 * every day, so hashes cannot be linked across days. Addresses are never
 * stored; hashes and the salt are deleted when the day ends, leaving totals.
 */
export class Visits {
  constructor(private store: Store) {
    store.db
      .exec(`CREATE TABLE IF NOT EXISTS visit_days(day TEXT PRIMARY KEY, visitors INTEGER NOT NULL, views INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS visit_seen(day TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY(day,hash));`);
  }
  private salt(day: string) {
    const current = this.store.get<{ day: string; salt: string } | null>(
      "visitSalt",
      null,
    );
    if (current?.day === day) return current.salt;
    const salt = randomBytes(16).toString("hex");
    this.store.set("visitSalt", { day, salt });
    this.store.db.prepare("DELETE FROM visit_seen WHERE day<>?").run(day);
    return salt;
  }
  /** Returns false when the request looks automated and was not counted. */
  record(address: string, userAgent: string, now = Date.now()) {
    if (!userAgent || BOT.test(userAgent)) return false;
    const day = dayKey(now);
    const hash = createHash("sha256")
      .update(`${this.salt(day)}|${address}|${userAgent}`)
      .digest("hex");
    const isNew = this.store.db
      .prepare("INSERT OR IGNORE INTO visit_seen VALUES(?,?)")
      .run(day, hash).changes;
    this.store.db
      .prepare(
        "INSERT INTO visit_days VALUES(?,?,1) ON CONFLICT(day) DO UPDATE SET visitors=visitors+excluded.visitors, views=views+1",
      )
      .run(day, Number(isNew));
    return true;
  }
  summary(days = 30): VisitDay[] {
    return this.store.db
      .prepare(
        "SELECT day,visitors,views FROM visit_days ORDER BY day DESC LIMIT ?",
      )
      .all(days)
      .map((row) => ({ ...row })) as unknown as VisitDay[];
  }
}
