import { Prisma, type PrismaClient } from "@prisma/client";

// Two people pressing a button at the same moment. Services read, check, then write inside `$transaction`; under Postgres's default
// isolation both people can pass the same check and both write. This runs every such transaction as SERIALIZABLE: the database lets
// them finish only if the result is as if one had gone after the other, and refuses the second otherwise. The refused one is run again
// from the start, so it sees what the first did and either works on the new numbers or gets the service's own message.
//
// So a transaction body may run more than once: keep anything that can't be undone (push messages, files, printing) outside it.

const TRIES = 10;
const TRIES_DUPLICATE = 3; // a running number taken by somebody else is new on the next try; a real duplicate stays one

function triesFor(e: unknown): number {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return 1;
  if (e.code === "P2034") return TRIES; // write conflict or deadlock
  if (e.code === "P2010" && ["40001", "40P01"].includes(String(e.meta?.code))) return TRIES; // the same, from a raw query
  return e.code === "P2002" ? TRIES_DUPLICATE : 1;
}

type Interactive = (fn: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) => Promise<unknown>;

export function takeTurns(client: PrismaClient): PrismaClient {
  const plain = client.$transaction.bind(client) as unknown as Interactive;
  const inTurn = async (work: Parameters<Interactive>[0] | unknown[], options?: object) => {
    if (typeof work !== "function") return plain(work as never, options); // a list of writes: no check to go stale
    for (let tried = 1; ; tried++) {
      try {
        return await plain(work, { ...options, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (e) {
        if (tried >= triesFor(e)) throw e;
        await new Promise((r) => setTimeout(r, Math.random() * Math.min(20 * 2 ** tried, 500))); // spread out, so the same two don't meet again
      }
    }
  };
  return new Proxy(client, { get: (target, key) => (key === "$transaction" ? inTurn : Reflect.get(target, key, target)) });
}
