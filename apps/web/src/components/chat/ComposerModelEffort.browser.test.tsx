import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderOptionSelection,
  type RuntimeMode,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { useState } from "react";
import { createPortal } from "react-dom";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { PortalContainerContext } from "../ui/portal-container";
import {
  ComposerEffortSection,
  ComposerPickerFooter,
  describeComposerEffort,
} from "./ComposerModelEffort";
import { resolveRuntimeModeOption, runtimeModeOptions } from "./runtimeModeConfig";
import type { TraitsSelectionInput } from "./TraitsPicker";

// Shaped like Devin over ACP: its session mode comes first, and its reasoning id is its own.
const models: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "Fusion (Claude Opus 5.5 Medium + SWE-2 High)",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "mode",
          label: "Session Mode",
          type: "select",
          currentValue: "bypass",
          options: [
            { id: "code", label: "Code" },
            { id: "plan", label: "Plan" },
            { id: "bypass", label: "Bypass Permissions" },
          ],
        },
        {
          id: "thought_level",
          label: "Thinking",
          type: "select",
          role: "reasoning",
          currentValue: "medium",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
        {
          id: "speed",
          label: "Speed",
          type: "select",
          currentValue: "standard",
          options: [
            { id: "standard", label: "Standard" },
            { id: "fast", label: "Fast" },
          ],
        },
        { id: "auto_approve", label: "Auto-approve tools", type: "boolean", currentValue: false },
      ],
    }),
  },
];

// Shaped like Codex with Fast as the configured tier and a login without the standard program.
const codexModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: "fusion",
    name: "GPT-6.2 Sol",
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          currentValue: "high",
          options: [{ id: "high", label: "High", isDefault: true }],
        },
        {
          id: "serviceTier",
          label: "Service Tier",
          type: "select",
          currentValue: "fast",
          options: [
            { id: "default", label: "Standard" },
            { id: "fast", label: "Fast", isDefault: true },
            { id: "ultrafast", label: "Ultrafast" },
          ],
        },
        {
          id: "cyberAccessProgram",
          label: "Cyber Access",
          type: "select",
          currentValue: "daybreakBlue",
          options: [
            { id: "standard", label: "Standard" },
            { id: "daybreakBlue", label: "Daybreak Blue", isDefault: true },
          ],
        },
      ],
    }),
  },
];

function traitsInput(
  catalog: ReadonlyArray<ServerProviderModel>,
  modelOptions: ReadonlyArray<ProviderOptionSelection>,
  onModelOptionsChange: (next: ReadonlyArray<ProviderOptionSelection> | undefined) => void,
  provider = "acpRegistry",
): TraitsSelectionInput {
  return {
    provider: ProviderDriverKind.make(provider),
    instanceId: ProviderInstanceId.make("devin"),
    models: catalog,
    model: "fusion",
    modelOptions,
    onModelOptionsChange,
  };
}

function Picker(props: { catalog?: ReadonlyArray<ServerProviderModel>; provider?: string }) {
  const [options, setOptions] = useState<ReadonlyArray<ProviderOptionSelection>>([]);
  const [mode, setMode] = useState<RuntimeMode>("full-access");
  const traits = traitsInput(
    props.catalog ?? models,
    options,
    (next) => setOptions(next ?? []),
    props.provider,
  );
  return (
    <>
      <ComposerEffortSection traits={traits} />
      <ComposerPickerFooter
        traits={traits}
        runtimeMode={mode}
        runtimeModeOptions={runtimeModeOptions.map((option) => resolveRuntimeModeOption(option))}
        onRuntimeModeChange={setMode}
      />
      <p role="status">{describeComposerEffort(traits, "bars", "sm").suffix}</p>
    </>
  );
}

it("puts an agent's reasoning on the slider and its other options in the footer", async () => {
  await using screen = await render(<Picker />, { router: false }); // no routes involved
  const status = screen.getByRole("status");
  expect(status.element().querySelector("[data-composer-effort-glyph]")).not.toBeNull();
  await expect.element(status).toHaveTextContent("");

  const slider = screen.getByRole("slider", { name: "Thinking" });
  expect(screen.container.querySelector("[data-effort-track]")).toBeNull();
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Medium");
  const knob = slider.element().parentElement!;
  const knobBox = knob.getBoundingClientRect();
  const trackBox = knob.parentElement!.parentElement!.getBoundingClientRect();
  expect(knobBox.top + knobBox.height / 2).toBeCloseTo(trackBox.top + trackBox.height / 2, 0);
  await userEvent.tab();
  await expect.element(slider).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.keyboard("{Home}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");
  await userEvent.keyboard("{End}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "High");
  await userEvent.click(screen.getByRole("button", { name: "Low" }));
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Low");

  const fast = screen.getByRole("button", { name: "Fast" });
  await expect.element(fast).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(fast);
  await expect.element(fast).toHaveAttribute("aria-pressed", "true");

  const autoApprove = screen.getByRole("button", { name: "Auto-approve tools" });
  await userEvent.click(autoApprove);
  await expect.element(autoApprove).toHaveAttribute("aria-pressed", "true");

  await userEvent.click(screen.getByRole("button", { name: "Session Mode: Bypass Permissions" }));
  await userEvent.click(page.getByRole("menuitemradio", { name: "Plan" }));
  await expect
    .element(screen.getByRole("button", { name: "Session Mode: Plan" }))
    .toBeInTheDocument();
  await expect.element(page.getByRole("menuitemradio")).not.toBeInTheDocument();
});

it.each(["codex", "claudeAgent"])("keeps %s effort and Fast independent", async (driver) => {
  const codex = driver === "codex";
  const end = codex ? "persistent" : "max";
  const optionDescriptors = [
    {
      type: "select" as const,
      id: codex ? "reasoningEffort" : "effort",
      label: "Reasoning",
      currentValue: "medium",
      options: ["medium", "high", end].map((id) => ({ id, label: id })),
    },
    codex
      ? codexModels[0]!.capabilities!.optionDescriptors!.find((d) => d.id === "serviceTier")!
      : { type: "boolean" as const, id: "fastMode", label: "Fast", currentValue: true },
  ];
  const catalog = [{ ...models[0]!, capabilities: createModelCapabilities({ optionDescriptors }) }];
  await using screen = await render(<Picker catalog={catalog} provider={driver} />, {
    router: false,
  }); // no routes involved
  const track = () => screen.container.querySelector(`[data-effort-track="${driver}"]`);
  expect(track()?.getAttribute("data-speed")).toBe("fast");
  expect(track()?.querySelector("[data-effort-boost]")).toBeTruthy();
  const light = track()!.querySelector("[data-effort-light]")!;
  const [loop] = light.getAnimations();
  await loop!.ready;
  const mediumSpeed = loop!.playbackRate;
  await userEvent.click(screen.getByRole("button", { name: "high", exact: true }));
  // A pick commits after the thumb's glide, so the track changes a moment later.
  await expect.poll(() => track()?.getAttribute("data-level")).toBe("high");
  await loop!.ready;
  expect(track()!.querySelector("[data-effort-light]")).toBe(light);
  expect(light.getAnimations()).toContain(loop);
  expect(loop!.playbackRate).toBeGreaterThan(mediumSpeed);
  expect(track()!.querySelector("[data-effort-dim]")).toBeTruthy();
  expect(track()!.querySelector("[data-effort-wave]")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: end, exact: true }));
  await expect.poll(() => track()?.getAttribute("data-level")).toBe(end);
  expect(
    track()?.querySelector(codex ? "[data-effort-loop]" : "[data-effort-blooms]"),
  ).toBeTruthy();
  await loop!.ready;
  const fastSpeed = loop!.playbackRate;
  await userEvent.click(screen.getByRole("button", { name: "Fast", exact: true }));
  expect(track()?.hasAttribute("data-speed")).toBe(false);
  expect(track()?.querySelector("[data-effort-boost]")).toBeNull();
  await loop!.ready;
  expect(loop!.playbackRate).toBeLessThan(fastSpeed);
  expect(track()?.getAttribute("data-level")).toBe(end);
});

it("shows tiers and programs a provider configured as its default", async () => {
  await using screen = await render(<Picker catalog={codexModels} />, { router: false }); // no routes involved
  await expect.element(screen.getByRole("slider")).not.toBeInTheDocument();

  const fast = screen.getByRole("button", { name: "Fast" });
  await expect.element(fast).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(fast);
  await expect.element(fast).toHaveAttribute("aria-pressed", "false");
  await expect
    .element(screen.getByRole("button", { name: "Ultrafast" }))
    .toHaveAttribute("aria-pressed", "false");

  await expect
    .element(screen.getByRole("button", { name: "Cyber Access: Daybreak Blue" }))
    .toHaveTextContent("CyberDaybreak Blue");
});

it("moves the effort slider from a thread pop-out window", async () => {
  const popoutWindow = window.open("about:blank", "", "popup,width=480,height=320");
  if (popoutWindow === null) throw new Error("expected pop-out window to open");
  using _popout = { [Symbol.dispose]: () => popoutWindow.close() };
  await using _screen = await render(
    createPortal(
      <OwnerWindowContext value={popoutWindow}>
        <PortalContainerContext value={popoutWindow.document.body}>
          <Picker />
        </PortalContainerContext>
      </OwnerWindowContext>,
      popoutWindow.document.body,
    ),
    { router: false },
  );

  const slider = popoutWindow.document.querySelector<HTMLElement>('[role="slider"]');
  if (slider === null) throw new Error("expected the effort slider in the pop-out");
  slider.focus();
  expect(popoutWindow.document.activeElement).toBe(slider);
  expect(slider.getAttribute("aria-valuetext")).toBe("Medium");

  const press = (key: string) =>
    act(async () => {
      const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
      popoutWindow.document.activeElement?.dispatchEvent(
        new PopoutKeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });

  await press("ArrowRight");
  await expect.poll(() => slider.getAttribute("aria-valuetext")).toBe("High");
  await press("ArrowLeft");
  await expect.poll(() => slider.getAttribute("aria-valuetext")).toBe("Medium");
});
