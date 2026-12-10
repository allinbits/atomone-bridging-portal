<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";

import { bus } from "@/bus";
import ModalWrap from "@/components/common/ModalWrap.vue";
import type { BridgeSubmitted } from "@/composables/useBridge";
import { useNetwork } from "@/composables/useNetwork";
import { EVM_EXPLORER_TX } from "@/networks";
import { type PacketOutcome, packetOutcome } from "@/spectre/packetStatus";

/*
 * Spectre transfers are tracked straight from the chains: the source tx, and for
 * AtomOne sends the IBC v2 packet commitment, which ibc-go deletes once the
 * relayer returns an acknowledgement or a timeout.
 *
 * A cleared commitment does not mean success: error acknowledgements and
 * timeouts clear it too. The tx that settled the packet is read from the RPC to
 * tell delivery from refund; when it is not indexed, the outcome is unknown.
 */
type Stage = "submitted" | "confirmed" | PacketOutcome | "failed";

const POLL_INTERVAL_MS = 6000;

/** The tx is in a block before this modal opens; give the REST node this long to index it. */
const TX_INDEX_DEADLINE_MS = 5 * 60_000;

/** The tx index can lag the state the commitment query reads; retry before giving up. */
const SETTLE_TX_RETRIES = 3;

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
  const sequence = packetSequence.value ?? "";
  switch (stage.value) {
    case "submitted":
      return "Waiting for the source transaction to be indexed";
    case "confirmed":
      return s.sourceKind === "cosmos"
        ? `Packet ${sequence} sent; waiting for the relayer to deliver it to ${s.route.dest} and return the acknowledgement`
        : `Transfer sent on ${s.route.src}; the relayer delivers it to ${s.route.dest} after ${s.route.src} finality (about 15 minutes)`;
    case "delivered":
      return `Packet ${sequence} acknowledged: the transfer completed`;
    case "refunded":
      return `Packet ${sequence} was not delivered (it failed on ${s.route.dest} or timed out) and the amount was refunded on ${s.route.src}`;
    case "failed":
      return "The source transaction failed on-chain";
    case "unknown":
      return s.sourceKind === "cosmos" && packetSequence.value
        ? `Packet ${sequence} is no longer pending on ${s.route.src}, but its outcome could not be confirmed. Check ${s.route.dest} before sending again`
        : "The source transaction was not indexed in time. Check the explorer before sending again";
  }
  return "";
});

/** a pending transfer or an unknown outcome must not show the success icon */
const stageIcon = (current: Stage) => {
  if (current === "submitted" || current === "confirmed") return "loading";
  if (current === "delivered") return "check";
  if (current === "refunded") return "warning";
  return "info";
};

const stageIconClass = computed(() => {
  if (stage.value === "delivered") return "text-green-200";
  if (stage.value === "refunded") return "text-neg-200";
  return "text-grey-100";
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

const finish = (outcome: PacketOutcome) => {
  stage.value = outcome;
  stopPolling();
};

const pollCosmos = (s: BridgeSubmitted) => {
  const { rest,
    rpc } = networkConfig.value.cosmos;
  const clientId = s.route.sourceChannel;
  const waitStartedAt = Date.now();
  let settleTxLookups = 0;

  const checkSubmitted = async () => {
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
      clientId
    );
    if (!packetSequence.value) {
      finish("unknown");
      return;
    }
    stage.value = "confirmed";
  };

  const checkConfirmed = async () => {
    const sequence = packetSequence.value;
    if (!sequence) return;
    const res = await fetch(`${rest}ibc/core/channel/v2/clients/${clientId}/packet_commitments/${sequence}`);
    if (res.ok) return;

    /*
     * only the chain's own "not found" means the packet was settled; other
     * errors (a wrong route, a proxy 404) are retried
     */
    const cleared = res.status === 404 && (await res.json()).message === "packet commitment hash not found";
    if (!cleared) return;

    const outcome = await packetOutcome(
      rpc,
      clientId,
      sequence
    );
    if (outcome !== "unknown" || ++settleTxLookups >= SETTLE_TX_RETRIES) {
      finish(outcome);
    }
  };

  const check = async () => {
    if (stage.value === "submitted" && Date.now() - waitStartedAt >= TX_INDEX_DEADLINE_MS) {
      // stop whether the lookup fails or keeps answering "not found"
      finish("unknown");
      return;
    }
    try {
      if (stage.value === "submitted") {
        await checkSubmitted();
      } else if (stage.value === "confirmed") {
        await checkConfirmed();
      }
    } catch {
      // a failed lookup is retried on the next interval
    }
  };
  check();
  pollTimer = setInterval(
    check,
    POLL_INTERVAL_MS
  );
};

const onBridgeSuccess = (payload: unknown) => {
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
};

const onBridgeError = (err: unknown) => {
  success.value = false;
  submitted.value = null;
  errorMessage.value = String(err) || "Transaction failed";
  stopPolling();
  isOpen.value = true;
};

bus.on(
  "bridge-success",
  onBridgeSuccess
);
bus.on(
  "bridge-error",
  onBridgeError
);

onUnmounted(() => {
  bus.off(
    "bridge-success",
    onBridgeSuccess
  );
  bus.off(
    "bridge-error",
    onBridgeError
  );
  stopPolling();
});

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
              <Icon :icon="stageIcon(stage)" :size="0.8" :class="stageIconClass" />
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
