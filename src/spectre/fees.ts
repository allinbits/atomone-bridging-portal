import { SPECTRE_MIN_FEE_AMOUNT } from "./constants.ts";

const DECIMAL = /^(\d+)(?:\.(\d*))?$/;

/**
 * Fee for `gas` at `gasPrice`, a decimal string in base units of the fee denom
 * (e.g. "0.25" for a quarter uphoton per gas). The product is rounded up and
 * floored at the minimum fee the chain accepts, so it never goes through a
 * float.
 */
export const spectreFeeAmount = (gas: number, gasPrice: string): bigint => {
  const match = DECIMAL.exec(gasPrice);
  if (!match) {
    throw new Error(`Invalid gas price: ${gasPrice}`);
  }
  const fraction = match[2] ?? "";
  const price = BigInt(match[1] + fraction);
  const scaled = BigInt(gas) * price;
  const fee = fraction
    ? scaled / 10n ** BigInt(fraction.length) + (scaled % 10n ** BigInt(fraction.length)
      ? 1n
      : 0n)
    : scaled;
  return fee > BigInt(SPECTRE_MIN_FEE_AMOUNT)
    ? fee
    : BigInt(SPECTRE_MIN_FEE_AMOUNT);
};
