import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import UiInput from "@/components/ui/UiInput.vue";

const SMALL_AMOUNT = "0.0000001";
const PRECISE_AMOUNT = "0.123456789012345678";

const typeInto = async (wrapper: ReturnType<typeof mount>, value: string) => {
  const input = wrapper.find("input");
  await input.setValue(value);
  const emitted = wrapper.emitted("update:modelValue") ?? [];
  return emitted[emitted.length - 1]?.[0];
};

describe(
  "UiInput amount handling",
  () => {
    it(
      "emits the typed text unchanged for text inputs",
      async () => {
        const text = mount(
          UiInput,
          { props: { modelValue: "",
            type: "text",
            inputmode: "decimal" } }
        );
        expect(await typeInto(
          text,
          SMALL_AMOUNT
        )).toBe(SMALL_AMOUNT);
        expect(await typeInto(
          text,
          PRECISE_AMOUNT
        )).toBe(PRECISE_AMOUNT);
      }
    );

    it(
      "rewrites number inputs to a float, which is why token amounts must not use type=number",
      async () => {
        const number = mount(
          UiInput,
          { props: { modelValue: "",
            type: "number",
            min: 0,
            max: 100 } }
        );
        // 1e-7 is rejected by toBaseUnits, and 18 decimals do not fit a float
        expect(await typeInto(
          number,
          SMALL_AMOUNT
        )).toBe(1e-7);
        expect(await typeInto(
          number,
          PRECISE_AMOUNT
        )).not.toBe(PRECISE_AMOUNT);
      }
    );

    it(
      "puts inputmode on the input element, not on the label",
      () => {
        const wrapper = mount(
          UiInput,
          { props: { modelValue: "",
            type: "text",
            inputmode: "decimal" } }
        );
        expect(wrapper.find("input").attributes("inputmode")).toBe("decimal");
        expect(wrapper.find("label").attributes("inputmode")).toBeUndefined();
      }
    );
  }
);
