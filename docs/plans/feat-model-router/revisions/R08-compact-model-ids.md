---
artifact: revision
r: 8
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: [R04.1]
depends_on: []
phases: [P1, P2]
commit: 41c0f9e0264fe5bfc0e008c87eeb5bc327c72f55
---

# R08 — Remove duplicate names from the native model picker

## Asked

> Some issues: This is what my model list says
>
> →   general (Pinkshift) [pinkshift]
>     deepseek (Pinkshift DeepSeek) [pinkshift]
>     openai-codex (Pinkshift OpenAI Codex) [pinkshift]
>
> Now there are issues here such as now the first one is general followed by pink shift followed by pink shift and then the second one is deep seek followed by pink shift deep seek followed by pink shift and then we got OpenAI Codec followed by pink shift openAI codecs followed by Pink Shift that is a lot of redundant a lot of redundancy at no actual benefit
>
> What I would instead do is something like this
>
> →   pinkshift-auto [pinkshift]
>     pinkshift-deepseek [pinkshift]
>     pinkshift-openai-codex [pinkshift]

## Shared context

> Some issues: This is what my model list says
>
> →   general (Pinkshift) [pinkshift]
>     deepseek (Pinkshift DeepSeek) [pinkshift]
>     openai-codex (Pinkshift OpenAI Codex) [pinkshift]
>
> Now there are issues here such as now the first one is general followed by pink shift followed by pink shift and then the second one is deep seek followed by pink shift deep seek followed by pink shift and then we got OpenAI Codec followed by pink shift openAI codecs followed by Pink Shift that is a lot of redundant a lot of redundancy at no actual benefit
>
> What I would instead do is something like this
>
> →   pinkshift-auto [pinkshift]
>     pinkshift-deepseek [pinkshift]
>     pinkshift-openai-codex [pinkshift]
>
> This is also this is not only more readable but also more to the point at what it does. Now there is one thing that is confusing me even though I'm the one who built it and so other users will most likely be confused by this and that is something that we would need to communicate effectively. Now I configured OpenAI Codex as the pink shift model and now I'm seeing Pink Shift DeepSeek also in this list and that is okay because we decided that the list will that the list would display pink shift scoped models against providers as well as the pink shift auto and the configuration only applies to auto and that makes sense but we have to communicate that effectively during the pink shift selection if we aren't doing it we need to communicate it there so during the configuration we can mention what it actually does or that this only applies to the auto and then we also need to merge the feedback into the main pink shaped command similar to explain and that would be great
>
> Now, do the pinkshift models also show up in the subagents? or do the subagents always show the routed models? I am also noticing a thing which is that no matter what I do, I always route to gpt-6-luna, is that even a model in the list? If yes, then give me a prompt that should ideally route us to some high quality model

## Items

- **R08.1 — amend · P1, P2.** Use matching IDs and names pinkshift-auto and pinkshift-<provider> with Pi’s [pinkshift] badge. Keep configured-provider filtering, scope, collision handling and footer labels unchanged.
  - Superseded: **Done when:** The 272K → 1M → 272K fixture avoids a premature downshift and the no-fit behavior matches the confirmed policy. A physical selection is unaffected. Group Pinkshift models where Pi permits, with one Pinkshift general entry and one distinct Pinkshift <provider display name> per configured provider. Exclude unconfigured providers and preserve physical selections and collision safety. (R04)

## Interview

- **R08-Q1.** Use the exact compact picker rows requested. This renames selectable identifiers and requires reselecting old entries; duplicate aliases would undermine the change. Confirm the ID migration.
  - Answer: “yes, also luna won again” — confirmed compact identifiers and migration.

## Recorded

- R08.1 applied: Replaced the picker rows with matching compact names and IDs, including pinkshift-auto and pinkshift-openai-codex, and verified native picker output. Existing active IDs survive late catalog collisions without changing scope. Reselect old IDs on upgrade. The footer and private child launch identities are unchanged. Manual QA remains pending.
  - Superseded: **Done when:** The 272K → 1M → 272K fixture avoids a premature downshift and the no-fit behavior matches the confirmed policy. A physical selection is unaffected. Group Pinkshift models where Pi permits, with one Pinkshift general entry and one distinct Pinkshift <provider display name> per configured provider. Exclude unconfigured providers and preserve physical selections and collision safety. (R04)
