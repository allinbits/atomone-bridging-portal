// @vitest-environment node
import "dotenv/config";

import { DirectSecp256k1HdWallet } from "@cosmjs/proto-signing";
import { StargateClient } from "@cosmjs/stargate";
import { createWalletClient, erc20Abi, http, publicActions } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { describe, expect, it } from "vitest";

import { SPECTRE_COSMOS_RPC, SPECTRE_ERC20_ADDRESS, SPECTRE_ERC20_VOUCHER_DENOM, SPECTRE_ICS20_ADDRESS } from "@/spectre/constants";
import { makeSpectreEthToA1Transfer } from "@/spectre/eth-a1-hook";

import { withFileLock } from "./_file-lock";

const EVM_PRIVATE_KEY = process.env.TEST_EVM_PRIVATE_KEY;
const MNEMONIC = process.env.TEST_MNEMONIC;
const ATOMONE_RPC = process.env.ATOMONE_RPC || SPECTRE_COSMOS_RPC;
const SEPOLIA_RPC = process.env.SEPOLIA_RPC || process.env.VITE_TEST_SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
const AMOUNT = process.env.TEST_AMOUNT || "1000000";
const TEST_ENABLE_WAIT_FOR_ACK = process.env.TEST_ENABLE_WAIT_FOR_ACK === "true";

const ONE_MINUTE = 1 * 60 * 1000;
const ONE_HOUR = 60 * ONE_MINUTE;
// IBC v2 relay to the devnet plus finality; keep a generous budget.
const ACK_TIMEOUT_MS = 25 * ONE_MINUTE;
const ACK_POLL_INTERVAL_MS = 10_000;

const hasEnv = Boolean(EVM_PRIVATE_KEY && (process.env.TEST_COSMOS_ADDRESS || MNEMONIC));

// The expected voucher must be known before sending, or the delivery assertion below is meaningless.
if (!SPECTRE_ERC20_VOUCHER_DENOM.startsWith("ibc/")) {
  throw new Error("SPECTRE_ERC20_VOUCHER_DENOM is not configured");
}

const voucherBalance = async (client: StargateClient, address: string) => BigInt((await client.getBalance(
  address,
  SPECTRE_ERC20_VOUCHER_DENOM
)).amount);

describe(
  "Sepolia → AtomOne (spectre) Bridge E2E",
  () => {
    it.skipIf(!hasEnv)(
      "bridges tokens from Sepolia to AtomOne via the spectre IBC v2 path",
      async () => {
        let cosmosReceiver = process.env.TEST_COSMOS_ADDRESS;
        if (!cosmosReceiver && MNEMONIC) {
          const wallet = await DirectSecp256k1HdWallet.fromMnemonic(
            MNEMONIC,
            { prefix: "atone" }
          );
          [cosmosReceiver] = (await wallet.getAccounts()).map((a) => a.address);
        }
        console.log(`Recipient (AtomOne): ${cosmosReceiver}`);
        console.log(`ICS20: ${SPECTRE_ICS20_ADDRESS}, ERC20: ${SPECTRE_ERC20_ADDRESS}, RPC: ${SEPOLIA_RPC}`);

        const account = privateKeyToAccount(EVM_PRIVATE_KEY as `0x${string}`);
        const sender = account.address;
        console.log(`Sender (EVM): ${sender}`);

        const client = createWalletClient({
          account,
          chain: sepolia,
          transport: http(SEPOLIA_RPC)
        }).extend(publicActions);

        const ethBalance = await client.getBalance({ address: sender });
        console.log(`ETH Balance: ${ethBalance}`);
        expect(
          ethBalance,
          "Insufficient ETH balance for gas"
        ).toBeGreaterThan(0n);

        const tokenBalance = await client.readContract({
          address: SPECTRE_ERC20_ADDRESS,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [sender]
        });
        console.log(`ERC20 balance: ${tokenBalance}`);
        expect(
          tokenBalance,
          `Insufficient ERC20 balance: need ${AMOUNT}, have ${tokenBalance}`
        ).toBeGreaterThanOrEqual(BigInt(AMOUNT));

        const atomone = await StargateClient.connect(ATOMONE_RPC);
        const voucherBefore = await voucherBalance(
          atomone,
          cosmosReceiver!
        );
        console.log(`${SPECTRE_ERC20_VOUCHER_DENOM} balance before: ${voucherBefore}`);

        const { to, data, approveSpender } = makeSpectreEthToA1Transfer({
          baseToken: SPECTRE_ERC20_ADDRESS,
          amount: BigInt(AMOUNT),
          receiver: cosmosReceiver!
        });

        const txHash = await withFileLock(
          "spectre-sepolia-nonce",
          async () => {
            const currentAllowance = await client.readContract({
              address: SPECTRE_ERC20_ADDRESS,
              abi: erc20Abi,
              functionName: "allowance",
              args: [
                sender,
                approveSpender
              ]
            });

            if (currentAllowance < BigInt(AMOUNT)) {
              console.log(`Approving ${AMOUNT} of ${SPECTRE_ERC20_ADDRESS} for ${approveSpender}...`);
              const approveTx = await client.writeContract({
                address: SPECTRE_ERC20_ADDRESS,
                abi: erc20Abi,
                functionName: "approve",
                args: [
                  approveSpender,
                  BigInt(AMOUNT)
                ]
              });
              const approveReceipt = await client.waitForTransactionReceipt({ hash: approveTx });
              console.log(`Approval confirmed (status: ${approveReceipt.status})`);
              expect(approveReceipt.status).toBe("success");
            } else {
              console.log(`Allowance already sufficient: ${currentAllowance}`);
            }

            const nonce = await client.getTransactionCount({
              address: sender,
              blockTag: "pending"
            });

            console.log("Sending sendTransfer transaction...");
            const hash = await client.sendTransaction({
              to,
              value: 0n,
              data,
              chain: sepolia,
              nonce
            });
            return hash;
          }
        );

        console.log(`Sepolia tx: ${txHash}`);
        const receipt = await client.waitForTransactionReceipt({ hash: txHash });
        console.log(`Tx confirmed in block ${receipt.blockNumber} (status: ${receipt.status})`);
        expect(receipt.status).toBe("success");

        try {
          if (TEST_ENABLE_WAIT_FOR_ACK) {
            console.log(`Waiting up to ${ACK_TIMEOUT_MS / ONE_MINUTE} minutes for the voucher balance on AtomOne...`);

            /*
             * At least AMOUNT rather than exactly AMOUNT: a packet from an earlier run
             * can be delivered late into the same window.
             */
            const expected = voucherBefore + BigInt(AMOUNT);
            const startedAt = Date.now();
            let voucherAfter = voucherBefore;
            while (voucherAfter < expected && Date.now() - startedAt < ACK_TIMEOUT_MS) {
              await new Promise((resolve) => setTimeout(
                resolve,
                ACK_POLL_INTERVAL_MS
              ));
              voucherAfter = await voucherBalance(
                atomone,
                cosmosReceiver!
              );
            }
            console.log(`${SPECTRE_ERC20_VOUCHER_DENOM} balance after: ${voucherAfter}`);
            expect(
              voucherAfter,
              `${SPECTRE_ERC20_VOUCHER_DENOM} did not gain ${AMOUNT} within ${ACK_TIMEOUT_MS / ONE_MINUTE} minutes`
            ).toBeGreaterThanOrEqual(expected);
            console.log("Spectre bridge completed successfully!");
          } else {
            console.log("Skipping balance wait (TEST_ENABLE_WAIT_FOR_ACK=false)");
          }
        } finally {
          await atomone.disconnect();
        }
      },
      ONE_HOUR
    );
  }
);
