import { sha256, toHex } from "viem";

import chainConfig from "@/chain-config.json";

export type NetworkName = "devnet" | "testnet" | "mainnet";

export const NETWORK_NAMES: NetworkName[] = [
  "devnet",
  "testnet",
  "mainnet"
];

export interface SpectreRoute {
  src: string;
  dest: string;

  /** token group key shown in the token dropdown (one entry per key) */
  denom: string;

  /** display symbol of the token */
  symbol: string;

  /**
   * decimals of `baseToken` on the source chain. The AtomOne bank denom and the
   * EVM token must agree (wrapped uatone reports decimals()=6 on-chain, the
   * Test ERC20 reports 18) or amounts are scaled wrongly.
   */
  decimals: number;
  evmChain: "sepolia" | "ethereum";

  /** token sent on the source chain: a bank denom (cosmos) or an ERC20 address (EVM) */
  baseToken: string;

  /** token received on the destination chain */
  quoteToken: string;
  sourceChannel: string;
  destChannel: string;
}

export interface NetworkConfig {
  name: NetworkName;
  label: string;

  /** false => selectable but shows the "no routes" empty state */
  available: boolean;
  cosmos: { chainId: string;
    chainName: string;
    rpc: string;
    rest: string;
    feeDenom: string;

    /** gas price in base units of `feeDenom`, as a decimal string (e.g. "0.25") */
    gasPrice: string;
    spectreClientId: string;

    /** tx explorer URL prefix; the tx hash is appended */
    explorerTx?: string; };
  evm: { chain: "sepolia" | "ethereum";
    ics20: `0x${string}`;
    ics26: `0x${string}`;
    erc20: `0x${string}`;
    clientId: string; };
  routes: SpectreRoute[];
}

/** Ensures a REST base URL ends with "/" (callers append "cosmos/..."). */
export const withTrailingSlash = (url: string) => {
  return url.endsWith("/")
    ? url
    : url + "/";
};

/*
 * ibc-go v10 voucher denom for a token received over IBC v2 on `clientId`:
 * ibc/SHA256("transfer/<clientId>/<base>"). The EVM ICS20 sends the ERC20
 * address as a lowercase 0x-hex string, so the base is lowercased too.
 */
export const ibcVoucherDenom = (clientId: string, baseDenom: string, port = "transfer") => "ibc/" + sha256(toHex(`${port}/${clientId}/${baseDenom}`)).slice(2).
  toUpperCase();

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as `0x${string}`;

const env = import.meta.env;

// Devnet deployment (env-overridable so one build can target another spectre deployment).
const DEVNET_COSMOS_RPC = env.VITE_SPECTRE_COSMOS_RPC ?? "https://atomone-devnet-1-rpc.allinbits.services";
// The devnet RPC host does not serve the LCD; the REST API lives on the -api host.
const DEVNET_COSMOS_REST = withTrailingSlash(env.VITE_SPECTRE_COSMOS_REST ?? "https://atomone-devnet-1-api.allinbits.services/");
const DEVNET_COSMOS_CHAIN_ID = env.VITE_SPECTRE_COSMOS_CHAIN_ID ?? "atomone-devnet-1";
const DEVNET_COSMOS_CLIENT_ID = env.VITE_SPECTRE_COSMOS_CLIENT_ID ?? "spectre-1";
const DEVNET_COSMOS_GAS_PRICE = env.VITE_SPECTRE_COSMOS_GAS_PRICE ?? "0.25";
const DEVNET_EVM_CLIENT_ID = env.VITE_SPECTRE_EVM_CLIENT_ID ?? "atomone-2";
const DEVNET_ICS20 = (env.VITE_SPECTRE_ICS20_ADDRESS ?? "0xf933092b9632ae8b9d9a4984288a52a557848fbf") as `0x${string}`;
const DEVNET_ICS26 = (env.VITE_SPECTRE_ICS26_ROUTER_ADDRESS ?? "0x5a106d6892495b026774843751271d5e3b528554") as `0x${string}`;
const DEVNET_ERC20 = (env.VITE_SPECTRE_ERC20_ADDRESS ?? "0x7d4874e2b462e47750663e9b3b7f8840ec3c376c") as `0x${string}`;
const DEVNET_WRAPPED_UATONE = (env.VITE_SPECTRE_WRAPPED_UATONE_ADDRESS ?? "0x11D1d3B2602aaA808111f257462e3b29A78DE72c") as `0x${string}`;
// Test ERC20 ("TERC") deployed by E2ETestDeploy: 18 decimals on-chain.
const DEVNET_ERC20_SYMBOL = env.VITE_SPECTRE_ERC20_SYMBOL ?? "TERC";
const DEVNET_ERC20_DECIMALS = Number(env.VITE_SPECTRE_ERC20_DECIMALS ?? 18);
const DEVNET_ERC20_VOUCHER = ibcVoucherDenom(
  DEVNET_COSMOS_CLIENT_ID,
  DEVNET_ERC20.toLowerCase()
);

export const NETWORKS: Record<NetworkName, NetworkConfig> = {
  devnet: {
    name: "devnet",
    label: "Devnet",
    available: true,
    cosmos: {
      chainId: DEVNET_COSMOS_CHAIN_ID,
      chainName: "AtomOne Devnet",
      rpc: DEVNET_COSMOS_RPC,
      rest: DEVNET_COSMOS_REST,
      feeDenom: env.VITE_SPECTRE_COSMOS_FEE_DENOM ?? "uphoton",
      gasPrice: DEVNET_COSMOS_GAS_PRICE,
      spectreClientId: DEVNET_COSMOS_CLIENT_ID,
      explorerTx: env.VITE_SPECTRE_COSMOS_EXPLORER_TX ?? `https://testnet.explorer.allinbits.services/${DEVNET_COSMOS_CHAIN_ID}/tx/`
    },
    evm: {
      chain: "sepolia",
      ics20: DEVNET_ICS20,
      ics26: DEVNET_ICS26,
      erc20: DEVNET_ERC20,
      clientId: DEVNET_EVM_CLIENT_ID
    },
    routes: [
      // Native uatone out to Sepolia (escrowed on AtomOne, minted as the wrapped IBCERC20)
      {
        src: "AtomOne",
        dest: "Sepolia",
        denom: "uatone",
        symbol: "ATONE",
        decimals: 6,
        evmChain: "sepolia",
        baseToken: "uatone",
        quoteToken: DEVNET_WRAPPED_UATONE,
        sourceChannel: DEVNET_COSMOS_CLIENT_ID,
        destChannel: DEVNET_EVM_CLIENT_ID
      },
      // Wrapped uatone back home (burned on Sepolia, unescrowed as native uatone)
      {
        src: "Sepolia",
        dest: "AtomOne",
        denom: "uatone",
        symbol: "ATONE",
        decimals: 6,
        evmChain: "sepolia",
        baseToken: DEVNET_WRAPPED_UATONE,
        quoteToken: "uatone",
        sourceChannel: DEVNET_EVM_CLIENT_ID,
        destChannel: DEVNET_COSMOS_CLIENT_ID
      },
      // Sepolia-native test ERC20 into AtomOne (escrowed on Sepolia, ibc/ voucher on AtomOne)
      {
        src: "Sepolia",
        dest: "AtomOne",
        denom: DEVNET_ERC20.toLowerCase(),
        symbol: DEVNET_ERC20_SYMBOL,
        decimals: DEVNET_ERC20_DECIMALS,
        evmChain: "sepolia",
        baseToken: DEVNET_ERC20,
        quoteToken: DEVNET_ERC20_VOUCHER,
        sourceChannel: DEVNET_EVM_CLIENT_ID,
        destChannel: DEVNET_COSMOS_CLIENT_ID
      },
      // ...and its voucher back to Sepolia (burned on AtomOne, unescrowed on Sepolia)
      {
        src: "AtomOne",
        dest: "Sepolia",
        denom: DEVNET_ERC20.toLowerCase(),
        symbol: DEVNET_ERC20_SYMBOL,
        decimals: DEVNET_ERC20_DECIMALS,
        evmChain: "sepolia",
        baseToken: DEVNET_ERC20_VOUCHER,
        quoteToken: DEVNET_ERC20,
        sourceChannel: DEVNET_COSMOS_CLIENT_ID,
        destChannel: DEVNET_EVM_CLIENT_ID
      }
    ]
  },
  testnet: {
    name: "testnet",
    label: "Testnet",
    available: false,
    // TODO: replace with the real testnet deployment
    cosmos: { chainId: "atomone-testnet-1",
      chainName: "AtomOne Testnet",
      rpc: "https://atomone-testnet-1-rpc.allinbits.services",
      rest: "https://atomone-testnet-1-api.allinbits.services/",
      feeDenom: "uphoton",
      gasPrice: "0.25",
      spectreClientId: "" },
    evm: { chain: "sepolia",
      ics20: ZERO_ADDRESS,
      ics26: ZERO_ADDRESS,
      erc20: ZERO_ADDRESS,
      clientId: "" },
    routes: []
  },
  mainnet: {
    name: "mainnet",
    label: "Mainnet",
    available: false,
    cosmos: { chainId: chainConfig.chainId,
      chainName: chainConfig.chainName,
      rpc: chainConfig.rpc,
      rest: withTrailingSlash(chainConfig.rest),
      feeDenom: "uphoton",
      gasPrice: "0.25",
      spectreClientId: "" },
    evm: { chain: "ethereum",
      ics20: ZERO_ADDRESS,
      ics26: ZERO_ADDRESS,
      erc20: ZERO_ADDRESS,
      clientId: "" },
    routes: []
  }
};

export const EVM_EXPLORER_TX: Record<"sepolia" | "ethereum", string> = {
  sepolia: "https://sepolia.etherscan.io/tx/",
  ethereum: "https://etherscan.io/tx/"
};

export const DEFAULT_NETWORK: NetworkName = "devnet";
