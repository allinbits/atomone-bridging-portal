# AtomOne Bridging Portal

The AtomOne Bridging Portal is a web app for cross-chain token transfers between AtomOne and EVM chains. You can sign with your wallet or connect a public address. For security, AtomOne encourages using CLI commands with the portal and signing transactions offline with `atomoned`, as described in [How to submit Transactions securely](https://github.com/atomone-hub/atom.one/blob/main/content/english/submit-tx-securely.md).

The portal is meant to make cross-chain transfers accessible without a technical background.

## Usage

You can visit the deployed portal at [https://bridge.atom.one/](https://bridge.atom.one/).

The following is a showcase of the existing functionality.

### Homepage

The homepage provides the bridging interface. It has fields for the token, source chain, destination chain, amount and recipient address.

You can connect two types of wallets:

- **Cosmos Wallets** (Keplr, Leap, Cosmostation) - For AtomOne chain interactions
- **Ethereum Wallets** (MetaMask, Coinbase Wallet, Rabby, or Keplr/Leap EVM) - For EVM chain interactions

### Networks

The header switches between Devnet, Testnet and Mainnet. Only Devnet has a bridge deployment, so it is the default network. Testnet and Mainnet can be selected and show that they have no routes yet.

Mint Photon also acts on the selected network: it burns ATONE for PHOTON on that chain.

### Supported routes

Bridging uses spectre, the IBC v2 path between AtomOne and Sepolia. On Devnet:

- **AtomOne → Sepolia**: ATONE is escrowed on AtomOne and minted on Sepolia as a wrapped ERC20.
- **Sepolia → AtomOne**: the wrapped ATONE is burned on Sepolia and released from escrow on AtomOne.
- **Sepolia → AtomOne**: the test ERC20 (TERC) is escrowed on Sepolia and minted on AtomOne as an `ibc/` voucher.
- **AtomOne → Sepolia**: the TERC voucher is burned on AtomOne and released from escrow on Sepolia.

There are no routes to Ethereum mainnet or Base. ATONE and PHOTON that were bridged to those chains over Union cannot be bridged back through this portal.

### Configuration

The Devnet deployment is read from `VITE_SPECTRE_*` environment variables, with the current values as defaults. `.env.example` lists them.

### Bridging Process

1. Select the network, token, source chain and destination chain
2. Connect the wallet for the source chain
3. Enter the amount and the recipient address
4. Submit the transaction with the connected wallet

After an AtomOne send, the popup follows the packet until the relayer returns an acknowledgement or a timeout. It then reports whether the transfer was delivered or refunded. If it cannot read the result, it says so instead of showing a success.

## Local deployment

If you don't want to use the deployed version, you can deploy it locally. The only requirements are `node` v20+ and `pnpm`.

First, clone the repo using your favorite git tool.

Then install all packages in the repository:

```
pnpm i
```

Finally, spin up a local instance using:

```
pnpm dev
```

## Tests

- `pnpm test:unit` runs the unit tests.
- `pnpm test:bridge` runs the bridge tests against the Devnet. They need the test keys listed in `.env.example` and skip when those are missing.

CI sends a real transfer in each direction on every pull request and push to main. Waiting for packet delivery needs the Devnet relayer, so CI only does it on the nightly run and when the workflow is started by hand.

## Bugs & Feedback

Please use [Github Issues](https://github.com/allinbits/atomone-bridging-portal/issues) to inform us of any bugs or issues you encounter and to request features and improvements.

Thank you.
