import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bus } from "@/bus";
import BridgeResult from "@/components/popups/BridgeResult.vue";
import Icon from "@/components/ui/Icon.vue";
import type { BridgeSubmitted } from "@/composables/useBridge";
import { NETWORKS } from "@/networks";

const REST = NETWORKS.devnet.cosmos.rest;
const RPC = NETWORKS.devnet.cosmos.rpc;
const CLIENT = NETWORKS.devnet.cosmos.spectreClientId;
const TX_HASH = "2988FE8B4909F550084AD97BE35D907C797B0D21E61E40214DA23BE81FA38924";
const SEQUENCE = "3";
const POLL_INTERVAL_MS = 6000;

const ROUTE = NETWORKS.devnet.routes[0];

const cosmosTransfer: BridgeSubmitted = { txHash: TX_HASH,
  sourceKind: "cosmos",
  route: ROUTE };

const jsonResponse = (status: number, body: unknown) => new Response(
  JSON.stringify(body),
  { status }
);

const txResponse = (sequence: string | null, code = 0) => jsonResponse(
  200,
  { tx_response: { code,
    events: sequence
      ? [
        { type: "send_packet",
          attributes: [
            { key: "packet_source_client",
              value: CLIENT },
            { key: "packet_sequence",
              value: sequence }
          ] }
      ]
      : [] } }
);

const COMMITMENT_URL = `${REST}ibc/core/channel/v2/clients/${CLIENT}/packet_commitments/${SEQUENCE}`;
const commitmentPending = () => jsonResponse(
  200,
  { commitment: "AAAA",
    proof: null,
    proof_height: { revision_number: "1",
      revision_height: "1" } }
);
const commitmentCleared = () => jsonResponse(
  404,
  { code: 5,
    message: "packet commitment hash not found",
    details: [] }
);

const rpcResult = (txs: unknown[]) => jsonResponse(
  200,
  { jsonrpc: "2.0",
    id: 1,
    result: { txs,
      total_count: String(txs.length) } }
);

const settleTx = (events: [type: string, attrs: Record<string, string>][]) => ({
  hash: "SETTLE",
  height: "2",
  tx_result: {
    code: 0,
    events: events.map(([
      type,
      attrs
    ]) => ({
      type,
      attributes: Object.entries(attrs).map(([
        key,
        value
      ]) => ({ key,
        value }))
    }))
  }
});

const ACKED = [
  "acknowledge_packet",
  { packet_source_client: CLIENT,
    packet_sequence: SEQUENCE,
    msg_index: "0" }
] as [string, Record<string, string>];
const ACK_SUCCESS = settleTx([
  ACKED,
  [
    "fungible_token_packet",
    { success: "\u0001",
      msg_index: "0" }
  ]
]);
const ACK_ERROR = settleTx([
  ACKED,
  [
    "fungible_token_packet",
    { error: "ABCI code: 6: failed",
      msg_index: "0" }
  ]
]);
const TIMEOUT = settleTx([
  [
    "timeout_packet",
    { packet_source_client: CLIENT,
      packet_sequence: SEQUENCE,
      msg_index: "0" }
  ]
]);

type FetchHandler = (url: string, init?: RequestInit) => Response | undefined;

const mounted: ReturnType<typeof mount>[] = [];

const mountResult = () => {
  const wrapper = mount(
    BridgeResult,
    { attachTo: document.body,
      global: { components: { Icon } } }
  );
  mounted.push(wrapper);
  return wrapper;
};

/** Serves the source tx as indexed with `sequence`, plus `handler` for everything else. */
const openPolled = async (sequence: string | null, handler: FetchHandler = () => undefined) => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
      if (url === `${REST}cosmos/tx/v1beta1/txs/${TX_HASH}` && sequence !== null) {
        return Promise.resolve(txResponse(sequence));
      }
      return Promise.resolve(handler(
        url,
        init
      ) ?? jsonResponse(
        404,
        { message: "not found" }
      ));
    })
  );
  const wrapper = mountResult();
  bus.emit(
    "bridge-success",
    cosmosTransfer
  );
  await tick(0);
  return wrapper;
};

/** Runs every pending timer and the promises they schedule. */
const tick = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flushPromises();
};

const text = (wrapper: ReturnType<typeof mount>) => wrapper.text();

const iconOf = (wrapper: ReturnType<typeof mount>) => wrapper.findComponent(Icon).props("icon");

const rpcCalls = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");

describe(
  "BridgeResult status polling (AtomOne source)",
  () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: [
        "setInterval",
        "clearInterval",
        "Date"
      ] });
    });

    afterEach(() => {
      for (const wrapper of mounted.splice(0)) wrapper.unmount();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it(
      "reads the packet sequence from the source tx and waits on the relayer",
      async () => {
        const wrapper = await openPolled(
          SEQUENCE,
          (url) => {
            return url === COMMITMENT_URL
              ? commitmentPending()
              : undefined;
          }
        );
        await tick(POLL_INTERVAL_MS * 5);

        expect(text(wrapper)).toContain(`Packet ${SEQUENCE} sent`);
        expect(iconOf(wrapper)).toBe("loading");
        // nothing to look up on the RPC while the commitment exists
        expect(rpcCalls()).toHaveLength(0);
      }
    );

    it(
      "does not claim success when the settle tx is not indexed",
      async () => {
        const wrapper = await openPolled(
          SEQUENCE,
          (url) => {
            return url === COMMITMENT_URL
              ? commitmentCleared()
              : undefined;
          }
        );
        await tick(POLL_INTERVAL_MS * 3);

        expect(text(wrapper)).toContain("could not be confirmed");
        expect(iconOf(wrapper)).toBe("info");
      }
    );

    it(
      "retries the settle tx lookup before reporting an unknown outcome",
      async () => {
        await openPolled(
          SEQUENCE,
          (url) => {
            return url === COMMITMENT_URL
              ? commitmentCleared()
              : undefined;
          }
        );
        await tick(POLL_INTERVAL_MS);
        // one acknowledgement search and one timeout search per lookup
        expect(rpcCalls()).toHaveLength(2);
        await tick(POLL_INTERVAL_MS);
        expect(rpcCalls()).toHaveLength(4);
      }
    );

    it(
      "shows the delivered state for a successful acknowledgement",
      async () => {
        const wrapper = await openPolled(
          SEQUENCE,
          (url) => {
            if (url === COMMITMENT_URL) return commitmentCleared();
            if (url === RPC) return rpcResult([ACK_SUCCESS]);
            return undefined;
          }
        );
        await tick(POLL_INTERVAL_MS);

        const [rpcCall] = rpcCalls()[0];
        expect(rpcCall).toBe(RPC);
        const body = JSON.parse(String(rpcCalls()[0][1]?.body));
        expect(body.method).toBe("tx_search");
        expect(body.params.query).toBe(`acknowledge_packet.packet_source_client='${CLIENT}' AND acknowledge_packet.packet_sequence='${SEQUENCE}'`);
        expect(text(wrapper)).toContain("transfer completed");
        expect(iconOf(wrapper)).toBe("check");
      }
    );

    it(
      "shows a refund, not a success, for an error acknowledgement",
      async () => {
        const wrapper = await openPolled(
          SEQUENCE,
          (url) => {
            if (url === COMMITMENT_URL) return commitmentCleared();
            if (url === RPC) return rpcResult([ACK_ERROR]);
            return undefined;
          }
        );
        await tick(POLL_INTERVAL_MS);

        expect(text(wrapper)).toContain("refunded");
        expect(iconOf(wrapper)).toBe("warning");
      }
    );

    it(
      "shows a refund for a timed out packet",
      async () => {
        const wrapper = await openPolled(
          SEQUENCE,
          (url, init) => {
            if (url === COMMITMENT_URL) return commitmentCleared();
            if (url === RPC) {
              const query = JSON.parse(String(init?.body)).params.query as string;
              // the acknowledgement search finds nothing, the timeout search finds the refund
              return rpcResult(query.startsWith("timeout_packet")
                ? [TIMEOUT]
                : []);
            }
            return undefined;
          }
        );
        await tick(POLL_INTERVAL_MS);

        expect(text(wrapper)).toContain("timed out");
        expect(text(wrapper)).toContain("refunded");
        expect(iconOf(wrapper)).toBe("warning");
      }
    );

    it(
      "keeps waiting when the commitment query fails for another reason",
      async () => {
        const wrapper = await openPolled(
          SEQUENCE,
          () => jsonResponse(
            501,
            { message: "Not Implemented" }
          )
        );
        await tick(POLL_INTERVAL_MS * 3);

        expect(text(wrapper)).toContain("waiting for the relayer");
        expect(iconOf(wrapper)).toBe("loading");
      }
    );

    it(
      "stops polling the source tx after the indexing deadline and says so",
      async () => {
        const wrapper = await openPolled(null);
        await tick(5 * 60_000);

        const txPolls = () => vi.mocked(fetch).mock.calls.length;
        // polls every interval until the deadline, then stops without another lookup
        expect(txPolls()).toBe(5 * 60_000 / POLL_INTERVAL_MS);
        expect(text(wrapper)).toContain("not indexed in time");
        expect(iconOf(wrapper)).toBe("info");

        await tick(60_000);
        expect(txPolls()).toBe(5 * 60_000 / POLL_INTERVAL_MS);
      }
    );

    it(
      "stops polling after the deadline even when the lookup keeps failing",
      async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn(() => Promise.reject(new Error("network down")))
        );
        const wrapper = mountResult();
        bus.emit(
          "bridge-success",
          cosmosTransfer
        );
        await tick(5 * 60_000 + POLL_INTERVAL_MS);

        expect(text(wrapper)).toContain("not indexed in time");
        const callsAtDeadline = vi.mocked(fetch).mock.calls.length;
        await tick(60_000);
        expect(vi.mocked(fetch).mock.calls.length).toBe(callsAtDeadline);
      }
    );

    it(
      "reports a failed source transaction",
      async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn(() => Promise.resolve(txResponse(
            null,
            12
          )))
        );
        const wrapper = mountResult();
        bus.emit(
          "bridge-success",
          cosmosTransfer
        );
        await tick(0);

        expect(text(wrapper)).toContain("failed on-chain");
      }
    );

    it(
      "stops polling when the modal is closed",
      async () => {
        const wrapper = await openPolled(null);
        const callsWhenOpen = vi.mocked(fetch).mock.calls.length;
        await wrapper.find("button").trigger("click");
        await tick(60_000);

        expect(vi.mocked(fetch).mock.calls.length).toBe(callsWhenOpen);
      }
    );
  }
);

describe(
  "BridgeResult (EVM source)",
  () => {
    afterEach(() => {
      for (const wrapper of mounted.splice(0)) wrapper.unmount();
      vi.unstubAllGlobals();
    });

    it(
      "does not claim delivery while the relayer is pending",
      async () => {
        vi.stubGlobal(
          "fetch",
          vi.fn()
        );
        const wrapper = mountResult();
        bus.emit(
          "bridge-success",
          { txHash: "0xabc",
            sourceKind: "evm",
            route: NETWORKS.devnet.routes[1] } as BridgeSubmitted
        );
        await flushPromises();

        expect(text(wrapper)).toContain("the relayer delivers it to AtomOne");
        expect(iconOf(wrapper)).toBe("loading");
        expect(fetch).not.toHaveBeenCalled();
      }
    );
  }
);
