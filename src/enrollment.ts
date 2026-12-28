import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, SelectList, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

export function configuredProviders(registry: ExtensionContext["modelRegistry"]) {
  const physical = registry.getAvailable().filter(model => model.api !== "pi-virtual" && registry.hasConfiguredAuth(model));
  return [...new Set(physical.map(model => model.provider))].sort();
}

export async function chooseProviders(ctx: ExtensionContext, initial: readonly string[] = []) {
  const choices = configuredProviders(ctx.modelRegistry);
  if (!choices.length) {
    ctx.ui.notify("No providers available. Configure a provider in Pi, then reopen /pinkshift. Enrollment is unchanged.", "info");
    return;
  }

  // Only visible providers can be toggled. Keep disconnected IDs in the draft.
  const draft = new Set(initial);
  const hidden = draft.size - choices.filter(provider => draft.has(provider)).length;
  return ctx.ui.custom<string[] | undefined>((tui, theme, _kb, done) => {
    const items = choices.map(value => ({
      value,
      get label() { return `${draft.has(value) ? "[✓]" : "[ ]"} ${value}`; },
    }));
    const list = new SelectList(items, 8, {
      selectedPrefix: text => theme.fg("accent", text),
      selectedText: text => theme.fg("accent", text),
      description: text => theme.fg("muted", text),
      scrollInfo: text => theme.fg("dim", text),
      noMatch: text => theme.fg("warning", text),
    });
    list.onSelect = () => done([...draft].sort());
    list.onCancel = () => done(undefined);

    return {
      capturesViewportInput: list.capturesViewportInput,
      invalidate() { list.invalidate(); },
      handleInput(data) {
        if (matchesKey(data, Key.space)) {
          const provider = list.getSelectedItem()!.value;
          if (draft.has(provider)) draft.delete(provider); else draft.add(provider);
          list.invalidate();
        } else {
          list.handleInput(data);
        }
        tui.requestRender();
      },
      render(width) {
        const title = theme.fg("accent", theme.bold("Pinkshift · General Auto"));
        const count = theme.fg("muted", `${draft.size - hidden}/${choices.length} selected`);
        const hints = "↑↓ move  •  Space toggle  •  Enter save  •  Esc cancel";
        const focused = list.getSelectedItem()!;
        // SelectList reserves two columns each for the arrow and right margin.
        const detail = visibleWidth(focused.label) + 4 > width
          ? wrapTextWithAnsi(`→ ${focused.value}`, Math.max(1, width)).map(line => theme.fg("accent", line))
          : [];
        return [
          `${title}  ${count}`,
          ...list.render(width),
          ...detail,
          ...(hidden ? [theme.fg("muted", `${hidden} unavailable · kept enrolled`)] : []),
          ...wrapTextWithAnsi(hints, Math.max(1, width)).map(line => theme.fg("dim", line)),
        ].map(line => truncateToWidth(line, width));
      },
    };
  }, { blocked: { kind: "question", message: "Choose providers for Pinkshift General Auto" } });
}
