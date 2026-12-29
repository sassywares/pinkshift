# Changelog

## 0.1.0

Pinkshift chooses a model only when you select Auto in Pi. Start with one provider in `/model`: select its Pinkshift row, send a prompt, then run `/pinkshift explain` to see which model answered and why. Select a regular model to turn routing off.

- **Choose who sees your prompts.** Stay with one provider without enrolling, or use `/pinkshift` to enroll providers for `pinkshift-auto`. In that mode, conversation context can move between providers. Projects can narrow either mode.
- **Keep follow-ups together.** Auto checks input support and context space before routing. It can switch as the workload changes, but won’t switch models during a tool exchange or summarize just to make a request fit.
- **See what influenced the choice.** `/pinkshift explain full` shows candidates and estimated classifier costs. Ambiguous requests can trigger an extra billable call with up to 1,200 characters of the current prompt. Rate a reply with `/pinkshift feedback good` or `/pinkshift feedback bad` to guide future choices in that project.

Tested with Pi 1.11.0. [Installation, privacy and recovery](https://github.com/sassywares/pinkshift/blob/main/README.md).
