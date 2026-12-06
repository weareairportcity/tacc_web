import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listMoolreTransactions } from "@/lib/camp/payments";
import { startFakeExpressPay } from "../setup/expresspay";

// Moolre wallet statements: Worker → fake /open/account/status. Run with `npm run test:moolre`.

let fake: Server;
beforeAll(async () => {
  fake = await startFakeExpressPay();
});
afterAll(() => new Promise<void>((resolve) => fake.close(() => resolve())));

describe("Moolre wallet statements", () => {
  it("lists successful credits from the wallet", async () => {
    const { ready, transactions } = await listMoolreTransactions(20);
    expect(ready).toBe(true);
    expect(transactions).toMatchObject([
      {
        externalRef: "CAMP-TEST",
        amountPesewas: 5000,
        payer: "233241234567",
        transactionId: "3400",
        rawStatus: 1,
      },
    ]);
    expect(transactions[0]!.at).toMatch(/2026-12-02/);
  });
});