import { describe, expect, it } from "vitest";

import { type ChainEvent, packetOutcomeFromEvents, txSearchQuery } from "@/spectre/packetStatus";

const ev = (type: string, attrs: Record<string, string>): ChainEvent => ({ type,
  attributes: Object.entries(attrs).map(([
    key,
    value
  ]) => ({ key,
    value })) });

const attrs = (events: ChainEvent[], type: string, key: string) => events.filter((e) => e.type === type).flatMap((e) => e.attributes.filter((a) => a.key === key).map((a) => a.value));

// Shapes captured from the devnet relayer txs.
const ACK_SUCCESS = [
  ev(
    "message",
    { action: "/ibc.core.client.v1.MsgUpdateClient",
      msg_index: "0" }
  ),
  ev(
    "message",
    { action: "/ibc.core.channel.v2.MsgAcknowledgement",
      msg_index: "1" }
  ),
  ev(
    "acknowledge_packet",
    { packet_source_client: "spectre-1",
      packet_dest_client: "atomone-2",
      packet_sequence: "7",
      msg_index: "1" }
  ),
  ev(
    "fungible_token_packet",
    { sender: "atone1t05y",
      receiver: "0xd5cE",
      denom: "uatone",
      amount: "1000000",
      memo: "",
      acknowledgement: "result:\"\\001\" ",
      msg_index: "1" }
  ),
  ev(
    "fungible_token_packet",
    { success: "\u0001",
      msg_index: "1" }
  )
];

const ACK_ERROR = [
  ev(
    "message",
    { action: "/ibc.core.channel.v2.MsgAcknowledgement",
      msg_index: "0" }
  ),
  ev(
    "acknowledge_packet",
    { packet_source_client: "spectre-1",
      packet_dest_client: "atomone-2",
      packet_sequence: "8",
      msg_index: "0" }
  ),
  ev(
    "fungible_token_packet",
    { sender: "atone1t05y",
      receiver: "0xd5cE",
      denom: "uatone",
      amount: "1000000",
      memo: "",
      acknowledgement: "error:\"ABCI code: 6: ...\" ",
      msg_index: "0" }
  ),
  ev(
    "fungible_token_packet",
    { error: "ABCI code: 6: ...",
      msg_index: "0" }
  )
];

const TIMEOUT = [
  ev(
    "message",
    { action: "/ibc.core.channel.v2.MsgTimeout",
      msg_index: "1" }
  ),
  ev(
    "timeout_packet",
    { packet_source_client: "spectre-1",
      packet_dest_client: "atomone-2",
      packet_sequence: "9",
      msg_index: "1" }
  ),
  ev(
    "transfer",
    { recipient: "atone1t05y",
      sender: "atone1c36",
      amount: "1000000uatone",
      msg_index: "1" }
  ),
  ev(
    "timeout",
    { receiver: "atone1t05y",
      refund_tokens: "{\"denom\":{\"base\":\"uatone\",\"trace\":null},\"amount\":\"1000000\"}",
      memo: "",
      msg_index: "1" }
  )
];

describe(
  "packetOutcomeFromEvents",
  () => {
    it(
      "reports delivered only for a successful transfer acknowledgement",
      () => {
        expect(packetOutcomeFromEvents(
          ACK_SUCCESS,
          "7"
        )).toBe("delivered");
      }
    );

    it(
      "reports refunded for an error acknowledgement",
      () => {
        expect(packetOutcomeFromEvents(
          ACK_ERROR,
          "8"
        )).toBe("refunded");
      }
    );

    it(
      "reports refunded for a timed out packet",
      () => {
        expect(packetOutcomeFromEvents(
          TIMEOUT,
          "9"
        )).toBe("refunded");
      }
    );

    it(
      "is unknown when no acknowledgement or timeout event exists for the packet",
      () => {
        expect(packetOutcomeFromEvents(
          [
            ev(
              "send_packet",
              { packet_sequence: "7" }
            )
          ],
          "7"
        )).toBe("unknown");
        expect(packetOutcomeFromEvents(
          ACK_SUCCESS,
          "8"
        )).toBe("unknown");
      }
    );

    it(
      "only reads the app acknowledgement of this packet in a batched relayer tx",
      () => {
        const batched = [
          ...ACK_SUCCESS,
          ...ACK_ERROR.map((e) => ev(
            e.type,
            Object.fromEntries(e.attributes.map((a) => [
              a.key,
              a.key === "packet_sequence"
                ? "8"
                : a.value
            ]))
          ))
        ];
        expect(packetOutcomeFromEvents(
          batched,
          "7"
        )).toBe("delivered");
        expect(packetOutcomeFromEvents(
          batched,
          "8"
        )).toBe("refunded");
      }
    );

    it(
      "is unknown when a batched tx without msg_index mixes outcomes",
      () => {
        const stripIndex = (events: ChainEvent[]) => events.map((e) => ({ type: e.type,
          attributes: e.attributes.filter((a) => a.key !== "msg_index") }));
        const mixed = [
          ...stripIndex(ACK_SUCCESS),
          ...stripIndex(ACK_ERROR)
        ];
        expect(packetOutcomeFromEvents(
          mixed,
          "7"
        )).toBe("unknown");
      }
    );

    it(
      "is unknown when the acknowledgement carries no transfer result",
      () => {
        expect(packetOutcomeFromEvents(
          [
            ev(
              "acknowledge_packet",
              { packet_sequence: "7",
                msg_index: "0" }
            )
          ],
          "7"
        )).toBe("unknown");
      }
    );

    it(
      "uses the helper to read attributes",
      () => {
        expect(attrs(
          TIMEOUT,
          "timeout",
          "receiver"
        )).toEqual(["atone1t05y"]);
      }
    );
  }
);

describe(
  "txSearchQuery",
  () => {
    it(
      "searches the settle tx of one packet on its source client",
      () => {
        expect(txSearchQuery(
          "acknowledge_packet",
          "spectre-1",
          "7"
        )).toBe("acknowledge_packet.packet_source_client='spectre-1' AND acknowledge_packet.packet_sequence='7'");
        expect(txSearchQuery(
          "timeout_packet",
          "spectre-1",
          "7"
        )).toBe("timeout_packet.packet_source_client='spectre-1' AND timeout_packet.packet_sequence='7'");
      }
    );

    it(
      "rejects values that would break out of the quoted query",
      () => {
        expect(() => txSearchQuery(
          "acknowledge_packet",
          "spectre-1' OR x='y",
          "7"
        )).toThrow();
        expect(() => txSearchQuery(
          "acknowledge_packet",
          "spectre-1",
          "7' OR x='y"
        )).toThrow();
        expect(() => txSearchQuery(
          "acknowledge_packet",
          "spectre-1",
          "7 OR 1=1"
        )).toThrow();
      }
    );
  }
);
