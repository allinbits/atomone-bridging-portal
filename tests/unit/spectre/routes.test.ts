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
        expect(out?.quoteToken).toBe("0x11D1d3B2602aaA808111f257462e3b29A78DE72c");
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
        expect(back?.baseToken).toBe("0x11D1d3B2602aaA808111f257462e3b29A78DE72c");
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
        expect(inbound?.quoteToken).toBe("ibc/A8EE5FD5ABA79E115037148445C9268F610285A214BC2734E7F5E03618FE6EC3");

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
      "matches the devnet vouchers for the Sepolia test ERC20 (old spectre-0 and current spectre-1 paths)",
      () => {
        expect(ibcVoucherDenom(
          "spectre-0",
          "0x7d4874e2b462e47750663e9b3b7f8840ec3c376c"
        )).toBe("ibc/B386BEA8DF7BDFCCBFBF10A7891B01692CC3FA792EA6E1EEB0297AF7B1CD894B");
        expect(ibcVoucherDenom(
          "spectre-1",
          "0x7d4874e2b462e47750663e9b3b7f8840ec3c376c"
        )).toBe("ibc/A8EE5FD5ABA79E115037148445C9268F610285A214BC2734E7F5E03618FE6EC3");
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
      "accepts the amounts a float would rewrite with an exponent or round",
      () => {
        // String(1e-7) is "1e-7", which the amount regex rejects
        expect(toBaseUnits(
          "0.0000001",
          18
        )).toBe(100_000_000_000n);
        // Number("0.123456789012345678") is 0.12345678901234568
        expect(toBaseUnits(
          "0.123456789012345678",
          18
        )).toBe(123_456_789_012_345_678n);
        expect(toBaseUnits(
          ".5",
          6
        )).toBe(500_000n);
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
