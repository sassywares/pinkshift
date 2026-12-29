---
artifact: revision
r: 3
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P2]
commit: 1dd18e0e104b681b15737bf5fad51f25f8d9a038
---

# R03 — Select configured providers in one persistent list

## Asked

> I can immediately see some issues. The first one being that in the PinkShift command, when configuring the providers and everything, selecting a provider or pressing enter on a provider just resets the list, doesn't lead the user anywhere. Instead, the UI or the UX should be that you press space and you can select as many providers as you want, or it should not even be all providers, it should instead be from the configured providers that you have in your Pi. Right now, we have all the providers that Pi allows you to log in with, which is fine, but if we could trim it down to just the providers that you have configured in your Pi, that would be much better
>
> And so the UX would be that you can press space, select as many as you want, and when you press enter, you get a really nice small notification in our language that says, hey, it's done, and now you can get to work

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

- **R03.1 — amend · P2.** Replace the repeated single-select dialog with one configured-provider checklist. Keep position and checkmarks on Space; Enter saves once and gives brief confirmation, Esc discards edits. Preserve conflict protection, explicit removal, and no enrollment by default. Do not silently discard disconnected enrollments.
  - Superseded: none — adds acceptance detail.

## Interview

- **R03-Q1.** Recommend “Saved. Let’s get to work.” after a successful save. Enter changes from toggling to saving. Confirm the flow and wording.
  - Answer: “yes to all” — confirmed. Use a single checklist of configured providers; Space toggles, Enter saves once with “You’re all set. Let’s get to work.” and Esc cancels.

## Recorded

- R03.1 applied: The configured-provider checklist preserves position and disconnected enrollments; Space toggles, Enter saves and Esc cancels. Truncated focused IDs wrap. Manual QA remains pending.
