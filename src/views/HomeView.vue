<script setup lang="ts">
import { useQuery } from "@tanstack/vue-query";
import { formatUnits, parseUnits } from "viem";
import { computed, Ref, ref, watch } from "vue";

import { bus } from "@/bus";
import CommonButton from "@/components/ui/CommonButton.vue";
import DropDown from "@/components/ui/DropDown.vue";
import UiInput from "@/components/ui/UiInput.vue";
import { findRoute, isCosmosSource, toBaseUnits, useBridges } from "@/composables/useBridge.ts";
import { type SupportedChain, useEthWallet } from "@/composables/useEthWallet";
import { useNetwork } from "@/composables/useNetwork";
import { useWallet } from "@/composables/useWallet";

const Wallet = useWallet();
const EthWallet = useEthWallet();
const { network, networkConfig } = useNetwork();

// Routes of the selected network; empty until that network has a spectre deployment
const routes = computed(() => networkConfig.value.routes);
const hasRoutes = computed(() => networkConfig.value.available && routes.value.length > 0);
const srcIndex = ref(0);
const destIndex = ref(0);
const tokenIndex = ref(0);
const amount = ref("");
const recipientAddress = ref("");

// Get all unique tokens from routes (display symbol comes from the route, not a hardcoded denom map)
const availableTokens = computed(() => {
  const seen = new Map<string, string>();
  for (const route of routes.value) {
    if (!seen.has(route.denom)) {
      seen.set(
        route.denom,
        route.symbol
      );
    }
  }
  return Array.from(seen.entries()).map(([
    denom,
    symbol
  ]) => ({
    name: symbol,
    denom,
    status: "active"
  }));
});

// Get all unique source chains
const allSources = computed(() => {
  return Array.from(new Set(routes.value.map((route) => route.src))).map((src) => ({
    name: src,
    status: "active"
  }));
});

// Get filtered source chains based on selected token
const itemsSrc = computed(() => {
  const selectedToken = availableTokens.value[tokenIndex.value]?.denom;
  if (!selectedToken) {
    return allSources.value;
  }

  const validSources = routes.value.
    filter((route) => route.denom === selectedToken).
    map((route) => route.src);

  return allSources.value.filter((src) => validSources.includes(src.name));
});

// Get filtered destinations based on selected source and token
const itemsDest = computed(() => {
  const selectedSrc = itemsSrc.value[srcIndex.value]?.name;
  if (!selectedSrc) {
    return [];
  }

  let validRoutes = routes.value.filter((route) => route.src === selectedSrc);

  // If a token is selected, filter by token as well
  const selectedToken = availableTokens.value[tokenIndex.value]?.denom;
  if (selectedToken) {
    validRoutes = validRoutes.filter((route) => route.denom === selectedToken);
  }

  const destinations = Array.from(new Set(validRoutes.map((route) => route.dest)));
  return destinations.map((dest) => ({ name: dest,
    status: "active" }));
});

// The route matching the current token/src/dest selection
const selectedRoute = computed(() => {
  const src = itemsSrc.value[srcIndex.value]?.name;
  const dest = itemsDest.value[destIndex.value]?.name;
  const denom = availableTokens.value[tokenIndex.value]?.denom;
  if (!src || !dest || !denom) return undefined;
  return findRoute(
    routes.value,
    src,
    dest,
    denom
  );
});
const isEvmSource = computed(() => !!selectedRoute.value && !isCosmosSource(selectedRoute.value));

/*
 * Wallets connect to desiredChain; it defaults to Ethereum mainnet, so align it
 * with the selected network's EVM chain (Sepolia on devnet) before the user
 * ever touches the dropdowns.
 */
watch(
  networkConfig,
  (config) => {
    EthWallet.desiredChain.value = config.evm.chain;
  },
  { immediate: true }
);

const EVM_CHAINS = [
  "Ethereum",
  "Sepolia"
];

const switchEvmIfNeeded = (chainName: string | undefined) => {
  if (chainName && EVM_CHAINS.includes(chainName)) {
    const chain = chainName.toLowerCase() as SupportedChain;
    EthWallet.desiredChain.value = chain;
    if (EthWallet.loggedIn.value) {
      EthWallet.switchChain(chain);
    }
  }
};

const handleSrcIndexChange = (index: number) => {
  srcIndex.value = index;
  // Reset destination if it's no longer valid
  if (destIndex.value >= itemsDest.value.length) {
    destIndex.value = 0;
  }
  switchEvmIfNeeded(itemsSrc.value[index]?.name);
};

const handleDestIndexChange = (index: number) => {
  destIndex.value = index;
  switchEvmIfNeeded(itemsDest.value[index]?.name);
};

const handleTokenIndexChange = (index: number) => {
  if (index !== tokenIndex.value) {
    amount.value = "";
  }
  tokenIndex.value = index;

  // Reset src if it's no longer valid
  if (srcIndex.value >= itemsSrc.value.length) {
    srcIndex.value = 0;
  }
  // Reset dest if it's no longer valid
  if (destIndex.value >= itemsDest.value.length) {
    destIndex.value = 0;
  }
  switchEvmIfNeeded(itemsSrc.value[srcIndex.value]?.name);
};

const balancesFetcher = (address: Ref<string>) => fetch(`${networkConfig.value.cosmos.rest}cosmos/bank/v1beta1/balances/${address.value}?pagination.limit=1000`).then((response) => response.json());
const { data: balances } = useQuery({
  queryKey: [
    "balances",
    network,
    Wallet.address
  ],
  queryFn: () => balancesFetcher(Wallet.address),
  enabled: Wallet.loggedIn
});
const balance = computed(() => {
  if (balances && balances.value) {
    return balances.value;
  } else {
    return [];
  }
});

const isAmountInputDisabled = computed(() => {
  if (isEvmSource.value) {
    return !EthWallet.loggedIn.value;
  }
  return !Wallet.loggedIn.value;
});

// EVM-side balance of the selected route's base token, scaled by the route's decimals
const evmSourceToken = computed(() => {
  return isEvmSource.value
    ? selectedRoute.value!.baseToken as `0x${string}`
    : null;
});
const { data: evmTokenBalance } = useQuery({
  queryKey: [
    "spectre-token-balance",
    evmSourceToken,
    EthWallet.address,
    EthWallet.chainId
  ],
  enabled: computed(() => EthWallet.loggedIn.value && !!evmSourceToken.value),
  queryFn: () => EthWallet.getTokenBalance(
    evmSourceToken.value as `0x${string}`,
    selectedRoute.value?.decimals ?? 18
  )
});

const max = computed(() => {
  const route = selectedRoute.value;
  if (!route) return "0";

  if (isEvmSource.value) {
    return evmTokenBalance?.value || "0";
  }

  // AtomOne bank balance of the route's base denom
  const tokenBalance = balance.value.balances?.find((b: { denom: string }) => b.denom === route.baseToken);
  return tokenBalance
    ? formatUnits(
      BigInt(tokenBalance.amount),
      route.decimals
    )
    : "0";
});

// Validation function for recipient address
const validateRecipientAddress = computed(() => {
  if (!recipientAddress.value) {
    return { isValid: true,
      error: "" }; // Empty is valid (user hasn't entered yet)
  }

  const address = recipientAddress.value.trim();
  const selectedDest = itemsDest.value[destIndex.value]?.name;

  if (selectedDest && EVM_CHAINS.includes(selectedDest)) {
    const ethRegex = /^0x[a-fA-F0-9]{40}$/;
    if (!ethRegex.test(address)) {
      return { isValid: false,
        error: "Invalid Ethereum address format" };
    }
  } else {
    // AtomOne address validation (bech32 format)
    const cosmosRegex = /^atone1[a-z0-9]{38,58}$/;
    if (!cosmosRegex.test(address)) {
      return { isValid: false,
        error: "Invalid AtomOne address format" };
    }
  }

  return { isValid: true,
    error: "" };
});

const fillRecipientAddress = computed(() => {
  const selectedDest = itemsDest.value[destIndex.value]?.name;
  if (selectedDest && EVM_CHAINS.includes(selectedDest)) {
    return EthWallet.loggedIn.value
      ? EthWallet.address.value
      : "";
  }
  return Wallet.loggedIn.value
    ? Wallet.address.value
    : "";
});

const handleFillRecipient = () => {
  if (fillRecipientAddress.value) {
    recipientAddress.value = fillRecipientAddress.value;
  }
};

const { createBridge, loading: bridgeLoading } = useBridges();

// The source chain's wallet must be connected to sign; the destination only needs an address
const sourceWalletConnected = computed(() => {
  return isEvmSource.value
    ? EthWallet.loggedIn.value
    : Wallet.loggedIn.value;
});

const formError = computed(() => {
  const route = selectedRoute.value;
  if (!route) return "Select a supported route";
  if (!recipientAddress.value.trim()) return "Enter a recipient address";
  if (!validateRecipientAddress.value.isValid) return validateRecipientAddress.value.error;
  let base: bigint;
  try {
    base = toBaseUnits(
      amount.value,
      route.decimals
    );
  } catch (e) {
    return e instanceof Error
      ? e.message
      : String(e);
  }
  try {
    if (base > parseUnits(
      max.value,
      route.decimals
    )) {
      return `Insufficient ${route.symbol} balance`;
    }
  } catch {
    // unparsable balance: let the chain reject it
  }
  return "";
});

const handleButtonClick = async () => {
  if (!sourceWalletConnected.value) {
    bus.emit(isEvmSource.value
      ? "open-eth"
      : "open");
    return;
  }
  const route = selectedRoute.value;
  if (!route) return;
  if (formError.value) {
    bus.emit(
      "bridge-error",
      formError.value
    );
    return;
  }
  try {
    const result = await createBridge(
      route.src,
      route.dest,
      recipientAddress.value,
      route.denom,
      amount.value
    );
    amount.value = "";
    recipientAddress.value = "";
    bus.emit(
      "bridge-success",
      result
    );
  } catch (e) {
    bus.emit(
      "bridge-error",
      e instanceof Error
        ? e.message
        : String(e)
    );
  }
};
</script>

<template>
  <div class="flex flex-col w-full min-h-[calc(100vh-200px)] pb-[72px] gap-4 items-center justify-center text-150">
    <!-- Centered Card -->
    <div class="bg-grey-300 rounded-lg p-6 shadow-lg w-full max-w-xl">
      <h2 class="text-400 font-semibold mb-6 text-center">Bridge Tokens:</h2>

      <!-- Token Selection -->
      <div class="flex flex-col mb-4">
        <span class="mb-2 text-200 text-grey-100">Select Token:</span>
        <DropDown
          :items="availableTokens"
          :model-value="tokenIndex"
          @select="handleTokenIndexChange"
        />
      </div>

      <!-- Src Network Selection -->
      <div class="flex flex-col mb-4">
        <span class="mb-2 text-200 text-grey-100">From:</span>
        <DropDown
          :items="itemsSrc"
          :model-value="srcIndex"
          @select="handleSrcIndexChange"
        />
      </div>

      <!-- Dest Network Selection -->
      <div class="flex flex-col mb-4">
        <span class="mb-2 text-200 text-grey-100">To:</span>
        <DropDown
          :items="itemsDest"
          :model-value="destIndex"
          @select="handleDestIndexChange"
        />
      </div>

      <!-- Amount Input -->
      <div class="flex flex-col mb-4">
        <span class="mb-2 text-200 text-grey-100">Amount:</span>
        <div class="group">
          <!-- Text, not number: UiInput turns number inputs into floats, which rewrite
               0.0000001 as "1e-7" and round 18-decimal amounts. formError checks the balance. -->
          <UiInput
            :model-value="amount"
            @update:model-value="amount = $event"
            type="text"
            inputmode="decimal"
            placeholder="Enter amount"
            class="w-full"
            :disabled="isAmountInputDisabled"
          />
          <!-- Tooltip for disabled state -->
          <div
            v-if="isAmountInputDisabled"
            class="absolute left-1/2 -translate-x-1/2 bottom-full  px-3 py-2 bg-red-400 text-light text-75 italic font-medium rounded-sm shadow-lg opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap z-10"
          >
            Connect your wallet to enter an amount
            <div class="absolute left-1/2 -translate-x-1/2 top-full w-0 h-0 border-l-8 border-r-8 border-t-8 border-transparent border-t-red-400"></div>
          </div>
        </div>
      </div>

      <!-- Recipient Address Input -->
      <div class="flex flex-col mb-4">
        <span class="mb-2 text-200 text-grey-100">Recipient Address:</span>
        <div class="flex gap-2 items-start">
          <div class="w-full min-w-0">
            <UiInput
              :model-value="recipientAddress"
              @update:model-value="recipientAddress = $event"
              type="text"
              placeholder="Enter recipient address"
              class="w-full"
              :is-error="!validateRecipientAddress.isValid"
              :error-message="validateRecipientAddress.error"
            />
          </div>
          <CommonButton
            :disabled="!fillRecipientAddress"
            :title="fillRecipientAddress ? 'Use my wallet address' : 'Connect the destination wallet first'"
            class="shrink-0 mt-3 !px-4 py-4 rounded-md text-150 font-medium border border-transparent transition-colors"
            @click="handleFillRecipient"
          >
            My Address
          </CommonButton>
        </div>
      </div>

      <!-- No routes on this network -->
      <div v-if="!hasRoutes" class="mt-6 p-4 rounded-md border border-grey-100 text-center text-300 text-grey-100">
        No bridge routes available on {{ networkConfig.label }} yet
      </div>

      <!-- Bridge / Connect Button -->
      <div v-if="hasRoutes" class="flex justify-center mt-6">
        <CommonButton
          :disabled="bridgeLoading"
          @click="handleButtonClick"
        >
          <span class="inline-flex items-center gap-2">
            <Icon v-if="bridgeLoading" icon="loading" :size="1.2" />
            {{ bridgeLoading ? 'Bridging...' : sourceWalletConnected ? 'Bridge' : isEvmSource ? 'Connect Ethereum Wallet' : 'Connect Wallet' }}
          </span>
        </CommonButton>
      </div>
    </div>
  </div>
</template>
