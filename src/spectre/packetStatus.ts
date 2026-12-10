/*
 * Outcome of an AtomOne -> EVM packet once its commitment is gone.
 *
 * ibc-go deletes the commitment on a successful acknowledgement, an error
 * acknowledgement and a timeout alike, and keeps no acknowledgement on the
 * sending chain, so the tx that settled the packet is the only way to tell
 * them apart.
 */
export type PacketOutcome = "delivered" | "refunded" | "unknown";

/** tx event as served by the LCD (tx by hash) and the RPC (tx_search) */
export interface ChainEvent {
  type: string;
  attributes: { key: string;
    value: string; }[];
}

const attribute = (event: ChainEvent, key: string) => event.attributes.find((a) => a.key === key)?.value;

/**
 * Reads the events of the tx that acknowledged or timed out packet `sequence`.
 *
 * The transfer app emits a `fungible_token_packet` event with a `success`
 * attribute for a delivered packet and an `error` attribute when the tokens
 * were refunded. Anything else is reported as unknown rather than delivered.
 */
export const packetOutcomeFromEvents = (events: ChainEvent[], sequence: string): PacketOutcome => {
  const settleEvent = events.find((ev) => (ev.type === "acknowledge_packet" || ev.type === "timeout_packet") && attribute(
    ev,
    "packet_sequence"
  ) === sequence);
  if (!settleEvent) return "unknown";
  if (settleEvent.type === "timeout_packet") return "refunded";

  // a relayer may settle several packets in one tx; each message owns its events
  const msgIndex = attribute(
    settleEvent,
    "msg_index"
  );
  const appAckKeys = new Set(events.filter((ev) => ev.type === "fungible_token_packet" && (!msgIndex || attribute(
    ev,
    "msg_index"
  ) === msgIndex)).flatMap((ev) => ev.attributes.map((a) => a.key)));

  if (appAckKeys.has("success") && !appAckKeys.has("error")) return "delivered";
  if (appAckKeys.has("error") && !appAckKeys.has("success")) return "refunded";
  return "unknown";
};

// client ids are `[a-z0-9]+-[0-9]+` and sequences are uint64
const QUERY_VALUE = /^[a-z0-9-]+$/;
const SEQUENCE = /^\d+$/;

/** CometBFT tx_search query for the tx that settled one packet of `clientId`. */
export const txSearchQuery = (eventType: "acknowledge_packet" | "timeout_packet", clientId: string, sequence: string): string => {
  if (!QUERY_VALUE.test(clientId) || !SEQUENCE.test(sequence)) {
    throw new Error(`Invalid packet lookup: ${clientId} / ${sequence}`);
  }
  return `${eventType}.packet_source_client='${clientId}' AND ${eventType}.packet_sequence='${sequence}'`;
};

interface RpcTxSearchResponse {
  result?: { txs?: { tx_result?: { events?: ChainEvent[] } }[] };
}

/** Events of the tx matching a CometBFT tx_search query, or null when none is indexed. */
export const searchTxEvents = async (rpc: string, query: string): Promise<ChainEvent[] | null> => {
  const res = await fetch(
    rpc,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0",
        id: 1,
        method: "tx_search",
        params: { query,
          prove: false,
          page: "1",
          per_page: "1" } })
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as RpcTxSearchResponse;
  return data.result?.txs?.[0]?.tx_result?.events ?? null;
};

/**
 * Outcome of a sent packet: delivered, refunded, or unknown when the tx that
 * settled it is not indexed (yet).
 */
export const packetOutcome = async (rpc: string, clientId: string, sequence: string): Promise<PacketOutcome> => {
  for (const eventType of [
    "acknowledge_packet",
    "timeout_packet"
  ] as const) {
    const events = await searchTxEvents(
      rpc,
      txSearchQuery(
        eventType,
        clientId,
        sequence
      )
    );
    if (events) return packetOutcomeFromEvents(
      events,
      sequence
    );
  }
  return "unknown";
};
