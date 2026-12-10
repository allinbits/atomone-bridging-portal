import { parseUnits } from "viem";
import { ref } from "vue";

import { useNetwork } from "@/composables/useNetwork";
import { useWallet } from "@/composables/useWallet";
import type { NetworkConfig, SpectreRoute } from "@/networks";
import { makeSpectreA1ToEthTransfer } from "@/spectre/a1-eth-hook.ts";
import { SPECTRE_DEFAULT_GAS, SPECTRE_GAS_MULTIPLIER } from "@/spectre/constants.ts";
import { makeSpectreEthToA1Transfer } from "@/spectre/eth-a1-hook.ts";
import { spectreFeeAmount } from "@/spectre/fees.ts";
import { createSpectreSigningClient } from "@/spectre/msgTransferCodec.ts";

import { useEthWallet } from "./useEthWallet.ts";

export type BridgeSourceKind = "cosmos" | "evm";

export interface BridgeSubmitted {

  /** source-chain transaction hash (cosmos tx hash or EVM tx hash) */
  txHash: string;
  sourceKind: BridgeSourceKind;
  route: SpectreRoute;
}

export const findRoute = (routes: SpectreRoute[], src: string, dest: string, denom: string) => routes.find((r) => r.src.toLowerCase() === src.toLowerCase() && r.dest.toLowerCase() === dest.toLowerCase() && denom === r.denom);

/** A route starts on AtomOne when its base token is a bank denom rather than an ERC20 address. */
export const isCosmosSource = (route: SpectreRoute) => !route.baseToken.startsWith("0x");

/**
 * Converts a user-entered decimal amount to base units using the route's token
 * decimals. Uses string math (viem parseUnits) so 18-decimal tokens do not lose
 * precision the way Number(amount) * 10 ** decimals does.
 */
export const toBaseUnits = (amount: string, decimals: number): bigint => {
  const trimmed = amount.trim();
  if (!(/^\d*\.?\d*$/).test(trimmed) || trimmed === "" || trimmed === ".") {
    throw new Error(`Invalid amount: ${amount}`);
  }
  const base = parseUnits(
    trimmed,
    decimals
  );
  if (base <= 0n) {
    throw new Error("Amount must be greater than zero");
  }
  return base;
};

const createSpectreCosmosBridge = async (network: NetworkConfig, route: SpectreRoute, rcpt: string, amount: bigint, loading: { value: boolean }): Promise<BridgeSubmitted> => {
  const { address, signer } = useWallet();
  if (!address.value || !signer.value) {
    throw new Error("Connect your AtomOne wallet first");
  }

  const transfer = makeSpectreA1ToEthTransfer({
    sender: address.value,
    receiver: rcpt,
    denom: route.baseToken,
    amount,
    sourceChannel: route.sourceChannel
  });

  loading.value = true;
  try {
    const client = await createSpectreSigningClient(
      network.cosmos.rpc,
      signer.value
    );
    let gas = SPECTRE_DEFAULT_GAS;
    try {
      const simulated = await client.simulate(
        address.value,
        [transfer],
        ""
      );
      if (simulated > 0) {
        gas = Math.ceil(simulated * SPECTRE_GAS_MULTIPLIER);
      }
    } catch (e) {
      // report it instead of broadcasting a transaction that would most likely fail too
      throw new Error(`Could not estimate the transfer fee: ${e instanceof Error
        ? e.message
        : String(e)}`);
    }
    const feeAmount = spectreFeeAmount(
      gas,
      network.cosmos.gasPrice
    );
    const result = await client.signAndBroadcast(
      address.value,
      [transfer],
      {
        amount: [
          { amount: feeAmount.toString(),
            denom: network.cosmos.feeDenom }
        ],
        gas: gas.toString()
      }
    );
    if (result.code !== 0) {
      throw new Error(`Spectre transfer failed with code ${result.code}: ${result.rawLog}`);
    }
    return { txHash: result.transactionHash,
      sourceKind: "cosmos",
      route };
  } finally {
    loading.value = false;
  }
};

const createSpectreEvmBridge = async (network: NetworkConfig, route: SpectreRoute, rcpt: string, amount: bigint, loading: { value: boolean }): Promise<BridgeSubmitted> => {
  const { walletClient, address, loggedIn, ensureAllowance, switchChain, waitForReceipt } = useEthWallet();
  if (!loggedIn.value || !address.value) {
    throw new Error("Connect your Ethereum wallet first");
  }

  await switchChain(route.evmChain);

  const baseToken = route.baseToken as `0x${string}`;
  const { to, data, approveSpender } = makeSpectreEthToA1Transfer({
    baseToken,
    amount,
    receiver: rcpt,
    sourceClient: route.sourceChannel,
    ics20: network.evm.ics20
  });

  loading.value = true;
  try {
    await ensureAllowance(
      baseToken,
      approveSpender,
      amount,
      route.evmChain
    );

    if (!walletClient.value) {
      throw new Error("Ethereum wallet client unavailable");
    }
    const hash = await walletClient.value.sendTransaction({
      account: address.value as `0x${string}`,
      to,
      value: BigInt(0),
      data,
      chain: walletClient.value.chain
    });
    const receipt = await waitForReceipt(hash);
    if (receipt.status !== "0x1") {
      throw new Error(`sendTransfer reverted on ${route.evmChain} (tx ${hash})`);
    }
    return { txHash: hash,
      sourceKind: "evm",
      route };
  } finally {
    loading.value = false;
  }
};

export const useBridges = () => {
  const loading = ref(false);
  const { networkConfig } = useNetwork();

  /**
   * @param amount user-entered decimal amount (e.g. "1.5"), scaled by the
   * route's token decimals.
   */
  const createBridge = async (src: string, dest: string, rcpt: string, denom: string, amount: string): Promise<BridgeSubmitted> => {
    const network = networkConfig.value;
    const route = findRoute(
      network.routes,
      src,
      dest,
      denom
    );
    if (!route) {
      throw new Error(`Bridge from ${src} to ${dest} with denom ${denom} is not supported on ${network.label}.`);
    }
    const baseAmount = toBaseUnits(
      amount,
      route.decimals
    );
    if (isCosmosSource(route)) {
      return createSpectreCosmosBridge(
        network,
        route,
        rcpt.trim(),
        baseAmount,
        loading
      );
    }
    return createSpectreEvmBridge(
      network,
      route,
      rcpt.trim(),
      baseAmount,
      loading
    );
  };
  return { createBridge,
    loading };
};
