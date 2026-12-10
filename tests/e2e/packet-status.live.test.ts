/*
 * Read-only check of the status classifier against real devnet history. It depends
 * on txs that pruning will eventually drop, so it is off by default:
 *   TEST_LIVE_PACKET_STATUS=true pnpm exec vitest run --config vitest.e2e.config.ts tests/e2e/packet-status.live.test.ts
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";

import { type PacketOutcome, packetOutcome, txSearchQuery } from "@/spectre/packetStatus";

const RPC = "https://atomone-devnet-1-rpc.allinbits.services";
const enabled = process.env.TEST_LIVE_PACKET_STATUS === "true";

describe.skipIf(!enabled)(
  "live devnet packet status",
  () => {
    it(
      "classifies a packet that timed out on spectre-0",
      async () => {
        const outcome: PacketOutcome = await packetOutcome(
          RPC,
          "spectre-0",
          "6"
        );
        console.log(
          "spectre-0 seq 6:",
          outcome,
          txSearchQuery(
            "timeout_packet",
            "spectre-0",
            "6"
          )
        );
        expect(outcome).toBe("refunded");
      },
      60_000
    );

    it(
      "classifies a packet that was acknowledged on spectre-0",
      async () => {
        const outcome = await packetOutcome(
          RPC,
          "spectre-0",
          "3"
        );
        console.log(
          "spectre-0 seq 3:",
          outcome
        );
        expect(outcome).toBe("delivered");
      },
      60_000
    );

    it(
      "classifies every packet sent on spectre-1 as delivered",
      async () => {
        // the relayer acknowledged them in txs that also carry recv_packet events
        for (const sequence of [
          "1",
          "2",
          "3"
        ]) {
          expect(
            await packetOutcome(
              RPC,
              "spectre-1",
              sequence
            ),
            `sequence ${sequence}`
          ).toBe("delivered");
        }
      },
      60_000
    );

    it(
      "reports unknown when no tx settled the packet",
      async () => {
        const outcome = await packetOutcome(
          RPC,
          "spectre-1",
          "999"
        );
        console.log(
          "spectre-1 seq 999:",
          outcome
        );
        expect(outcome).toBe("unknown");
      },
      60_000
    );
  }
);
