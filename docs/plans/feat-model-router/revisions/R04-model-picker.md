---
artifact: revision
r: 4
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P1, P2]
commit: e015c98a9f47a8ed9fab987dddbf4cd4bcc0f4af
---

# R04 — Group and distinguish Pinkshift models

## Asked

> Then there is there's the model names themselves. So we should display all the pink-chipped models up or at least together, all the pink-shipped models together. Right now we display them in a way that doesn't really that isn't really intuitive. You have pink shift auto appearing as many times as many providers you have configured and also I didn't configure DeepSeek but my pink shift or my model list was saying pink shift deep seek while it was also saying pink shift openAI codecs and I did configure OpenAI codecs so that was fine. So the idea is that you have models such as Pink Shift, that is the model Pink Shift, and that's the auto model just auto across all the configured providers. Then there is the pink shift deep seek, the PinkShift OpenAI codec, the Pinkshift Claude. So these things, these are the models that essentially or these are the model names that we use for this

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

- **R04.1 — amend · P1, P2.** Show one Pinkshift general model and one clearly named scoped model per configured, available provider, not every catalog entry. Group them under one Pinkshift provider where Pi permits. Preserve physical models and guard against ID collisions.
  - Superseded: none — adds acceptance detail.

## Interview

- **R04-Q1.** Native Pi sorts current and default entries first. Recommend shared grouping plus distinct names; avoid promising first position or silently breaking existing model identifiers. Confirm best-effort grouping.
  - Answer: “yes to all” — confirmed. Group the distinctly named Pinkshift models where Pi allows, preserving manual selections.

## Recorded

- R04.1 applied: Pi’s native picker groups distinct names under a collision-safe Pinkshift namespace. Scoped entries use configured providers only. Reselect the new model IDs after upgrading; dynamic IDs are available after session binding, not guaranteed during CLI startup. Manual QA remains pending.
