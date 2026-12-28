---
artifact: revision
r: 6
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P5]
commit: 00269ccf41ebae19dd94258cb518c8d6c869df9f
---

# R06 — Show general and provider-specific routes in Usage

## Asked

> Then there is another thing that we discussed that I don't see happening at all, which is that the model name in the footer we discussed would display as "pinkshift (openai-codex/gpt-6.3-astra) • high" or "pinkshift/deepseek (deepseek-flash) • medium"
>
> The idea is:
> 1. General/auto: pinkshift (openai-codex/gpt-6.3-astra) • high
> 2. Provider scoped: pinkshift/deepseek (deepseek-flash) • medium

## Shared context

> I can immediately see some issues. The first one being that in the PinkShift command, when configuring the providers and everything, selecting a provider or pressing enter on a provider just resets the list, doesn't lead the user anywhere. Instead, the UI or the UX should be that you press space and you can select as many providers as you want, or it should not even be all providers, it should instead be from the configured providers that you have in your Pi. Right now, we have all the providers that Pi allows you to log in with, which is fine, but if we could trim it down to just the providers that you have configured in your Pi, that would be much better
>
> And so the UX would be that you can press space, select as many as you want, and when you press enter, you get a really nice small notification in our language that says, hey, it's done, and now you can get to work
>
> and then the other one, I don't know the other one, I don't know what it is, the pink shift feedback. What does that command do? I don't know what it does
>
> Then there is there's the model names themselves. So we should display all the pink-chipped models up or at least together, all the pink-shipped models together. Right now we display them in a way that doesn't really that isn't really intuitive. You have pink shift auto appearing as many times as many providers you have configured and also I didn't configure DeepSeek but my pink shift or my model list was saying pink shift deep seek while it was also saying pink shift openAI codecs and I did configure OpenAI codecs so that was fine. So the idea is that you have models such as Pink Shift, that is the model Pink Shift, and that's the auto model just auto across all the configured providers. Then there is the pink shift deep seek, the PinkShift OpenAI codec, the Pinkshift Claude. So these things, these are the models that essentially or these are the model names that we use for this
>
> Then there is another thing that we discussed that I don't see happening at all, which is that the model name in the footer we discussed would display as "pinkshift (openai-codex/gpt-6.3-astra) • high" or "pinkshift/deepseek (deepseek-flash) • medium"
>
> The idea is:
> 1. General/auto: pinkshift (openai-codex/gpt-6.3-astra) • high
> 2. Provider scoped: pinkshift/deepseek (deepseek-flash) • medium
>
> Do you get all these? Also, I have models configured in my agent profiles, we should remove those so that I can check what pinkshift really picks for subagents

## Items

- **R06.1 — amend · P5.** Distinguish general and scoped selections in structured events, use the requested exact labels and effective thinking, clear on manual selection, and update P5-Q2. Keep Usage responsible for rendering; do not silently change another repository.
  - Superseded: D20: Keep normal routing quiet and make explanations available on demand through `/pinkshift` (selection rationale, excluded alternatives, context fit, classification overhead and provider availability). In the integrated footer use `auto (provider/model) • thinking` with the actual routed provider, model and effective thinking level, e.g. `auto (openai-codex/gpt-6.3-astra) • high`. Use one literal space after `auto`, a slash inside parentheses and the bullet `•`, not a middle dot. No unsolicited routine routing messages (user selected C and specified the format).
  - Superseded QA: | P5-Q2 | With a compatible usage footer, route a fake reasoning request through Auto. Verify `auto (provider/model) • high` appears once with the actual physical route and no routine notification. Check that `/pinkshift` explains the decision on demand and manual selection restores the standard model label. | Manual | Pending | |

## Interview

- **R06-Q1.** The installed sibling Usage does not consume the event. Recommend authorizing a separate optional listener change in sassy-pi-extensions so the label actually renders; confirm cross-repository scope.
  - Answer: “yes to all” — confirmed. Update Pinkshift and the Usage integration in sassy-pi-extensions with the two specified labels.

## Recorded

- R06.1 applied: D20 and P5-Q2 now specify general and scoped route labels. Pinkshift emits scope, virtual identity, effective level and physical identity. The optional Usage consumer in sassy-pi-extensions 2d86de88a1a7569bb64c6445c2c943bae6e1a76c renders the label and resets on manual selection. Verified in isolated fixtures. Manual QA remains pending.
  - Superseded: D20: Keep normal routing quiet and make explanations available on demand through `/pinkshift` (selection rationale, excluded alternatives, context fit, classification overhead and provider availability). In the integrated footer use `auto (provider/model) • thinking` with the actual routed provider, model and effective thinking level, e.g. `auto (openai-codex/gpt-6.3-astra) • high`. Use one literal space after `auto`, a slash inside parentheses and the bullet `•`, not a middle dot. No unsolicited routine routing messages (user selected C and specified the format).
  - Superseded QA: | P5-Q2 | With a compatible usage footer, route a fake reasoning request through Auto. Verify `auto (provider/model) • high` appears once with the actual physical route and no routine notification. Check that `/pinkshift` explains the decision on demand and manual selection restores the standard model label. | Manual | Pending | |
