<script setup lang="ts">
import { computed, ref } from "vue";

import { bus } from "@/bus";
import ModalWrap from "@/components/common/ModalWrap.vue";
import type { BridgeSubmitted } from "@/composables/useBridge";
import { useNetwork } from "@/composables/useNetwork";
import { EVM_EXPLORER_TX } from "@/networks";

/*
 * Spectre transfers are not indexed by Union, so status comes straight from the
 * chains: the source tx (already mined when this opens for EVM sends) and, for
 * AtomOne sends, the IBC v2 packet commitment, which ibc-go deletes once the
 * relayer delivers the acknowledgement (or a timeout) back to AtomOne.
 */
type Stage = "submitted" | "confirmed" | "relayed" | "failed";

const { networkConfig } = useNetwork();

const isOpen = ref(false);
const success = ref(false);
const submitted = ref<BridgeSubmitted | null>(null);
const errorMessage = ref("");
const stage = ref<Stage>("submitted");
const packetSequence = ref<string | null>(null);

let pollTimer: ReturnType<typeof setInterval> | null = null;

const stopPolling = () => {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
};

const explorerUrl = computed(() => {
  const s = submitted.value;
  if (!s) return "";
  if (s.sourceKind === "cosmos") {
    const prefix = networkConfig.value.cosmos.explorerTx;
    return prefix
      ? prefix + s.txHash
      : "";
  }
  return EVM_EXPLORER_TX[s.route.evmChain] + s.txHash;
});

const statusText = computed(() => {
  const s = submitted.value;
  if (!s) return "";
  switch (stage.value) {
    case "submitted":
      return "Waiting for the source transaction to be indexed";
    case "confirmed":
      return s.sourceKind === "cosmos"
        ? `Packet ${packetSequence.value ?? ""} sent; waiting for the relayer to deliver it to ${s.route.dest} and return the acknowledgement`
        : `Transfer sent on ${s.route.src}; the relayer delivers it to ${s.route.dest} after ${s.route.src} finality (about 15 minutes)`;
    case "relayed":
      return `Packet ${packetSequence.value ?? ""} acknowledged: the transfer completed (or timed out and was refunded)`;
    case "failed":
      return "The source transaction failed on-chain";
  }
  return "";
});

type TxEvent = { type: string;
  attributes: { key: string;
    value: string; }[]; };

const findPacketSequence = (events: TxEvent[], clientId: string): string | null => {
  for (const ev of events) {
    if (ev.type !== "send_packet") continue;
    const attrs = new Map(ev.attributes.map((a) => [
      a.key,
      a.value
    ]));
    if (attrs.get("packet_source_client") === clientId && attrs.get("packet_sequence")) {
      return attrs.get("packet_sequence") ?? null;
    }
  }
  return null;
};

const pollCosmos = (s: BridgeSubmitted) => {
  const rest = networkConfig.value.cosmos.rest;
  const check = async () => {
    try {
      if (stage.value === "submitted") {
        const res = await fetch(`${rest}cosmos/tx/v1beta1/txs/${s.txHash}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.tx_response?.code !== 0) {
          stage.value = "failed";
          stopPolling();
          return;
        }
        packetSequence.value = findPacketSequence(
          data.tx_response.events ?? [],
          s.route.sourceChannel
        );
        stage.value = "confirmed";
        if (!packetSequence.value) {
          stopPolling();
        }
        return;
      }
      if (stage.value === "confirmed" && packetSequence.value) {
        const res = await fetch(`${rest}ibc/core/channel/v2/clients/${s.route.sourceChannel}/packet_commitments/${packetSequence.value}`);
        // ibc-go answers 404 "packet commitment hash not found" once ack/timeout cleared it
        if (res.status === 404) {
          stage.value = "relayed";
          stopPolling();
        }
      }
    } catch {
      // silently retry on next interval
    }
  };
  check();
  pollTimer = setInterval(
    check,
    6000
  );
};

bus.on(
  "bridge-success",
  (payload) => {
    stopPolling();
    const s = payload as BridgeSubmitted;
    success.value = true;
    submitted.value = s;
    errorMessage.value = "";
    packetSequence.value = null;
    isOpen.value = true;
    if (s.sourceKind === "cosmos") {
      stage.value = "submitted";
      pollCosmos(s);
    } else {
      // the EVM hook already waited for a successful receipt
      stage.value = "confirmed";
    }
  }
);

bus.on(
  "bridge-error",
  (err) => {
    success.value = false;
    submitted.value = null;
    errorMessage.value = String(err) || "Transaction failed";
    stopPolling();
    isOpen.value = true;
  }
);

const close = () => {
  isOpen.value = false;
  stopPolling();
};
</script>

<template>
  <ModalWrap :visible="isOpen">
    <div class="bg-grey-400 w-full rounded-md max-h-screen overflow-auto">
      <div class="px-10 py-12 bg-grey-400 rounded w-screen max-w-[25rem]">
        <div class="flex flex-col gap-6 relative">
          <!-- Success -->
          <template v-if="success">
            <span class="text-gradient font-termina text-700 text-center">Bridge TX Submitted</span>
            <p class="text-grey-100 text-center text-200">
              Your bridge transaction has been submitted successfully.
            </p>
            <div v-if="submitted && explorerUrl" class="flex items-center justify-center gap-3">
              <a
                :href="explorerUrl"
                target="_blank"
                rel="noopener"
                class="text-light text-200 underline hover:opacity-70 duration-150"
              >
                View source transaction on {{ submitted.route.src }}
              </a>
            </div>
            <div v-if="submitted" class="flex items-center justify-center gap-2">
              <Icon v-if="stage === 'submitted' || stage === 'confirmed'" icon="loading" :size="0.8" />
              <Icon v-else-if="stage === 'relayed'" icon="check" :size="0.8" class="text-green-200" />
              <span class="text-grey-100 text-100 text-center">
                {{ statusText }}
              </span>
            </div>
          </template>

          <!-- Failure -->
          <template v-else>
            <span class="text-neg-200 font-termina text-700 text-center">Bridging Failed</span>
            <p class="text-grey-100 text-center text-200">
              {{ errorMessage }}
            </p>
          </template>

          <div class="flex flex-col gap-4">
            <button
              class="px-6 py-4 rounded text-light text-300 text-center bg-grey-200 w-full hover:opacity-50 duration-150 ease-in-out"
              @click="close"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  </ModalWrap>
</template>
