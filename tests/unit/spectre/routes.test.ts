import { describe, expect, it } from "vitest";

import { findRoute, isCosmosSource, toBaseUnits } from "@/composables/useBridge";
import { ibcVoucherDenom, NETWORKS, withTrailingSlash } from "@/networks";

const { routes, cosmos, evm } = NETWORKS.devnet;

describe(
  "devnet spectre routes",
  () => {
    it(
      "sends native uatone out and brings the wrapped IBCERC20 (6 decimals) back",
      () => {
        const out = findRoute(
          routes,
          "AtomOne",
          "Sepolia",
          "uatone"
        );
        expect(out?.baseToken).toBe("uatone");
        expect(out?.quoteToken).toBe("0x0cBa733eC8473942d8cc94948eB875Dd7976eE3d");
        expect(out?.decimals).toBe(6);
        expect(out?.sourceChannel).toBe(cosmos.spectreClientId);
        expect(isCosmosSource(out!)).toBe(true);

        const back = findRoute(
          routes,
          "Sepolia",
          "AtomOne",
          "uatone"
        );
        // returning ATONE burns the wrapped token, it is NOT the 18-decimal test ERC20
        expect(back?.baseToken).toBe("0x0cBa733eC8473942d8cc94948eB875Dd7976eE3d");
        expect(back?.quoteToken).toBe("uatone");
        expect(back?.decimals).toBe(6);
        expect(back?.sourceChannel).toBe(evm.clientId);
        expect(isCosmosSource(back!)).toBe(false);
      }
    );

    it(
      "models the 18-decimal test ERC20 and its ibc/ voucher",
      () => {
        const denom = evm.erc20.toLowerCase();
        const inbound = findRoute(
          routes,
          "Sepolia",
          "AtomOne",
          denom
        );
        expect(inbound?.baseToken).toBe(evm.erc20);
        expect(inbound?.decimals).toBe(18);
        expect(inbound?.symbol).toBe("TERC");
        expect(inbound?.quoteToken).toBe("ibc/B386BEA8DF7BDFCCBFBF10A7891B01692CC3FA792EA6E1EEB0297AF7B1CD894B");

        const outbound = findRoute(
          routes,
          "AtomOne",
          "Sepolia",
          denom
        );
        expect(outbound?.baseToken).toBe(inbound?.quoteToken);
        expect(isCosmosSource(outbound!)).toBe(true);
      }
    );

    it(
      "only sepolia spectre routes exist",
      () => {
        expect(routes.length).toBe(4);
        for (const route of routes) {
          expect(route.evmChain).toBe("sepolia");
        }
      }
    );
  }
);

describe(
  "ibcVoucherDenom",
  () => {
    it(
      "matches the live devnet voucher for the Sepolia test ERC20",
      () => {
        expect(ibcVoucherDenom(
          "spectre-0",
          "0x7d4874e2b462e47750663e9b3b7f8840ec3c376c"
        )).toBe("ibc/B386BEA8DF7BDFCCBFBF10A7891B01692CC3FA792EA6E1EEB0297AF7B1CD894B");
      }
    );
  }
);

describe(
  "toBaseUnits",
  () => {
    it(
      "scales by the route decimals without float error",
      () => {
        expect(toBaseUnits(
          "1",
          6
        )).toBe(1_000_000n);
        expect(toBaseUnits(
          "0.1",
          18
        )).toBe(100_000_000_000_000_000n);
        expect(toBaseUnits(
          "1.123456789",
          18
        )).toBe(1_123_456_789_000_000_000n);
      }
    );

    it(
      "rejects empty, zero and malformed amounts",
      () => {
        expect(() => toBaseUnits(
          "",
          6
        )).toThrow();
        expect(() => toBaseUnits(
          "0",
          6
        )).toThrow();
        expect(() => toBaseUnits(
          "1e3",
          6
        )).toThrow();
        expect(() => toBaseUnits(
          "-1",
          6
        )).toThrow();
      }
    );
  }
);

describe(
  "withTrailingSlash",
  () => {
    it(
      "normalizes REST base URLs",
      () => {
        expect(withTrailingSlash("https://x")).toBe("https://x/");
        expect(withTrailingSlash("https://x/")).toBe("https://x/");
      }
    );
  }
);
