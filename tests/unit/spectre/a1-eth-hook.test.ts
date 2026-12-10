import { MsgTransfer } from "cosmjs-types/ibc/applications/transfer/v1/tx";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeSpectreA1ToEthTransfer, spectreTimeoutTimestamp } from "@/spectre/a1-eth-hook";

const SENDER = "atone1abcdefghijklmnopqrstuvwxyz0123456789";
const RECEIVER = "0x1111111111111111111111111111111111111111";

// Wed Jan 01 2031 00:00:00 UTC, plus a sub-second remainder that must not leak into the timeout
const NOW_MS = Date.UTC(
  2031,
  0,
  1
) + 789;
const NOW_SECONDS = 1924992000;

describe(
  "spectreTimeoutTimestamp",
  () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW_MS);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /*
     * IBC v2's sendPacket reads the timeout with time.Unix(ts, 0) and caps it at block
     * time + 24h, so a nanosecond value would be rejected as out of range.
     */
    it(
      "is Unix seconds, not the IBC v1 nanosecond convention",
      () => {
        expect(spectreTimeoutTimestamp(3600)).toBe(BigInt(NOW_SECONDS + 3600));
      }
    );

    it(
      "defaults to one hour from now",
      () => {
        expect(spectreTimeoutTimestamp()).toBe(BigInt(NOW_SECONDS + 3600));
        expect(spectreTimeoutTimestamp(0)).toBe(BigInt(NOW_SECONDS));
      }
    );
  }
);

describe(
  "makeSpectreA1ToEthTransfer timeout",
  () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW_MS);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it(
      "sets timeout_timestamp to absolute Unix seconds on the wire",
      () => {
        const value = makeSpectreA1ToEthTransfer({
          sender: SENDER,
          receiver: RECEIVER,
          denom: "uatone",
          amount: 1n,
          timeoutSeconds: 600
        }).value as MsgTransfer;

        expect(value.timeoutTimestamp).toBe(BigInt(NOW_SECONDS + 600));
      }
    );

    it(
      "leaves timeout_height unset, as IBC v2 requires",
      () => {
        const value = makeSpectreA1ToEthTransfer({
          sender: SENDER,
          receiver: RECEIVER,
          denom: "uatone",
          amount: 1n
        }).value as MsgTransfer;

        expect(value.timeoutHeight?.revisionHeight ?? 0n).toBe(0n);
        expect(value.timeoutHeight?.revisionNumber ?? 0n).toBe(0n);
      }
    );
  }
);
