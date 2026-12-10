import { describe, expect, it } from "vitest";

import { NETWORKS } from "@/networks";
import { SPECTRE_MIN_FEE_AMOUNT } from "@/spectre/constants";
import { spectreFeeAmount } from "@/spectre/fees";

describe(
  "spectreFeeAmount",
  () => {
    it(
      "multiplies gas by the gas price without float error",
      () => {
        expect(spectreFeeAmount(
          3_000_000,
          "0.25"
        )).toBe(750_000n);
        expect(spectreFeeAmount(
          2_000_000,
          "0.1"
        )).toBe(200_000n);
      }
    );

    it(
      "rounds the fee up",
      () => {
        expect(spectreFeeAmount(
          999_999,
          "0.25"
        )).toBe(250_000n);
        expect(spectreFeeAmount(
          3_000_001,
          "0.1"
        )).toBe(300_001n);
      }
    );

    it(
      "never drops below the minimum fee the devnet accepts",
      () => {
        expect(spectreFeeAmount(
          1,
          "0.25"
        )).toBe(BigInt(SPECTRE_MIN_FEE_AMOUNT));
        expect(spectreFeeAmount(
          1,
          "0"
        )).toBe(BigInt(SPECTRE_MIN_FEE_AMOUNT));
      }
    );

    it(
      "rejects gas prices that are not plain decimals",
      () => {
        for (const gasPrice of [
          "",
          "-0.25",
          "1e-7",
          "0.25uphoton",
          "0..25"
        ]) {
          expect(
            () => spectreFeeAmount(
              300_000,
              gasPrice
            ),
            gasPrice
          ).toThrow();
        }
      }
    );
  }
);

describe(
  "network gas price",
  () => {
    it(
      "every network declares a gas price usable by spectreFeeAmount",
      () => {
        for (const config of Object.values(NETWORKS)) {
          expect(
            () => spectreFeeAmount(
              300_000,
              config.cosmos.gasPrice
            ),
            config.name
          ).not.toThrow();
        }
        expect(NETWORKS.devnet.cosmos.gasPrice).toBe("0.25");
      }
    );
  }
);
